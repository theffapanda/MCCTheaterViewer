using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;

namespace MCCTheaterViewer;

// Local, optional enhancement cache. The ordinary map never waits for this job.
internal sealed class LocalScenes : IDisposable
{
    private readonly string root, assets;
    private readonly Action prepareExtractor;
    private readonly SharedRuntime sharedRuntime;
    private readonly long cacheBudget;
    private readonly Action<string, object?>? diagnostics;
    private FileStream? sceneLease;
    private readonly object gate = new();
    private readonly SemaphoreSlim serial = new(1, 1);
    private readonly ConcurrentDictionary<string, string> available = new();
    private CancellationTokenSource? cancellation;
    private string current = "", message = "", state = "idle", sceneUrl = "";
    private bool disposed;
    private readonly bool prototypeDds;
    public LocalScenes(string dataRoot, string assets, Action prepareExtractor, SharedRuntime sharedRuntime, long cacheBudget = 8L * 1024 * 1024 * 1024, Action<string, object?>? diagnostics = null, bool prototypeDds = false) { this.prototypeDds = prototypeDds; root = Path.Combine(dataRoot, "LocalScenes"); this.assets = assets; this.prepareExtractor = prepareExtractor; this.sharedRuntime = sharedRuntime; this.cacheBudget = Math.Max(0, cacheBudget); this.diagnostics = diagnostics; }
    public object Status(string name) { lock (gate) return new { map = name, state = current == name ? state : "idle", message = current == name ? message : "", url = current == name ? sceneUrl : "" }; }
    public void Start(string name, string mapFile)
    {
        lock (gate)
        {
            if (disposed || current == name && state == "preparing") return;
            cancellation?.Cancel(); cancellation = new CancellationTokenSource();
            current = name; state = "preparing"; message = "Checking installed game files..."; sceneUrl = "";
            var token = cancellation.Token;
            _ = Task.Run(async () => {
                try { await serial.WaitAsync(token); try { await Prepare(name, mapFile, token); } finally { serial.Release(); } }
                catch (OperationCanceledException) when (token.IsCancellationRequested) { }
                catch (Exception e) { Update(name, token, "error", "MCC visuals could not be prepared: " + e.Message + " The embedded map is still available."); }
            });
        }
    }
    public void Cancel() { lock (gate) { cancellation?.Cancel(); state = "idle"; message = "Embedded map active."; sceneUrl = ""; } }
    private void Update(string name, CancellationToken token, string next, string text, string url = "")
    { lock (gate) if (!disposed && !token.IsCancellationRequested && current == name) { state = next; message = text; sceneUrl = url; } }
    private static string Digest(string path, bool sha512 = false)
    { using var input = File.OpenRead(path); using HashAlgorithm hash = sha512 ? SHA512.Create() : SHA256.Create(); return BitConverter.ToString(hash.ComputeHash(input)).Replace("-", "").ToLowerInvariant(); }
    private static string DigestText(string text)
    { using var hash = SHA256.Create(); return BitConverter.ToString(hash.ComputeHash(Encoding.UTF8.GetBytes(text))).Replace("-", "").ToLowerInvariant(); }
    private async Task Prepare(string name, string mapFile, CancellationToken token)
    {
        var clock = diagnostics == null ? null : Stopwatch.StartNew();
        double previousSeconds = 0;
        void Trace(string phase, object? details = null)
        {
            if (clock == null) return;
            var elapsedSeconds = clock.Elapsed.TotalSeconds;
            var stageSeconds = elapsedSeconds - previousSeconds;
            previousSeconds = elapsedSeconds;
            try { using var hostProcess = Process.GetCurrentProcess(); diagnostics!("local-scenes-" + phase, new { map = name, elapsedSeconds, stageSeconds, hostCpuSeconds = hostProcess.TotalProcessorTime.TotalSeconds, details }); }
            catch (Exception error) { Debug.WriteLine("Unable to record local scene timing: " + error.Message); }
        }
        Trace("prepare-start");
        if (!File.Exists(mapFile)) throw new IOException("Choose your installed MCC halo3/maps folder.");
        Trace("extractor-assets-start");
        prepareExtractor(); token.ThrowIfCancellationRequested();
        Trace("extractor-assets-ready");
        // Hold source caches read-only throughout conversion so updates cannot mix revisions.
        using var mapLock = new FileStream(mapFile, FileMode.Open, FileAccess.Read, FileShare.Read);
        var shared = Path.Combine(Path.GetDirectoryName(mapFile)!, "shared.map");
        using var sharedLock = File.Exists(shared) ? new FileStream(shared, FileMode.Open, FileAccess.Read, FileShare.Read) : null;
        Trace("source-locks-ready");
        var mapHash = Digest(mapFile); Trace("map-hash-ready");
        var sharedHash = File.Exists(shared) ? Digest(shared) : "none"; Trace("shared-hash-ready", new { present = sharedLock != null });
        var converterHash = DigestText(string.Concat(new[] { "MCCSceneExtractor.dll", "Reclaimer.Blam.dll", "Reclaimer.Core.dll", "TagTool.dll", "Newtonsoft.Json.dll" }.Select(file => Digest(Path.Combine(assets, "extractor", file)))));
        Trace("converter-hash-ready");
        var materialCatalog = Path.Combine(assets, "extractor", "object-material-catalog.json");
        if (File.Exists(materialCatalog)) converterHash = DigestText(converterHash + "/object-material-catalog-v1/" + Digest(materialCatalog));
        var key = DigestText(mapHash + sharedHash + converterHash + "/lighting-materials-v3/prototype-surface-dds-v1/" + prototypeDds);
        var destination = Path.Combine(root, key); Directory.CreateDirectory(root);
        Trace("cache-validation-start");
        var cacheValid = ValidCache(destination, mapHash);
        Trace("cache-validation-ready", new { hit = cacheValid });
        if (cacheValid)
        {
            Trace("cache-activation-start");
            Activate(key, destination, name, token);
            Trace("cache-activation-ready");
            Update(name, token, "ready", "MCC visuals ready - cached locally", "/local-scene/" + key + "/scene.json");
            Trace("prepare-ready", new { cached = true });
            // Integrity and activation are complete. Maintenance must not delay
            // resource consumers or turn a usable scene into a loading error.
            try { Trace("cache-trim-start"); File.SetLastWriteTimeUtc(Path.Combine(destination, "complete.json"), DateTime.UtcNow); TrimCache(key); Trace("cache-trim-ready"); }
            catch (Exception trimError) when (trimError is IOException or UnauthorizedAccessException)
            { Trace("cache-trim-failed", new { error = trimError.Message }); }
            return;
        }
        token.ThrowIfCancellationRequested();
        Trace("runtime-ensure-start");
        var host = await sharedRuntime.Ensure(text => Update(name, token, "preparing", text), token);
        Trace("runtime-ensure-ready");
        var staging = Path.Combine(root, "staging-" + Guid.NewGuid().ToString("N")); Directory.CreateDirectory(staging);
        try
        {
            Trace("conversion-start");
            var start = new ProcessStartInfo(host) { Arguments = Quote(Path.Combine(assets, "extractor", "MCCSceneExtractor.dll")) + " " + Quote(mapFile) + " " + Quote(staging), WorkingDirectory = Path.Combine(assets, "extractor"), UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true };
            start.EnvironmentVariables["MCC_PROTOTYPE_SURFACE_DDS"] = prototypeDds ? "1" : "0";
            if (File.Exists(materialCatalog)) start.Arguments += " --object-material-catalog " + Quote(materialCatalog);
            start.EnvironmentVariables["DOTNET_ROLL_FORWARD"] = "LatestPatch";
            using var process = new Process { StartInfo = start };
            if (!process.Start()) throw new IOException("Unable to start local converter.");
            using var stop = token.Register(() => { try { if (!process.HasExited) process.Kill(); } catch (InvalidOperationException) { } });
            var errors = process.StandardError.ReadToEndAsync();
            string? line; while ((line = await process.StandardOutput.ReadLineAsync()) != null) Update(name, token, "preparing", line);
            process.WaitForExit(); token.ThrowIfCancellationRequested();
            var error = await errors;
            Trace("conversion-process-exit", new { exitCode = process.ExitCode });
            if (process.ExitCode != 0) throw new IOException("Local converter failed. " + error.Split('\n').FirstOrDefault());
            var sceneFile = Path.Combine(staging, "scene.json");
            using (var scene = JsonDocument.Parse(File.ReadAllText(sceneFile)))
            {
                if (scene.RootElement.GetProperty("schema").GetString() != "mcc-local-scene/v1" || scene.RootElement.GetProperty("sourceMapHash").GetString() != mapHash || scene.RootElement.GetProperty("triangleCount").GetInt32() < 1) throw new IOException("Converted scene failed validation.");
            }
            Trace("conversion-file-hash-start");
            var files = Directory.GetFiles(staging).Select(f => new { name = Path.GetFileName(f), bytes = new FileInfo(f).Length, hash = Digest(f) }).ToArray();
            Trace("conversion-file-hash-ready", new { files = files.Length, bytes = files.Sum(f => f.bytes) });
            if (files.Sum(f => f.bytes) > 2048L * 1024 * 1024) throw new IOException("Prepared scene exceeds the local cache limit.");
            Trace("conversion-resource-closure-start");
            if (files.Any(f => !SafeAsset(f.name)) || !SceneResourcesComplete(staging, mapHash, files.Select(f => f.name))) throw new IOException("Prepared scene references missing or unsupported local resources.");
            Trace("conversion-validation-ready", new { files = files.Length });
            File.WriteAllText(Path.Combine(staging, "complete.json"), JsonSerializer.Serialize(new { mapHash, sharedHash, files }));
            token.ThrowIfCancellationRequested();
            Trace("cache-activation-start");
            if (Directory.Exists(destination) && !CacheStorage.TryRemove(root, destination)) throw new IOException("Prepared scene is in use by another viewer.");
            Directory.Move(staging, destination); Activate(key, destination, name, token);
            Trace("cache-activation-ready");
            Update(name, token, "ready", "MCC visuals ready - prepared from your game files", "/local-scene/" + key + "/scene.json");
            Trace("prepare-ready", new { cached = false });
            try { Trace("cache-trim-start"); TrimCache(key); Trace("cache-trim-ready"); }
            catch (Exception trimError) when (trimError is IOException or UnauthorizedAccessException)
            { Trace("cache-trim-failed", new { error = trimError.Message }); }
        }
        finally { if (Directory.Exists(staging)) RemoveCacheDirectory(staging); }
    }
    private bool ValidCache(string directory, string mapHash)
    {
        try
        {
            var marker = Path.Combine(directory, "complete.json"); if (!File.Exists(marker)) return false;
            using var doc = JsonDocument.Parse(File.ReadAllText(marker));
            if (doc.RootElement.GetProperty("mapHash").GetString() != mapHash) return false;
            var entries = doc.RootElement.GetProperty("files").EnumerateArray().ToArray();
            if (!new[] { "scene.json", "vertices.bin", "indices.bin", "lighting.bin" }.All(required => entries.Any(e => e.GetProperty("name").GetString() == required))) return false;
            foreach (var entry in entries)
            {
                var name = entry.GetProperty("name").GetString()!;
                if (!SafeAsset(name)) return false; var file = Path.Combine(directory, name);
                if (!File.Exists(file) || new FileInfo(file).Length != entry.GetProperty("bytes").GetDouble() || Digest(file) != entry.GetProperty("hash").GetString()) return false;
            }
            return SceneResourcesComplete(directory, mapHash, entries.Select(e => e.GetProperty("name").GetString()!));
        }
        catch (Exception e) when (e is IOException or JsonException or UnauthorizedAccessException or InvalidOperationException or ArgumentException or FormatException or InvalidCastException or OverflowException or System.Collections.Generic.KeyNotFoundException) { return false; }
    }
    private static bool SceneResourcesComplete(string directory, string mapHash, IEnumerable<string> names)
    {
        var files = new HashSet<string>(names, StringComparer.Ordinal);
        using var scene = JsonDocument.Parse(File.ReadAllText(Path.Combine(directory, "scene.json")));
        if (scene.RootElement.GetProperty("schema").GetString() != "mcc-local-scene/v1" || scene.RootElement.GetProperty("sourceMapHash").GetString() != mapHash) return false;
        // Validate manifest dependencies, not just whatever files happened to be
        // listed in complete.json. Optional streams stay optional for old scenes.
        bool Visit(JsonElement value, bool resource = false)
        {
            if (value.ValueKind == JsonValueKind.Object)
                return value.EnumerateObject().All(p => Visit(p.Value, p.Name == "url" || p.Name == "vertices" || p.Name == "indices" || p.Name == "texture" || p.Name == "files" || p.Name == "file"));
            if (value.ValueKind == JsonValueKind.Array) return value.EnumerateArray().All(v => Visit(v, resource));
            if (resource && value.ValueKind == JsonValueKind.String)
            {
                var name = value.GetString()!;
                // Equipment meshes have inline base64 vertices/indices. Only
                // filename references consume resources from the scene server.
                if (!name.EndsWith(".bin", StringComparison.OrdinalIgnoreCase) && !name.EndsWith(".png", StringComparison.OrdinalIgnoreCase) && !name.EndsWith(".dds", StringComparison.OrdinalIgnoreCase) && !name.EndsWith(".json", StringComparison.OrdinalIgnoreCase)) return true;
                return SafeAsset(name) && files.Contains(name);
            }
            return true;
        }
        return Visit(scene.RootElement);
    }
    private static bool SafeAsset(string name) => Regex.IsMatch(name, "^(query-[a-zA-Z0-9-]+\\.(json|bin|dds|png)|scene\\.json|vertices\\.bin|indices\\.bin|tangents\\.bin|exposure-weight\\.bin|cook-(cc0236|c78d78|dd0236)\\.bin|reflection-cube-[0-9]+\\.bin|texture-[0-9]+\\.png|mips-[0-9]+\\.bin|effect-[0-9]+-[0-9]+\\.png|lighting\\.bin|lighting-[0-9]+-(coeff|intensity)-[0-9]+\\.png)$");
    public string Resolve(string key, string name)
    {
        if (!Regex.IsMatch(key, "^[a-f0-9]{64}$") || !SafeAsset(name) || !available.TryGetValue(key, out var directory)) throw new FileNotFoundException("Local scene is not ready.");
        return Path.Combine(directory, name);
    }
    private void TrimCache(string keep)
    {
        var caches = Directory.GetDirectories(root).Where(d => Regex.IsMatch(Path.GetFileName(d), "^[a-f0-9]{64}$") && Path.GetFileName(d) != keep && File.Exists(Path.Combine(d, "complete.json")))
            .OrderByDescending(d => File.GetLastWriteTimeUtc(Path.Combine(d, "complete.json"))).ToArray();
        long total = CacheStorage.Bytes(root, Path.Combine(root, keep)) + caches.Sum(directory => CacheStorage.Bytes(root, directory));
        foreach (var directory in caches.Reverse())
        {
            if (total <= cacheBudget) break;
            var bytes = CacheStorage.Bytes(root, directory);
            if (CacheStorage.TryRemove(root, directory)) { available.TryRemove(Path.GetFileName(directory), out _); total -= bytes; }
        }
    }
    private void Activate(string key, string directory, string name, CancellationToken token)
    {
        lock (gate)
        {
            token.ThrowIfCancellationRequested();
            if (disposed || current != name) throw new OperationCanceledException(token);
            var next = CacheStorage.Lease(directory);
            sceneLease?.Dispose(); sceneLease = next; available[key] = directory;
        }
    }
    public async Task<object> ClearUnused()
    {
        await serial.WaitAsync();
        try {
            long removed = 0;
            if (Directory.Exists(root)) foreach (var directory in Directory.GetDirectories(root).Where(d => Regex.IsMatch(Path.GetFileName(d), "^[a-f0-9]{64}$")))
            { var bytes = CacheStorage.Bytes(root, directory); if (CacheStorage.TryRemove(root, directory)) { available.TryRemove(Path.GetFileName(directory), out _); removed += bytes; } }
            return new { removedBytes = removed, remainingBytes = CacheStorage.Bytes(root, root), budgetBytes = cacheBudget };
        } finally { serial.Release(); }
    }
    private void RemoveCacheDirectory(string directory)
    {
        var full = Path.GetFullPath(directory);
        if (!full.StartsWith(Path.GetFullPath(root) + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase) || (File.GetAttributes(full) & FileAttributes.ReparsePoint) != 0) throw new IOException("Unsafe local cache path.");
        // Converter output is flat. Refuse unexpected directories rather than following them.
        if (Directory.GetDirectories(full).Length != 0) throw new IOException("Unexpected local cache subdirectory.");
        foreach (var file in Directory.GetFiles(full)) File.Delete(file); Directory.Delete(full);
    }
    private static string Quote(string value) => "\"" + value.Replace("\"", "") + "\"";
    public void Dispose() { lock (gate) { disposed = true; cancellation?.Cancel(); sceneLease?.Dispose(); } }
}
