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
// Each session is its own helper process hosting exactly one fresh native
// world; worlds are never shared or reused across sessions. Several sessions
// may be live at once so corpse bakes run in parallel and the next fresh world
// starts while another one bakes (each open costs a process start + world build).
internal sealed class NativePhysicsBridge : IDisposable
{
    const int MaxSessions=8;
    sealed class Worker
    {
        public Worker(Process process){Process=process;Diagnostics=process.StandardError.ReadToEndAsync();}
        public readonly Process Process;
        public readonly Task<string> Diagnostics;
        public readonly SemaphoreSlim Serial=new(1,1);
        public int Sequence;
    }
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
        var process=new Process {StartInfo=start};process.Start();var worker=new Worker(process);
        // Bakes run ahead of presentation; they must not take CPU from the
        // renderer and GPU process. Priority changes timing only, not results.
        try {process.PriorityClass=ProcessPriorityClass.BelowNormal;}catch(InvalidOperationException){}catch(System.ComponentModel.Win32Exception){}
        try {
            using var request=JsonDocument.Parse(JsonSerializer.Serialize(new {id=worker.Sequence++,op="initialize",tickRate,mapSha256=expectedMapHash,collisionPolicy}));
            var identity=(await Exchange(worker,new List<JsonElement>{request.RootElement}))[0];
            string session=Guid.NewGuid().ToString("N");Worker? evicted=null;
            lock(gate) {
                if(disposed)throw new ObjectDisposedException(nameof(NativePhysicsBridge));
                workers[session]=worker;opened.Add(session);
                // Bound helper processes if a client leaks sessions: the oldest goes first.
                if(opened.Count>MaxSessions){evicted=workers[opened[0]];workers.Remove(opened[0]);opened.RemoveAt(0);}
            }
            if(evicted!=null){Kill(evicted);evicted.Process.Dispose();}
            return new {session,identity};
        }catch {Kill(worker);process.Dispose();throw;}
    }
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
            return manifest.RootElement.GetProperty("mapSha256").GetString()?.Equals(mapHash,StringComparison.OrdinalIgnoreCase)==true;
        } catch(JsonException) {return false;} catch(KeyNotFoundException) {return false;}
    }
    public async Task<object> Execute(string token,JsonElement operations)
    {
        Worker? worker;
        lock(gate) {if(disposed||!workers.TryGetValue(token,out worker))throw new InvalidOperationException("Native world session is no longer live.");}
        await worker.Serial.WaitAsync();
        try {
            var requests=new List<JsonElement>();foreach(var operation in operations.EnumerateArray()) {
                if(requests.Count>=4096)throw new InvalidDataException("Native operation batch limit.");
                requests.Add(operation);
            }
            List<JsonElement> results;
            try {results=await Exchange(worker,requests);}
            catch {Remove(token);throw;}
            return new {session=token,results};
        }finally {worker.Serial.Release();}
    }
    // The helper answers one line per request, strictly in order. A corpse step
    // returns large body/contact snapshots, so responses are drained while the
    // requests are still being written: neither pipe can fill while the other
    // side waits, and the helper never idles on a per-operation round trip.
    // Operations remain in exact tick order.
    static async Task<List<JsonElement>> Exchange(Worker worker,List<JsonElement> requests)
    {
        var active=worker.Process;
        var lines=requests.Select(request=>JsonSerializer.Serialize(request)).ToList();
        if(lines.Any(line=>line.Length>4*1024*1024))throw new InvalidDataException("Native request size limit.");
        var writing=Task.Run(async()=>{foreach(var line in lines)await active.StandardInput.WriteLineAsync(line);await active.StandardInput.FlushAsync();});
        var results=new List<JsonElement>(lines.Count);
        try {
            for(int i=0;i<lines.Count;i++)results.Add(await ReadResponse(worker));
            await writing;
        }catch {
            Kill(worker);
            try {await writing;}catch(IOException){}catch(ObjectDisposedException){}catch(InvalidOperationException){}
            throw;
        }
        return results;
    }
    static async Task<JsonElement> ReadResponse(Worker worker)
    {
        var read=worker.Process.StandardOutput.ReadLineAsync();
        if(await Task.WhenAny(read,Task.Delay(30000))!=read)throw new TimeoutException("Native world operation timed out.");
        string? response=await read;
        if(response==null)throw new IOException("Native world stopped: "+(worker.Diagnostics.IsCompleted?await worker.Diagnostics:"no response"));
        return JsonSerializer.Deserialize<JsonElement>(response);
    }
    public Task<object> Close(string token){
        Remove(token);return Task.FromResult<object>(new {closed=true});
    }
    void Remove(string token)
    {
        Worker? worker;
        lock(gate) {if(!workers.TryGetValue(token,out worker))return;workers.Remove(token);opened.Remove(token);}
        Kill(worker);worker.Process.Dispose();
    }
    static void Kill(Worker worker)
    {
        try {if(!worker.Process.HasExited)worker.Process.Kill();}catch(InvalidOperationException){}catch(System.ComponentModel.Win32Exception){}
    }
    public void Dispose()
    {
        List<Worker> active;
        lock(gate) {disposed=true;active=workers.Values.ToList();workers.Clear();opened.Clear();}
        foreach(var worker in active){Kill(worker);worker.Process.Dispose();}
    }
}
