using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;

namespace MCCTheaterViewer;

// Only build-verified, byte-identical source recipes may replace bundled PNGs.
// Source map/tag identities and authored material paths stay in the manifests.
internal sealed class LocalBitmaps : IDisposable
{
    private sealed record Asset(long Bytes, string Hash, string[] Maps);
    private sealed record Map(string File, string? SharedHash, string Requests);
    private readonly Dictionary<string, Asset> files = new(StringComparer.Ordinal);
    private readonly Dictionary<string, Map> maps = new(StringComparer.Ordinal);
    private readonly HashSet<string> verified = new(StringComparer.Ordinal);
    private readonly HashSet<string> requested = new(StringComparer.Ordinal);
    private readonly string root, assets;
    private readonly Action prepareExtractor;
    private readonly SharedRuntime runtime;
    private readonly SemaphoreSlim serial = new(1, 1);
    private readonly CancellationTokenSource shutdown = new();
    private FileStream lease;
    private long cacheBudget = 512L * 1024 * 1024;
    public LocalBitmaps(string dataRoot, string assets, Action prepareExtractor, SharedRuntime runtime)
    {
        this.assets = assets; this.prepareExtractor = prepareExtractor; this.runtime = runtime;
        root = Path.Combine(dataRoot, "LocalBitmaps");
        if (!CacheStorage.IsOwned(dataRoot, root)) throw new IOException("Unsafe local bitmap cache.");
        lease = CacheStorage.Lease(root);
        using var index = JsonDocument.Parse(File.ReadAllText(Path.Combine(assets, "local-bitmaps/index.json")));
        if (index.RootElement.GetProperty("schema").GetString() != "mcc-local-bitmaps/v1") throw new IOException("Unsupported local bitmap recipes.");
        foreach (var row in index.RootElement.GetProperty("assets").EnumerateObject())
            files.Add(row.Name, new Asset((long)row.Value.GetProperty("bytes").GetDouble(), row.Value.GetProperty("sha256").GetString()!, row.Value.GetProperty("maps").EnumerateArray().Select(v => v.GetString()!).ToArray()));
        foreach (var row in index.RootElement.GetProperty("maps").EnumerateObject())
            maps.Add(row.Name, new Map(row.Value.GetProperty("installedFile").GetString()!, row.Value.GetProperty("sharedMapSha256").GetString(), JsonSerializer.Serialize(row.Value.GetProperty("requests"))));
    }
    public bool Contains(string name) => files.ContainsKey(name);
    private static string Hash(string file) { using var input = File.OpenRead(file); using var hash = SHA256.Create(); return BitConverter.ToString(hash.ComputeHash(input)).Replace("-", "").ToLowerInvariant(); }
    private string ObjectPath(Asset file) => Path.Combine(root, file.Hash + ".png");
    private bool Valid(Asset file) { var path = ObjectPath(file); return CacheStorage.IsOwned(root, path) && File.Exists(path) && new FileInfo(path).Length == file.Bytes && (verified.Contains(file.Hash) || Hash(path) == file.Hash); }
    public async Task<string> Ensure(string name, string mapsFolder)
    {
        if (!files.TryGetValue(name, out var file)) throw new FileNotFoundException("Local bitmap recipe unavailable.");
        await serial.WaitAsync(shutdown.Token);
        try
        {
            if (Valid(file)) { verified.Add(file.Hash); requested.Add(file.Hash); File.SetLastWriteTimeUtc(ObjectPath(file),DateTime.UtcNow); return ObjectPath(file); }
            prepareExtractor();
            var host = await runtime.Ensure(_ => { }, shutdown.Token);
            string? selected = null, mapPath = null;
            foreach (var hash in file.Maps)
            {
                var candidate = maps[hash];
                if (Path.GetFileName(candidate.File) != candidate.File) throw new IOException("Invalid installed bitmap map path.");
                var path = Path.Combine(mapsFolder, candidate.File);
                if (File.Exists(path) && Hash(path) == hash) { selected = hash; mapPath = path; break; }
            }
            if (selected == null) throw new IOException("The matching installed MCC map revision is required to prepare this bitmap.");
            using var mapLock = new FileStream(mapPath!, FileMode.Open, FileAccess.Read, FileShare.Read);
            if (Hash(mapPath!) != selected) throw new IOException("Installed bitmap map changed during preparation.");
            var map = maps[selected];
            var shared = Path.Combine(mapsFolder, "shared.map");
            using var sharedLock = File.Exists(shared) ? new FileStream(shared, FileMode.Open, FileAccess.Read, FileShare.Read) : null;
            if (map.SharedHash != null && (!File.Exists(shared) || Hash(shared) != map.SharedHash)) throw new IOException("Installed shared.map differs from the verified bitmap source revision.");
            var staging = Path.Combine(root, "staging-" + Guid.NewGuid().ToString("N")); Directory.CreateDirectory(staging);
            try
            {
                var requests = Path.Combine(staging, "requests.json");
                File.WriteAllText(requests, "{\"mapSha256\":\"" + selected + "\",\"requests\":" + map.Requests + "}");
                var start = new ProcessStartInfo(host) { Arguments = Quote(Path.Combine(assets,"extractor/MCCSceneExtractor.dll")) + " --runtime-bitmaps " + Quote(mapPath!) + " " + Quote(requests) + " " + Quote(staging), UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true, WorkingDirectory = Path.Combine(assets,"extractor") };
                start.EnvironmentVariables["DOTNET_ROLL_FORWARD"] = "LatestPatch";
                using var deadline = CancellationTokenSource.CreateLinkedTokenSource(shutdown.Token); deadline.CancelAfter(TimeSpan.FromMinutes(5));
                using var process = Process.Start(start) ?? throw new IOException("Unable to start installed bitmap extraction.");
                using var cancel = deadline.Token.Register(() => { try { if (!process.HasExited) process.Kill(); } catch (InvalidOperationException) { } });
                var output = process.StandardOutput.ReadToEndAsync(); var errors = process.StandardError.ReadToEndAsync();
                await output; process.WaitForExit(); deadline.Token.ThrowIfCancellationRequested();
                if (process.ExitCode != 0) throw new IOException("Installed bitmap extraction failed: " + (await errors).Split('\n').FirstOrDefault());
                foreach (var asset in files.Values.Where(a => a.Maps.Contains(selected)).GroupBy(a => a.Hash).Select(g => g.First()))
                {
                    var source = Path.Combine(staging, asset.Hash + ".png");
                    if (!File.Exists(source) || new FileInfo(source).Length != asset.Bytes || Hash(source) != asset.Hash) throw new IOException("Installed bitmap does not match its verified source recipe.");
                    var destination = ObjectPath(asset);
                    if (!CacheStorage.IsOwned(root, destination)) throw new IOException("Unsafe bitmap object path.");
                    if (File.Exists(destination)) File.Delete(destination);
                    File.Move(source, destination); verified.Add(asset.Hash);
                }
            }
            finally { CacheStorage.TryRemove(root, staging); }
            if (!Valid(file)) throw new IOException("Requested installed bitmap was not prepared.");
            requested.Add(file.Hash); Prune(false);
            return ObjectPath(file);
        }
        finally { serial.Release(); }
    }
    private static string Quote(string value) => "\"" + value.Replace("\"", "") + "\"";
    public long Bytes => CacheStorage.Bytes(root, root);
    private void Prune(bool clear)
    {
        lease.Dispose();
        try
        {
            FileStream exclusive;
            try { exclusive = new FileStream(Path.Combine(root,".lease"),FileMode.OpenOrCreate,FileAccess.ReadWrite,FileShare.None); }
            catch (IOException) { return; } // Another viewer still uses this cache.
            using (exclusive)
            {
                var total=Bytes;
                foreach(var file in Directory.GetFiles(root,"*.png").OrderBy(File.GetLastWriteTimeUtc))
                {
                    if(!clear && total<=cacheBudget)break;
                    var hash=Path.GetFileNameWithoutExtension(file);
                    if(requested.Contains(hash)||!System.Text.RegularExpressions.Regex.IsMatch(hash,"^[a-f0-9]{64}$")||!CacheStorage.IsOwned(root,file))continue;
                    var bytes=new FileInfo(file).Length;
                    try{File.Delete(file);verified.Remove(hash);total-=bytes;}catch(IOException){}catch(UnauthorizedAccessException){}
                }
            }
        }
        finally { lease=CacheStorage.Lease(root); }
    }
    public async Task<object> ClearUnused()
    {
        await serial.WaitAsync(shutdown.Token);
        try { var before=Bytes;Prune(true);return new {removedBytes=before-Bytes,remainingBytes=Bytes,budgetBytes=cacheBudget}; }
        finally { serial.Release(); }
    }
    public void Dispose() { shutdown.Cancel(); lease.Dispose(); }
}
