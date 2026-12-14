using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;

namespace MCCTheaterViewer;

// Owns private, persistent native simulators. No process attachment, shell,
// external executable selection, or runtime download is exposed to WebView.
// Each session has a helper process to itself hosting exactly one fresh native
// world; worlds are never shared or reused across sessions. Several sessions
// may be live at once so corpse bakes run in parallel and the next fresh world
// starts while another one bakes. The process outlives its session: closing
// frees the world ("reset": the helper drops its private engine image) and the
// next Open builds a new one in the same process. Starting and killing a
// process per bake (about 28 in the first 8 s of play, 150-500 ms each) held
// the window thread up.
internal sealed class NativePhysicsBridge : IDisposable
{
    // Leak bound, not a schedule: the corpse bake cache keeps at most twelve
    // sessions (six running, three warm, three parked; native-corpse-replay.js).
    const int MaxSessions=16;
    sealed class Worker
    {
        public Worker(Process process){Process=process;Diagnostics=process.StandardError.ReadToEndAsync();}
        public readonly Process Process;
        public readonly Task<string> Diagnostics;
        public readonly SemaphoreSlim Serial=new(1,1);
        public int Sequence,Sessions;
        public string Key="";
        public Stopwatch Idle=new();
    }
    // Processes without a world, newest last. One whose world is still being freed holds its Serial until that is done.
    // IdleMs after the last use they end; a process ends after MaxSessionsPerProcess worlds.
    const int MaxIdle=6,PrestartedProcesses=4,IdleMs=90000,MaxSessionsPerProcess=64;
    readonly List<Worker> idle=new();
    readonly HashSet<string> prestarted=new();
    Timer? idleTimer;
    readonly object gate=new();
    readonly SemaphoreSlim verification=new(1,1);
    readonly Dictionary<string,Worker> workers=new();
    readonly List<string> opened=new();
    bool disposed;
    readonly Dictionary<string,(long Bytes,long ModifiedTicks,string Hash)> verifiedMaps=new(StringComparer.OrdinalIgnoreCase);
    static string Quote(string value)=>"\""+value.Replace("\"", "")+"\"";
    public async Task<object> Open(string assets,string mapFile,int tickRate,string expectedMapHash,string collisionPolicy="default",string? runtimeHost=null,string? dataRoot=null)
    {
        if(disposed)throw new ObjectDisposedException(nameof(NativePhysicsBridge));
        if(tickRate<30||tickRate>32767)throw new InvalidDataException("Native simulation rate required.");
        if(collisionPolicy!="default"&&collisionPolicy!="authored-corpse-no-self")throw new NotSupportedException("Unknown native collision policy");
        string directory,mapPath;
        // Map validation and the one-time asset export are shared by every session.
        await verification.WaitAsync();
        try {
            mapPath=Path.GetFullPath(mapFile);
            var before=new FileInfo(mapPath);
            if(!verifiedMaps.TryGetValue(mapPath,out var verified)||verified.Bytes!=before.Length||verified.ModifiedTicks!=before.LastWriteTimeUtc.Ticks) {
                // Hash the ~180 MB map off the WebView message thread.
                var digest=await Task.Run(()=>{using var input=File.OpenRead(mapPath);using var sha=SHA256.Create();return BitConverter.ToString(sha.ComputeHash(input)).Replace("-", "");});
                var after=new FileInfo(mapPath);
                if(after.Length!=before.Length||after.LastWriteTimeUtc!=before.LastWriteTimeUtc)throw new IOException("Installed map changed during native validation.");
                verified=(after.Length,after.LastWriteTimeUtc.Ticks,digest);
                verifiedMaps[mapPath]=verified;
            }
            if(!verified.Hash.Equals(expectedMapHash,StringComparison.OrdinalIgnoreCase))throw new InvalidDataException("Native world requires the exact installed map revision.");
            directory=await WorldAssets(assets,mapPath,verified.Hash,runtimeHost,dataRoot);
        }finally {verification.Release();}
        string dll=Path.Combine(Path.GetDirectoryName(Path.GetDirectoryName(mapFile))!,"halo3.dll");
        if(!File.Exists(dll))throw new FileNotFoundException("Installed Halo 3 engine not found.");
        var start=new ProcessStartInfo(runtimeHost ?? Path.Combine(assets,"native-physics","NativePhysics.exe")) {
            Arguments=(runtimeHost==null?"":Quote(Path.Combine(assets,"native-physics","NativePhysics.dll"))+" ")+"--serve "+Quote(dll)+" "+Quote(directory),WorkingDirectory=assets,
            UseShellExecute=false,CreateNoWindow=true,RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true,
            StandardOutputEncoding=Encoding.UTF8,StandardErrorEncoding=Encoding.UTF8
        };
        start.EnvironmentVariables["DOTNET_ROLL_FORWARD"]="LatestPatch";
        string key=start.FileName+"\n"+start.Arguments;
        while(true) {
        Worker? worker=null;
        lock(gate) {
            if(disposed)throw new ObjectDisposedException(nameof(NativePhysicsBridge));
            int at=idle.FindIndex(w=>w.Key==key&&w.Serial.CurrentCount>0);if(at<0)at=idle.FindIndex(w=>w.Key==key);
            if(at>=0){worker=idle[at];idle.RemoveAt(at);}
        }
        bool reused=worker!=null;
        worker??=await Task.Run(()=>StartWorker(start,key));
        try {
            if(reused){await worker.Serial.WaitAsync();worker.Serial.Release();if(worker.Process.HasExited)throw new IOException("Idle native helper ended.");}
            worker.Sessions++;
            using var request=JsonDocument.Parse(JsonSerializer.Serialize(new {id=worker.Sequence++,op="initialize",tickRate,mapSha256=expectedMapHash,collisionPolicy}));
            var identity=JsonSerializer.Deserialize<JsonElement>((await Exchange(worker,new List<JsonElement>{request.RootElement}))[0]);
            string session=Guid.NewGuid().ToString("N");Worker? evicted=null;bool prestart;
            lock(gate) {
                if(disposed)throw new ObjectDisposedException(nameof(NativePhysicsBridge));
                workers[session]=worker;opened.Add(session);prestart=prestarted.Add(key);
                // Bound helper processes if a client leaks sessions: the oldest goes first.
                if(opened.Count>MaxSessions){evicted=workers[opened[0]];workers.Remove(opened[0]);opened.RemoveAt(0);}
            }
            if(evicted!=null)End(evicted);
            // The first world of a map opens while the film loads: the processes the bakes will need start now, not in the
            // first seconds of play.
            if(prestart)_=Task.Run(()=>Prestart(start,key));
            return new {session,identity};
        }catch(Exception error) {End(worker);if(!reused||error is ObjectDisposedException&&disposed)throw;}
        // A kept process that could not take a new world is replaced by a fresh one.
        }
    }
    static Worker StartWorker(ProcessStartInfo start,string key)
    {
        var process=new Process {StartInfo=start};var clock=Stopwatch.StartNew();process.Start();HostStalls.Note("process.start",clock.Elapsed.TotalMilliseconds,"world");
        var worker=new Worker(process){Key=key};
        // Bakes run ahead of presentation; they must not take CPU from the
        // renderer and GPU process. Priority changes timing only, not results.
        try {process.PriorityClass=ProcessPriorityClass.BelowNormal;}catch(InvalidOperationException){}catch(System.ComponentModel.Win32Exception){}
        return worker;
    }
    void Prestart(ProcessStartInfo start,string key)
    {
        for(int i=0;i<PrestartedProcesses;i++) {
            lock(gate)if(disposed||idle.Count>=PrestartedProcesses)return;
            Worker worker;try {worker=StartWorker(start,key);}catch(System.ComponentModel.Win32Exception){return;}catch(InvalidOperationException){return;}
            Keep(worker);
        }
    }
    void Keep(Worker worker)
    {
        var ended=new List<Worker>();
        lock(gate) {
            if(disposed)ended.Add(worker);
            else {
                worker.Idle.Restart();idle.Add(worker);while(idle.Count>MaxIdle){ended.Add(idle[0]);idle.RemoveAt(0);}
                idleTimer??=new Timer(_=>EndIdle(),null,IdleMs/3,IdleMs/3);
            }
        }
        foreach(var each in ended)End(each);
    }
    void EndIdle()
    {
        List<Worker> ended;
        lock(gate) {
            ended=idle.Where(w=>w.Idle.ElapsedMilliseconds>=IdleMs||w.Process.HasExited).ToList();foreach(var worker in ended)idle.Remove(worker);
            if(idle.Count==0){idleTimer?.Dispose();idleTimer=null;}
        }
        foreach(var worker in ended)End(worker);
    }
    static void End(Worker worker){Kill(worker);worker.Process.Dispose();}
    // Packaged assets win. Otherwise export the installed map's own collision
    // and biped physics once, keyed by its verified hash, into the user cache.
    static async Task<string> WorldAssets(string assets,string mapPath,string mapHash,string? runtimeHost,string? dataRoot)
    {
        string packaged=Path.Combine(assets,"native-world-assets",Path.GetFileNameWithoutExtension(mapPath));
        if(File.Exists(Path.Combine(packaged,"manifest.json")))return packaged;
        if(dataRoot==null||runtimeHost==null)throw new NotSupportedException("Native collision assets unavailable for this map.");
        string root=Path.Combine(dataRoot,"NativeWorldAssets"),directory=Path.Combine(root,mapHash.ToLowerInvariant());
        if(!CacheStorage.IsOwned(dataRoot,root))throw new IOException("Unsafe native world cache.");
        if(ManifestMatches(directory,mapHash))return directory;
        string exporter=Path.Combine(assets,"extractor","NativeWorldExporter.dll");
        if(!File.Exists(exporter))throw new NotSupportedException("Native world exporter unavailable.");
        Directory.CreateDirectory(root);
        string staging=Path.Combine(root,"staging-"+Guid.NewGuid().ToString("N"));
        try {
            var start=new ProcessStartInfo(runtimeHost) {
                Arguments=Quote(exporter)+" "+Quote(mapPath)+" "+Quote(staging),WorkingDirectory=Path.Combine(assets,"extractor"),
                UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true,RedirectStandardError=true,
                StandardOutputEncoding=Encoding.UTF8,StandardErrorEncoding=Encoding.UTF8
            };
            start.EnvironmentVariables["DOTNET_ROLL_FORWARD"]="LatestPatch";
            using var exporting=new Process {StartInfo=start};exporting.Start();
            var output=exporting.StandardOutput.ReadToEndAsync();var errors=exporting.StandardError.ReadToEndAsync();
            if(!await Task.Run(()=>exporting.WaitForExit(300000))){try{exporting.Kill();}catch(InvalidOperationException){}throw new TimeoutException("Native world export timed out.");}
            await Task.WhenAll(output,errors);
            if(exporting.ExitCode!=0) {
                // The exporter names the unsupported layout, e.g. multiple BSPs.
                string reason=errors.Result.Split('\n').Select(l=>l.Trim()).FirstOrDefault(l=>l.Contains("Exception:"))??"exit "+exporting.ExitCode;
                throw new NotSupportedException("Native world export failed: "+reason);
            }
            if(!ManifestMatches(staging,mapHash))throw new InvalidDataException("Native world export identity mismatch.");
            if(Directory.Exists(directory))Directory.Delete(directory,true);
            Directory.Move(staging,directory);
            return directory;
        } finally {
            if(Directory.Exists(staging))try{Directory.Delete(staging,true);}catch(IOException){}catch(UnauthorizedAccessException){}
        }
    }
    static bool ManifestMatches(string directory,string mapHash)
    {
        string file=Path.Combine(directory,"manifest.json");
        if(!File.Exists(file))return false;
        try {
            using var manifest=JsonDocument.Parse(File.ReadAllText(file));
            // placedObjects: 1 = the export carries the physics models of machines and hinged objects (12-08); 2 = those of every
            // crate and scenery palette object with their placements (12-13: players stand on placed scenery). Older exports
            // are made again.
            return manifest.RootElement.GetProperty("mapSha256").GetString()?.Equals(mapHash,StringComparison.OrdinalIgnoreCase)==true&&manifest.RootElement.TryGetProperty("placedObjects",out var placed)&&placed.ValueKind==JsonValueKind.Number&&placed.GetInt32()>=2;
        } catch(JsonException) {return false;} catch(KeyNotFoundException) {return false;}
    }
    public async Task<object> Execute(string token,JsonElement operations)
    {
        Worker? worker;
        lock(gate) {if(disposed||!workers.TryGetValue(token,out worker))throw new InvalidOperationException("Native world session is no longer live.");}
        await worker.Serial.WaitAsync();
        try {
            RequireLive(token,worker);
            var requests=new List<JsonElement>();foreach(var operation in operations.EnumerateArray()) {
                if(requests.Count>=4096)throw new InvalidDataException("Native operation batch limit.");
                requests.Add(operation);
            }
            // The helper's reply lines are already the JSON the page receives.
            // Joining them as text on the pool thread replaces parsing every line
            // and re-serializing about 1 MB per bake on the window thread, which
            // kept bakes in separate helpers queued behind each other.
            string results;
            try {results=await Task.Run(async()=>{
                var lines=await Exchange(worker,requests);
                var text=new StringBuilder(lines.Sum(line=>line.Length+1)+96);
                text.Append("{\"session\":").Append(JsonSerializer.Serialize(token)).Append(",\"results\":[");
                for(int i=0;i<lines.Count;i++){if(i>0)text.Append(',');text.Append(lines[i]);}
                return text.Append("]}").ToString();
            });}
            catch {Remove(token,false);throw;}
            return new RawJson(results);
        }finally {worker.Serial.Release();}
    }
    // The same exchange from the page's own text (App.HandleWorldPart): one operation per line, passed to the helper unread
    // (its parser is the one that has to accept them), and the reply as pieces under the large-object limit that together
    // are the JSON Execute returns. No operation or result is parsed or joined here.
    const int PieceChars=30000;
    public async Task<List<string>> ExecuteText(string token,List<string> parts)
    {
        Worker? worker;
        lock(gate) {if(disposed||!workers.TryGetValue(token,out worker))throw new InvalidOperationException("Native world session is no longer live.");}
        int operations=1,line=0;
        foreach(var part in parts)foreach(char c in part) {
            if(c=='\n'){operations++;line=0;}else if(++line>4*1024*1024)throw new InvalidDataException("Native request size limit.");
        }
        if(operations>4096)throw new InvalidDataException("Native operation batch limit.");
        await worker.Serial.WaitAsync().ConfigureAwait(false);
        try {
            RequireLive(token,worker);
            List<string> lines;
            try {lines=ExchangeBlocking(worker,operations,input=>{foreach(var part in parts)input.Write(part);input.WriteLine();});}
            catch {Remove(token,false);throw;}
            var pieces=new List<string>();var text=new StringBuilder(PieceChars+16);
            void Append(string value){for(int at=0;at<value.Length;){int n=Math.Min(value.Length-at,PieceChars-text.Length);text.Append(value,at,n);at+=n;if(text.Length==PieceChars){pieces.Add(text.ToString());text.Clear();}}}
            Append("{\"session\":"+JsonSerializer.Serialize(token)+",\"results\":[");
            for(int i=0;i<lines.Count;i++){if(i>0)Append(",");Append(lines[i]);}
            Append("]}");if(text.Length>0)pieces.Add(text.ToString());
            return pieces;
        }finally {worker.Serial.Release();}
    }
    // Closed while this exchange waited its turn: the process may already host another session's world.
    void RequireLive(string token,Worker worker)
    {
        lock(gate)if(disposed||!workers.TryGetValue(token,out var live)||live!=worker)throw new InvalidOperationException("Native world session is no longer live.");
    }
    // A complete JSON value for the page, posted as is (App.MessageReceived).
    internal sealed class RawJson {public RawJson(string text){Text=text;}public readonly string Text;}
    // The helper answers one line per request, strictly in order. A corpse step
    // returns large body/contact snapshots, so responses are drained while the
    // requests are still being written: neither pipe can fill while the other
    // side waits, and the helper never idles on a per-operation round trip.
    // Operations remain in exact tick order.
    //
    // The whole exchange runs on the thread pool, never on the caller's (UI)
    // thread: with one awaited reply per operation resumed through the window's
    // message loop, 600 operations cost about 190 ms and every session's replies
    // queued behind every other's and behind UI work, so bakes in separate
    // helpers ran one after the other (the helper itself answers 600 empty steps
    // in under 10 ms). Each session's exchange now owns a pool thread for its
    // duration; sessions are independent processes, so they overlap fully.
    const int ReplyTimeoutMs=30000;
    static Task<List<string>> Exchange(Worker worker,List<JsonElement> requests)=>Task.Run(()=>ExchangeBlocking(worker,requests));
    static List<string> ExchangeBlocking(Worker worker,List<JsonElement> requests)
    {
        var lines=requests.Select(request=>JsonSerializer.Serialize(request)).ToList();
        if(lines.Any(line=>line.Length>4*1024*1024))throw new InvalidDataException("Native request size limit.");
        return ExchangeBlocking(worker,lines.Count,input=>{foreach(var line in lines)input.WriteLine(line);});
    }
    static List<string> ExchangeBlocking(Worker worker,int count,Action<StreamWriter> write)
    {
        var active=worker.Process;
        var writing=Task.Run(()=>{write(active.StandardInput);active.StandardInput.Flush();});
        var results=new List<string>(count);
        // One reply may take at most 30 s. The watchdog is re-armed after every
        // reply; when it fires it kills the helper, which ends the blocked read.
        int timedOut=0;
        using var watchdog=new Timer(_=>{Interlocked.Exchange(ref timedOut,1);Kill(worker);},null,ReplyTimeoutMs,Timeout.Infinite);
        try {
            for(int i=0;i<count;i++) {
                string? response=active.StandardOutput.ReadLine();
                if(Volatile.Read(ref timedOut)!=0)throw new TimeoutException("Native world operation timed out.");
                if(response==null)throw new IOException("Native world stopped: "+(worker.Diagnostics.Wait(250)?worker.Diagnostics.Result:"no response"));
                watchdog.Change(ReplyTimeoutMs,Timeout.Infinite);
                // The helper writes one JSON object per line (NativeSession.Serve).
                if(response.Length<2||response[0]!='{'||response[response.Length-1]!='}')throw new InvalidDataException("Malformed native world reply.");
                results.Add(response);
            }
            watchdog.Change(Timeout.Infinite,Timeout.Infinite);
            writing.GetAwaiter().GetResult();
        }catch {
            watchdog.Change(Timeout.Infinite,Timeout.Infinite);
            Kill(worker);
            try {writing.Wait();}catch(AggregateException){}
            throw;
        }
        return results;
    }
    public Task<object> Close(string token){
        Remove(token,true);return Task.FromResult<object>(new {closed=true});
    }
    // keep: the world ends but its process stays for another one. A world closed in the middle of an exchange (a cancelled bake)
    // ends with its process, as does one whose helper failed.
    void Remove(string token,bool keep)
    {
        var closing=Stopwatch.StartNew();Worker? worker;
        lock(gate) {if(!workers.TryGetValue(token,out worker))return;workers.Remove(token);opened.Remove(token);}
        if(keep&&worker.Sessions<MaxSessionsPerProcess&&worker.Serial.Wait(0)) {
            _=Task.Run(()=>{
                try {
                    var reply=ExchangeBlocking(worker,1,input=>input.WriteLine("{\"id\":0,\"op\":\"reset\"}"));
                    if(reply[0].IndexOf("\"reset\":true",StringComparison.Ordinal)<0)throw new InvalidDataException("Native helper kept its world.");
                }catch(Exception) {Kill(worker);}
                finally {worker.Serial.Release();}
            });
            Keep(worker);return;
        }
        End(worker);HostStalls.Note("process.close",closing.Elapsed.TotalMilliseconds,"world");
    }
    static void Kill(Worker worker)
    {
        try {if(!worker.Process.HasExited)worker.Process.Kill();}catch(InvalidOperationException){}catch(System.ComponentModel.Win32Exception){}
    }
    public void Dispose()
    {
        List<Worker> active;
        lock(gate) {disposed=true;active=workers.Values.Concat(idle).ToList();workers.Clear();opened.Clear();idle.Clear();idleTimer?.Dispose();idleTimer=null;}
        foreach(var worker in active)End(worker);
    }
}
