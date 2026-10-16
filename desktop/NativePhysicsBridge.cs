using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;

namespace MCCTheaterViewer;

// Owns a private, persistent native simulator. No process attachment, shell,
// external executable selection, or runtime download is exposed to WebView.
internal sealed class NativePhysicsBridge : IDisposable
{
    readonly SemaphoreSlim serial=new(1,1);
    Process? process;
    Task<string>? diagnostics;
    string session="";
    int sequence;
    bool disposed;
    static string Quote(string value)=>"\""+value.Replace("\"", "")+"\"";
    public async Task<object> Open(string assets,string mapFile,int tickRate,string expectedMapHash,string collisionPolicy="default",string? runtimeHost=null)
    {
        await serial.WaitAsync();
        try {
            if(disposed)throw new ObjectDisposedException(nameof(NativePhysicsBridge));
            CloseProcess();
            if(tickRate<30||tickRate>32767)throw new InvalidDataException("Native simulation rate required.");
            string name=Path.GetFileNameWithoutExtension(mapFile);
            string directory=Path.Combine(assets,"native-world-assets",name);
            if(!File.Exists(Path.Combine(directory,"manifest.json")))throw new NotSupportedException("Native collision assets unavailable for this map.");
            using(var input=File.OpenRead(mapFile))using(var sha=SHA256.Create()) {
                string digest=BitConverter.ToString(sha.ComputeHash(input)).Replace("-", "");
                if(!digest.Equals(expectedMapHash,StringComparison.OrdinalIgnoreCase))throw new InvalidDataException("Native world requires the exact installed map revision.");
            }
            string dll=Path.Combine(Path.GetDirectoryName(Path.GetDirectoryName(mapFile))!,"halo3.dll");
            if(!File.Exists(dll))throw new FileNotFoundException("Installed Halo 3 engine not found.");
            var start=new ProcessStartInfo(runtimeHost ?? Path.Combine(assets,"native-physics","NativePhysics.exe")) {
                Arguments=(runtimeHost==null?"":Quote(Path.Combine(assets,"native-physics","NativePhysics.dll"))+" ")+"--serve "+Quote(dll)+" "+Quote(directory),WorkingDirectory=assets,
                UseShellExecute=false,CreateNoWindow=true,RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true,
                StandardOutputEncoding=Encoding.UTF8,StandardErrorEncoding=Encoding.UTF8
            };
            start.EnvironmentVariables["DOTNET_ROLL_FORWARD"]="LatestPatch";
            process=new Process {StartInfo=start};process.Start();diagnostics=process.StandardError.ReadToEndAsync();sequence=0;
            if(collisionPolicy!="default"&&collisionPolicy!="authored-corpse-no-self")throw new NotSupportedException("Unknown native collision policy");
            using var request=JsonDocument.Parse(JsonSerializer.Serialize(new {id=sequence++,op="initialize",tickRate,mapSha256=expectedMapHash,collisionPolicy}));
            var identity=await Exchange(request.RootElement);
            session=Guid.NewGuid().ToString("N");return new {session,identity};
        }catch {CloseProcess();throw;}finally {serial.Release();}
    }
    public async Task<object> Execute(string token,JsonElement operations)
    {
        await serial.WaitAsync();
        try {
            if(disposed||process==null||token!=session)throw new InvalidOperationException("Native world session is no longer live.");
            var requests=new List<JsonElement>();foreach(var operation in operations.EnumerateArray()) {
                if(requests.Count>=4096)throw new InvalidDataException("Native operation batch limit.");
                requests.Add(operation);
            }
            var results=new List<JsonElement>();
            try {foreach(var operation in requests)results.Add(await Exchange(operation));}
            catch {CloseProcess();throw;}
            return new {session,results};
        }finally {serial.Release();}
    }
    async Task<JsonElement> Exchange(JsonElement request)
    {
        var active=process??throw new InvalidOperationException("Native process unavailable.");
        string line=JsonSerializer.Serialize(request);
        if(line.Length>4*1024*1024)throw new InvalidDataException("Native request size limit.");
        await active.StandardInput.WriteLineAsync(line);await active.StandardInput.FlushAsync();
        var read=active.StandardOutput.ReadLineAsync();
        if(await Task.WhenAny(read,Task.Delay(30000))!=read)throw new TimeoutException("Native world operation timed out.");
        string? response=await read;
        if(response==null)throw new IOException("Native world stopped: "+(diagnostics?.IsCompleted==true?await diagnostics:"no response"));
        return JsonSerializer.Deserialize<JsonElement>(response);
    }
    public async Task<object> Close(string token){
        await serial.WaitAsync();try{if(token==session)CloseProcess();return new {closed=true};}finally{serial.Release();}
    }
    void CloseProcess()
    {
        session="";var active=process;process=null;
        if(active==null)return;
        try {if(!active.HasExited)active.Kill();}catch(InvalidOperationException){}
        active.Dispose();
    }
    public void Dispose(){disposed=true;CloseProcess();}
}
