using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net.Http;
using System.Security.Cryptography;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;

namespace MCCTheaterViewer;

// Local, optional enhancement cache. The ordinary map never waits for this job.
// Completed scenes are retained until the user explicitly clears them.
internal sealed class LocalScenes : IDisposable
{
    // Extracted textures can repeat before hard-link deduplication. Limit the
    // saved physical scene separately from its temporary unpacked form.
    private const long MaximumPreparedSceneBytes = 8L * 1024 * 1024 * 1024;
    private readonly string root, assets;
    private readonly Action prepareExtractor;
    private readonly Func<string, string>? assetIdentity;
    private readonly Func<string>? prepareConstructPreview;
    private readonly SharedRuntime sharedRuntime;
    private long cacheBudget;
    private readonly Action<string, object?>? diagnostics;
    private FileStream? sceneLease;
    private readonly object gate = new();
    private readonly SemaphoreSlim serial = new(1, 1);
    private readonly ConcurrentDictionary<string, string> available = new();
    private readonly ConcurrentDictionary<string, (long Bytes, long ModifiedTicks, string Hash)> verifiedSources = new(StringComparer.OrdinalIgnoreCase);
    // Saved scene checks (validated-scenes.json). The file is read on a pool thread started by the constructor: on the window
    // thread it held viewer startup 0.68 s (measured 12-14: 15 MB, 62 scenes, 170,000 file rows, about a dozen of the scenes
    // still on disk). Every use waits for that read. Rows of scenes that are gone are not loaded, so the next save drops them.
    private readonly ConcurrentDictionary<string, ValidatedScene> validatedSceneRows = new(StringComparer.OrdinalIgnoreCase);
    private readonly Task validatedScenesLoad; private int validatedScenesSkipped;
    private ConcurrentDictionary<string, ValidatedScene> validatedScenes { get { validatedScenesLoad.Wait(); return validatedSceneRows; } }
    private readonly object validationGate = new();
    private readonly string validationPath;
    private sealed record ValidatedScene(string MapHash, string SharedHash, bool FirstFrame, long MarkerBytes, long MarkerTicks,
        (string Name, long Bytes, long ModifiedTicks)[] Files);
    private readonly ConcurrentDictionary<string, (long Bytes, long ModifiedTicks, string Hash)> inventoryHashes = new(StringComparer.OrdinalIgnoreCase);
    private readonly object inventoryGate = new();
    private readonly string inventoryPath;
    private CancellationTokenSource? cancellation;
    private CancellationTokenSource? prewarmCancellation;
    // Running background conversion. Start raises its priority when a viewer waits on its map.
    private Process? backgroundConverter;
    private string current = "", message = "", state = "idle", sceneUrl = "", prewarmMap = "", prewarmState = "idle", prewarmMessage = "";
    private bool upgrading;
    // A finished upgrade whose visuals differ from the scene on screen. That scene stays for the whole view; the next
    // opening of the map uses the new one.
    private bool updated;
    private string currentSources = "";
    private bool disposed;
    private readonly bool prototypeDds, reuseEarlierScenes, reuseStages;
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool CreateHardLink(string newFileName, string existingFileName, IntPtr securityAttributes);
    public LocalScenes(string dataRoot, string assets, Action prepareExtractor, SharedRuntime sharedRuntime, long cacheBudget = 8L * 1024 * 1024 * 1024, Action<string, object?>? diagnostics = null, bool prototypeDds = false, Func<string, string>? assetIdentity = null, Func<string>? prepareConstructPreview = null, bool reuseEarlierScenes = true, bool reuseStages = true)
    {
        this.prototypeDds = prototypeDds; this.reuseEarlierScenes = reuseEarlierScenes; this.reuseStages = reuseStages; root = Path.Combine(dataRoot, "LocalScenes"); inventoryPath = Path.Combine(root, "source-fingerprints.json"); validationPath = Path.Combine(root, "validated-scenes.json");
        this.assets = assets; this.prepareExtractor = prepareExtractor; this.sharedRuntime = sharedRuntime;
        this.cacheBudget = Math.Max(0, cacheBudget); this.diagnostics = diagnostics;
        this.assetIdentity = assetIdentity; this.prepareConstructPreview = prepareConstructPreview;
        try
        {
            if (File.Exists(inventoryPath))
            {
                using var document = JsonDocument.Parse(File.ReadAllText(inventoryPath));
                foreach (var item in document.RootElement.GetProperty("files").EnumerateArray())
                {
                    var path = item.GetProperty("path").GetString() ?? "";
                    var hash = item.GetProperty("hash").GetString() ?? "";
                    if (Path.IsPathRooted(path) && Regex.IsMatch(hash, "^[a-f0-9]{64}$"))
                        inventoryHashes[Path.GetFullPath(path)] = ((long)item.GetProperty("bytes").GetDouble(), long.Parse(item.GetProperty("modifiedTicks").GetString() ?? "0"), hash);
                }
            }
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or JsonException or InvalidOperationException or ArgumentException or FormatException or OverflowException) { inventoryHashes.Clear(); }
        validatedScenesLoad = Task.Run(LoadValidatedScenes);
        // Rows were left out: write the shorter file now, so later starts do not read them again.
        validatedScenesLoad.ContinueWith(_ => { if (validatedScenesSkipped > 0) SaveValidatedScenes(); }, TaskContinuationOptions.OnlyOnRanToCompletion);
    }
    private void LoadValidatedScenes()
    {
        try
        {
            if (!File.Exists(validationPath)) return;
            using var document = JsonDocument.Parse(File.ReadAllText(validationPath));
            foreach (var item in document.RootElement.GetProperty("scenes").EnumerateArray())
            {
                var key = item.GetProperty("key").GetString() ?? "";
                if (!Regex.IsMatch(key, "^[a-f0-9]{64}$")) continue;
                if (!Directory.Exists(Path.Combine(root, key))) { validatedScenesSkipped++; continue; }
                var files = item.GetProperty("files").EnumerateArray().Select(file =>
                    (file.GetProperty("name").GetString() ?? "", (long)file.GetProperty("bytes").GetDouble(),
                        long.Parse(file.GetProperty("modifiedTicks").GetString() ?? "0", System.Globalization.CultureInfo.InvariantCulture))).ToArray();
                if (files.Length == 0 || files.Any(file => !SafeAsset(file.Item1))) continue;
                validatedSceneRows[Path.Combine(root, key)] = new ValidatedScene(
                    item.GetProperty("mapHash").GetString() ?? "", item.GetProperty("sharedHash").GetString() ?? "",
                    item.GetProperty("firstFrame").GetBoolean(), (long)item.GetProperty("markerBytes").GetDouble(),
                    long.Parse(item.GetProperty("markerTicks").GetString() ?? "0", System.Globalization.CultureInfo.InvariantCulture), files);
            }
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or JsonException or InvalidOperationException or ArgumentException or FormatException or OverflowException or KeyNotFoundException) { validatedSceneRows.Clear(); }
    }
    public void SetCacheBudget(long bytes) => Interlocked.Exchange(ref cacheBudget, Math.Max(0, bytes));
    private long CacheBudget => Interlocked.Read(ref cacheBudget);
    public object Status(string name) { lock (gate) return new { map = name, state = current == name ? state : "idle", message = current == name ? message : "", url = current == name ? sceneUrl : "", upgrading = current == name && upgrading, updated = current == name && updated }; }
    // A campaign map is prepared one section (scenario structure BSP) at a time: the same installed
    // files give a different scene per section. The section joins the shared-cache identity, the one
    // value every cache key, completion marker and reuse lookup already compares, so each section
    // has its own scenes and never matches another section's or the whole map's.
    private static string SourcesIdentity(string sharedHash, int? section) => section == null ? sharedHash : DigestText(sharedHash + "/section/" + section);
    // File digest of an installed map (cached by size and time), for pages that validate a scene against it.
    public string SourceHash(string mapFile) => SourceDigest(mapFile);
    public void Start(string name, string mapFile, int? section = null)
    {
        lock (gate)
        {
            // The host starts a film's map when its page begins to open and the page asks again once the film is decoded.
            // The second request joins the first: restarting would stop a conversion that is already under way.
            var sources = SourceStamp(mapFile);
            if (disposed || current == name && (state == "preparing" || state == "ready" && !updated) && currentSources == sources) return;
            if (updated) { foreach (var pair in available.Where(pair => sceneUrl.Contains(pair.Key)).ToArray()) available.TryRemove(pair.Key, out _); sourceMapDirectories.Clear(); updated = false; }
            currentSources = sources;
            if (!string.Equals(prewarmMap, name, StringComparison.OrdinalIgnoreCase)) prewarmCancellation?.Cancel();
            else SetPriority(backgroundConverter, ProcessPriorityClass.Normal);
            cancellation?.Cancel(); cancellation = new CancellationTokenSource();
            current = name; state = "preparing"; message = "Checking installed game files..."; sceneUrl = ""; upgrading = true;
            var token = cancellation.Token;
            _ = Task.Run(async () => {
                try
                {
                    await serial.WaitAsync(token);
                    try
                    {
                        // A request reads the same immutable installed inputs in
                        // up to three stages. Hold source read leases across the
                        // request and hash them once for all stages.
                        if (!File.Exists(mapFile)) throw new IOException("Choose your installed MCC halo3/maps folder.");
                        using var requestMapLock = new FileStream(mapFile, FileMode.Open, FileAccess.Read, FileShare.Read);
                        var requestShared = Path.Combine(Path.GetDirectoryName(mapFile)!, "shared.map");
                        using var requestSharedLock = File.Exists(requestShared) ? new FileStream(requestShared, FileMode.Open, FileAccess.Read, FileShare.Read) : null;
                        var requestMapHash = SourceDigest(mapFile);
                        var requestSharedHash = requestSharedLock == null ? "none" : SourceDigest(requestShared);
                        // A completed scene from this converter opens directly.
                        if (!await Prepare(name, mapFile, token, onlyExisting: true, knownMapHash: requestMapHash, knownSharedHash: requestSharedHash, section: section))
                        {
                            // Every converter build has its own cache key, yet a rebuild
                            // changes only a few of a scene's files. Show the newest
                            // complete scene an earlier converter made from these same
                            // installed files, and keep it on screen while this one is
                            // made (FinishUpgrade): replacing the scene reloads the view.
                            bool earlierReady = reuseEarlierScenes && ActivateEarlierScene(name, token, requestMapHash, SourcesIdentity(requestSharedHash, section));
                            // Every map prepares its complete scene the same way; no map is
                            // shown from a reduced first-frame scene.
                            bool previewReady = earlierReady;
                            try { await Prepare(name, mapFile, token, quiet: previewReady, knownMapHash: requestMapHash, knownSharedHash: requestSharedHash, section: section); }
                            catch (Exception) when (previewReady && !token.IsCancellationRequested)
                            {
                                string previewUrl;
                                lock (gate) previewUrl = sceneUrl;
                                Update(name, token, "ready", "MCC visuals from an earlier version are shown; updating them failed and will retry next time.", previewUrl);
                            }
                        }
                        // A superseded same-map request must not finish its successor's upgrade.
                        lock (gate) if (current == name && cancellation?.Token == token) upgrading = false;
                    }
                    finally { serial.Release(); }
                }
                catch (OperationCanceledException) when (token.IsCancellationRequested) { lock (gate) if (current == name && cancellation?.Token == token) upgrading = false; }
                catch (Exception e) { lock (gate) if (current == name && cancellation?.Token == token) upgrading = false; Update(name, token, "error", "MCC visuals could not be prepared: " + e.Message + " The embedded map is still available."); }
            });
        }
    }
    private static string SourceStamp(string mapFile)
    {
        string Stamp(string file) { try { var info = new FileInfo(file); return info.Exists ? info.Length + "/" + info.LastWriteTimeUtc.Ticks : "none"; } catch (Exception error) when (error is IOException or UnauthorizedAccessException) { return "none"; } }
        return mapFile + "|" + Stamp(mapFile) + "|" + Stamp(Path.Combine(Path.GetDirectoryName(mapFile) ?? "", "shared.map"));
    }
    // An upgrade finished behind a scene that is already on screen. Swapping the scene url makes the 3D view drop its
    // materials and load again (~30 s), so it is never swapped under a viewer: mostly only the recorded build recipes
    // differ, and real differences are offered (Status.updated) and used the next time the map opens.
    private void FinishUpgrade(string name, CancellationToken token, string finished)
    {
        string shownUrl; lock (gate) shownUrl = sceneUrl;
        var match = Regex.Match(shownUrl, "^/local-scene/([a-f0-9]{64})/");
        bool same = match.Success && SameVisuals(Path.Combine(root, match.Groups[1].Value), finished);
        lock (gate)
        {
            if (disposed || token.IsCancellationRequested || current != name || state != "ready") return;
            updated = !same;
            message = same ? "MCC visuals ready - cached locally" : "Updated MCC visuals are ready; they are used the next time this map opens.";
        }
        try { diagnostics?.Invoke("local-scenes-upgrade-finished", new { map = name, same }); } catch { }
    }
    // Two complete scenes draw the same when every file but scene.json has the same hash and the two scene.json differ
    // only inside "recipe":"<64 hex>" values (SceneReuse.cs: the converter code that made a stage, not its output).
    // Reads in small pieces: this runs while a film plays.
    internal static bool SameVisuals(string earlier, string later)
    {
        try
        {
            Dictionary<string, string> Files(string directory)
            {
                using var marker = JsonDocument.Parse(File.ReadAllText(Path.Combine(directory, "complete.json")));
                return marker.RootElement.GetProperty("files").EnumerateArray().Where(file => file.GetProperty("name").GetString() != "scene.json")
                    .ToDictionary(file => file.GetProperty("name").GetString()!, file => file.GetProperty("hash").GetString()!, StringComparer.Ordinal);
            }
            var before = Files(earlier); var after = Files(later);
            if (before.Count != after.Count || before.Any(pair => !after.TryGetValue(pair.Key, out var hash) || hash != pair.Value)) return false;
            using var left = new FileStream(Path.Combine(earlier, "scene.json"), FileMode.Open, FileAccess.Read, FileShare.Read);
            using var right = new FileStream(Path.Combine(later, "scene.json"), FileMode.Open, FileAccess.Read, FileShare.Read);
            if (left.Length != right.Length) return false;
            const int Size = 65536, Hex = 64; const string Label = "\"recipe\":\"";
            var a = new byte[Size]; var b = new byte[Size]; long position = 0;
            int Fill(FileStream stream, byte[] buffer) { int total = 0, read; while (total < buffer.Length && (read = stream.Read(buffer, total, buffer.Length - total)) > 0) total += read; return total; }
            while (position < left.Length)
            {
                left.Position = right.Position = position;
                int count = Fill(left, a); if (count == 0 || Fill(right, b) != count) return false;
                int at = 0; while (at < count && a[at] == b[at]) at++;
                if (at == count) { position += count; continue; }
                // The first difference must lie in a recipe's value; continue behind that value.
                long difference = position + at, start = Math.Max(0, difference - Hex - Label.Length);
                var window = new byte[2 * Hex + Label.Length + 2]; var other = new byte[window.Length];
                left.Position = right.Position = start;
                int length = Fill(left, window); if (Fill(right, other) != length) return false;
                string one = Encoding.ASCII.GetString(window, 0, length), two = Encoding.ASCII.GetString(other, 0, length);
                int offset = (int)(difference - start), label = one.LastIndexOf(Label, offset, StringComparison.Ordinal);
                if (label < 0 || offset < label + Label.Length || offset >= label + Label.Length + Hex) return false;
                var value = new Regex("\\G[a-f0-9]{64}\"");
                if (string.CompareOrdinal(one, label, two, label, Label.Length) != 0 || !value.IsMatch(one, label + Label.Length) || !value.IsMatch(two, label + Label.Length)) return false;
                position = start + label + Label.Length + Hex;
            }
            return true;
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or JsonException or InvalidOperationException or KeyNotFoundException or ArgumentException) { return false; }
    }
    public Task<object> StartPrewarm(IEnumerable<(string Name, string MapFile)> maps, Action<string> report)
    {
        void SafeReport(string text) { lock (gate) prewarmMessage = text; try { report(text); } catch (Exception error) { Debug.WriteLine("Unable to report map preparation: " + error.Message); } }
        var installed = maps.Where(map => File.Exists(map.MapFile)).ToArray();
        if (installed.Length == 0) throw new IOException("No supported installed maps were found in the selected folder.");
        CancellationTokenSource job;
        lock (gate)
        {
            if (disposed) throw new ObjectDisposedException(nameof(LocalScenes));
            if (prewarmCancellation != null) throw new InvalidOperationException("Map preparation is already running.");
            prewarmCancellation = job = new CancellationTokenSource();
            prewarmState = "running"; prewarmMessage = "Starting map preparation...";
        }
        return Task.Run<object>(async () =>
        {
            int prepared = 0, reused = 0, failed = 0;
            var errors = new List<string>();
            try
            {
                // Superseded scenes would otherwise count against the cache budget.
                RemoveSupersededScenes();
                foreach (var map in installed)
                {
                    job.Token.ThrowIfCancellationRequested();
                    lock (gate) prewarmMap = map.Name;
                    SafeReport($"Preparing {map.Name} ({prepared + reused + 1}/{installed.Length})...");
                    await serial.WaitAsync(job.Token);
                    try
                    {
                        try
                        {
                            if (await Prepare(map.Name, map.MapFile, job.Token, foreground: false,
                                progress: text => SafeReport(map.Name + ": " + text))) reused++;
                            else prepared++;
                        }
                        catch (Exception error) when (error is not OperationCanceledException && error is not CacheBudgetReachedException)
                        {
                            failed++;
                            errors.Add(map.Name + ": " + error.Message);
                            SafeReport(map.Name + " could not be prepared; continuing with installed maps.");
                        }
                    }
                    finally { serial.Release(); }
                }
                lock (gate) prewarmState = failed == 0 ? "complete" : "error";
                SafeReport($"Map preparation complete: {prepared} prepared, {reused} already cached, {failed} failed.");
                return new { ok = failed == 0, prepared, reused, failed, errors, total = installed.Length, budgetFull = false };
            }
            catch (OperationCanceledException) when (job.IsCancellationRequested)
            { lock (gate) prewarmState = "stopped"; SafeReport($"Map preparation stopped: {prepared} prepared, {reused} already cached."); return new { ok = false, prepared, reused, total = installed.Length, cancelled = true }; }
            catch (CacheBudgetReachedException)
            { lock (gate) prewarmState = "budget-full"; SafeReport($"Map cache limit reached: {prepared} prepared, {reused} already cached; the next map would pass it. Increase the limit to prepare more maps."); return new { ok = false, prepared, reused, total = installed.Length, budgetFull = true }; }
            catch (Exception error)
            { lock (gate) prewarmState = "error"; SafeReport("Map preparation stopped: " + error.Message); return new { ok = false, prepared, reused, total = installed.Length, error = error.Message }; }
            finally { lock (gate) { if (prewarmCancellation == job) { prewarmCancellation = null; prewarmMap = ""; } } job.Dispose(); }
        });
    }
    public void CancelPrewarm() { lock (gate) prewarmCancellation?.Cancel(); }
    public void Cancel() { lock (gate) { cancellation?.Cancel(); state = "idle"; message = "Embedded map active."; sceneUrl = ""; upgrading = false; updated = false; } }
    private void Update(string name, CancellationToken token, string next, string text, string url = "")
    { lock (gate) if (!disposed && !token.IsCancellationRequested && current == name) { state = next; message = text; sceneUrl = url; } }
    private static string Digest(string path, bool sha512 = false)
    { using var input = File.OpenRead(path); using HashAlgorithm hash = sha512 ? SHA512.Create() : SHA256.Create(); return BitConverter.ToString(hash.ComputeHash(input)).Replace("-", "").ToLowerInvariant(); }
    private static string DigestText(string text)
    { using var hash = SHA256.Create(); return BitConverter.ToString(hash.ComputeHash(Encoding.UTF8.GetBytes(text))).Replace("-", "").ToLowerInvariant(); }
    private string SourceDigest(string file)
    {
        file = Path.GetFullPath(file);
        var before = new FileInfo(file);
        if (verifiedSources.TryGetValue(file, out var saved) && saved.Bytes == before.Length && saved.ModifiedTicks == before.LastWriteTimeUtc.Ticks)
            return saved.Hash;
        if (inventoryHashes.TryGetValue(file, out var persisted) && persisted.Bytes == before.Length && persisted.ModifiedTicks == before.LastWriteTimeUtc.Ticks)
        {
            verifiedSources[file] = persisted;
            return persisted.Hash;
        }
        var hash = Digest(file);
        var after = new FileInfo(file);
        if (after.Length != before.Length || after.LastWriteTimeUtc != before.LastWriteTimeUtc)
            throw new IOException("Installed map changed while its identity was checked.");
        verifiedSources[file] = (after.Length, after.LastWriteTimeUtc.Ticks, hash);
        return hash;
    }
    private string ConverterHash(bool firstFrame)
    {
        string AssetHash(string file) => assetIdentity == null ? Digest(Path.Combine(assets, "extractor", file)) : assetIdentity("extractor/" + file);
        var hash = DigestText(string.Concat(new[] { "MCCSceneExtractor.dll", "Reclaimer.Blam.dll", "Reclaimer.Core.dll", "TagTool.dll", "Newtonsoft.Json.dll" }.Select(AssetHash)));
        var materialCatalog = Path.Combine(assets, "extractor", "object-material-catalog.json");
        if (assetIdentity != null || File.Exists(materialCatalog)) hash = DigestText(hash + "/object-material-catalog-v1/" + AssetHash("object-material-catalog.json"));
        if (firstFrame) hash = DigestText(hash + "/first-frame-extractor-v1/" + AssetHash("MCCSceneExtractor.Fast.dll"));
        return hash;
    }
    private string CacheKey(string mapHash, string sharedHash, string converterHash, bool firstFrame)
    {
        return DigestText(mapHash + sharedHash + converterHash + "/lighting-materials-v3/prototype-surface-dds-v1/" + prototypeDds + (firstFrame ? "/first-frame-v2" : ""));
    }
    private string InventoryDigest(string file)
    {
        file = Path.GetFullPath(file);
        var before = new FileInfo(file);
        if (inventoryHashes.TryGetValue(file, out var existing) && existing.Bytes == before.Length && existing.ModifiedTicks == before.LastWriteTimeUtc.Ticks) return existing.Hash;
        var hash = Digest(file);
        var after = new FileInfo(file);
        if (after.Length != before.Length || after.LastWriteTimeUtc != before.LastWriteTimeUtc) throw new IOException("Installed map changed during storage measurement.");
        RememberDigest(file, hash);
        return hash;
    }
    private void RememberDigest(string file, string hash)
    {
        file = Path.GetFullPath(file);
        var info = new FileInfo(file);
        lock (inventoryGate)
        {
            if (inventoryHashes.TryGetValue(file, out var prior) && prior.Bytes == info.Length && prior.ModifiedTicks == info.LastWriteTimeUtc.Ticks && prior.Hash == hash) return;
            inventoryHashes[file] = (info.Length, info.LastWriteTimeUtc.Ticks, hash);
            try
            {
                Directory.CreateDirectory(root);
                var temporary = inventoryPath + ".tmp";
                var rows = inventoryHashes.OrderBy(pair => pair.Key, StringComparer.OrdinalIgnoreCase)
                    .Select(pair => new { path = pair.Key, bytes = pair.Value.Bytes, modifiedTicks = pair.Value.ModifiedTicks.ToString(), hash = pair.Value.Hash }).ToArray();
                File.WriteAllText(temporary, JsonSerializer.Serialize(new { files = rows }));
                if (File.Exists(inventoryPath)) File.Replace(temporary, inventoryPath, null);
                else File.Move(temporary, inventoryPath);
            }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException)
            { try { File.Delete(inventoryPath + ".tmp"); } catch (IOException) { } }
        }
    }
    private sealed record InventoryScene(string Key, string Map, string MapHash, string SharedHash, bool Full, bool Compatible, long StoredBytes, long PreparedBytes, DateTime Saved);
    // Bump when the storage summary or SceneResourcesComplete rules change.
    private const string StorageInventorySchema = "mcc-storage-inventory/v1";
    private sealed record InventoryStamp(long MarkerBytes, long MarkerTicks, long SceneBytes, long SceneTicks);
    private readonly ConcurrentDictionary<string, (InventoryStamp Stamp, InventoryScene Scene)> inventoryScenes = new(StringComparer.Ordinal);
    private readonly object storageInventoryGate = new();
    private bool storageInventoryLoaded;
    private string StorageInventoryPath => Path.Combine(root, "storage-inventory.json");
    private static InventoryStamp? SceneStamp(string directory)
    {
        var marker = new FileInfo(Path.Combine(directory, "complete.json"));
        var scene = new FileInfo(Path.Combine(directory, "scene.json"));
        if (!marker.Exists || !scene.Exists || ((marker.Attributes | scene.Attributes) & FileAttributes.ReparsePoint) != 0) return null;
        return new InventoryStamp(marker.Length, marker.LastWriteTimeUtc.Ticks, scene.Length, scene.LastWriteTimeUtc.Ticks);
    }
    private void LoadStorageInventory()
    {
        lock (storageInventoryGate)
        {
            if (storageInventoryLoaded) return;
            storageInventoryLoaded = true;
            try
            {
                if (!File.Exists(StorageInventoryPath)) return;
                using var document = JsonDocument.Parse(File.ReadAllText(StorageInventoryPath));
                if (document.RootElement.GetProperty("schema").GetString() != StorageInventorySchema) return;
                long Ticks(JsonElement item, string name) => long.Parse(item.GetProperty(name).GetString() ?? "0", System.Globalization.CultureInfo.InvariantCulture);
                foreach (var item in document.RootElement.GetProperty("scenes").EnumerateArray())
                {
                    var key = item.GetProperty("key").GetString() ?? "";
                    if (!Regex.IsMatch(key, "^[a-f0-9]{64}$")) continue;
                    var stamp = new InventoryStamp((long)item.GetProperty("markerBytes").GetDouble(), Ticks(item, "markerTicks"), (long)item.GetProperty("sceneBytes").GetDouble(), Ticks(item, "sceneTicks"));
                    inventoryScenes[key] = (stamp, new InventoryScene(key, item.GetProperty("map").GetString() ?? "", item.GetProperty("mapHash").GetString() ?? "",
                        item.GetProperty("sharedHash").GetString() ?? "", item.GetProperty("full").GetBoolean(), item.GetProperty("compatible").GetBoolean(),
                        (long)item.GetProperty("storedBytes").GetDouble(), (long)item.GetProperty("preparedBytes").GetDouble(), new DateTime(Ticks(item, "savedTicks"), DateTimeKind.Utc)));
                }
            }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException or JsonException or InvalidOperationException or ArgumentException or FormatException or OverflowException or KeyNotFoundException) { inventoryScenes.Clear(); }
        }
    }
    private void SaveStorageInventory()
    {
        lock (storageInventoryGate)
        {
            foreach (var key in inventoryScenes.Keys.Where(key => !Directory.Exists(Path.Combine(root, key))).ToArray()) inventoryScenes.TryRemove(key, out _);
            try
            {
                Directory.CreateDirectory(root);
                string Text(long value) => value.ToString(System.Globalization.CultureInfo.InvariantCulture);
                var rows = inventoryScenes.OrderBy(pair => pair.Key, StringComparer.Ordinal).Select(pair => new {
                    key = pair.Key, markerBytes = pair.Value.Stamp.MarkerBytes, markerTicks = Text(pair.Value.Stamp.MarkerTicks),
                    sceneBytes = pair.Value.Stamp.SceneBytes, sceneTicks = Text(pair.Value.Stamp.SceneTicks),
                    map = pair.Value.Scene.Map, mapHash = pair.Value.Scene.MapHash, sharedHash = pair.Value.Scene.SharedHash,
                    full = pair.Value.Scene.Full, compatible = pair.Value.Scene.Compatible, storedBytes = pair.Value.Scene.StoredBytes,
                    preparedBytes = pair.Value.Scene.PreparedBytes, savedTicks = Text(pair.Value.Scene.Saved.Ticks)
                }).ToArray();
                var temporary = StorageInventoryPath + ".tmp";
                File.WriteAllText(temporary, JsonSerializer.Serialize(new { schema = StorageInventorySchema, scenes = rows }));
                if (File.Exists(StorageInventoryPath)) File.Replace(temporary, StorageInventoryPath, null);
                else File.Move(temporary, StorageInventoryPath);
            }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException)
            { try { File.Delete(StorageInventoryPath + ".tmp"); } catch (IOException) { } }
        }
    }
    // Killed or crashed conversions leave staging directories behind, and every
    // storage report walks them. Live ones hold a sibling lock; those from
    // builds that predate the lock are removed only once they are idle.
    private static readonly TimeSpan AbandonedStagingIdle = TimeSpan.FromHours(1);
    public object RemoveAbandonedStaging()
    {
        long removedBytes = 0; int removed = 0;
        try
        {
            if (!Directory.Exists(root)) return new { removed, removedBytes };
            foreach (var directory in Directory.GetDirectories(root, "staging-*"))
            {
                if (!Regex.IsMatch(Path.GetFileName(directory), "^staging-[a-f0-9]{32}$") || !CacheStorage.IsOwned(root, directory)) continue;
                var lockPath = directory + ".lock";
                if (!File.Exists(lockPath) && DateTime.UtcNow - Directory.GetLastWriteTimeUtc(directory) < AbandonedStagingIdle) continue;
                try
                {
                    using var held = new FileStream(lockPath, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None, 1, FileOptions.DeleteOnClose);
                    var bytes = CacheStorage.Bytes(root, directory);
                    RemoveCacheDirectory(directory);
                    removedBytes += bytes; removed++;
                }
                catch (Exception error) when (error is IOException or UnauthorizedAccessException) { try { diagnostics?.Invoke("local-scenes-staging-cleanup-skipped", new { directory = Path.GetFileName(directory), error = error.Message }); } catch { } }
            }
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException) { }
        return new { removed, removedBytes };
    }
    // Each converter build has its own cache key, so rebuilds leave complete scenes
    // behind that nothing opens again. For each pair of installed source files keep
    // this converter's scenes or, without a complete one, the newest earlier complete
    // scene that ActivateEarlierScene opens. Scenes served this session stay.
    public object RemoveSupersededScenes()
    {
        long removedBytes = 0; int removed = 0;
        try
        {
            if (!Directory.Exists(root)) return new { removed, removedBytes };
            if (assetIdentity == null) prepareExtractor();
            var currentFull = ConverterHash(false); var currentFirstFrame = ConverterHash(true);
            var scenes = new List<(string Directory, string Sources, bool Full, bool Current, DateTime Completed)>();
            foreach (var directory in Directory.GetDirectories(root))
            {
                if (!Regex.IsMatch(Path.GetFileName(directory), "^[a-f0-9]{64}$") || !CacheStorage.IsOwned(root, directory)) continue;
                try
                {
                    using var marker = JsonDocument.Parse(File.ReadAllText(Path.Combine(directory, "complete.json")));
                    if (!marker.RootElement.TryGetProperty("converterHash", out var converter)) continue;
                    // This converter's two identities say whether the scene is full; only other converters' scenes are opened
                    // to see. Parsing every scene.json here took 3 s and 1.2 GB of allocations while a film was loading.
                    bool full = converter.GetString() == currentFull;
                    if (!full && converter.GetString() != currentFirstFrame)
                    {
                        using var scene = JsonDocument.Parse(File.ReadAllText(Path.Combine(directory, "scene.json")));
                        full = scene.RootElement.TryGetProperty("nativeLightingQuery", out var query) && query.ValueKind == JsonValueKind.Object;
                    }
                    var sources = marker.RootElement.GetProperty("mapHash").GetString() + "/" + marker.RootElement.GetProperty("sharedHash").GetString();
                    scenes.Add((directory, sources, full, converter.GetString() == (full ? currentFull : currentFirstFrame), CompletedUtc(directory)));
                }
                catch (Exception error) when (error is IOException or UnauthorizedAccessException or JsonException or InvalidOperationException or KeyNotFoundException) { }
            }
            var served = new HashSet<string>(available.Values, StringComparer.OrdinalIgnoreCase);
            foreach (var group in scenes.GroupBy(scene => scene.Sources))
            {
                var keep = group.Any(scene => scene.Full && scene.Current) ? null : group.Where(scene => scene.Full).OrderByDescending(scene => scene.Completed).FirstOrDefault().Directory;
                foreach (var scene in group)
                {
                    if (scene.Current || scene.Directory == keep || served.Contains(scene.Directory)) continue;
                    var bytes = SceneCacheBytes(scene.Directory);
                    if (!CacheStorage.TryRemove(root, scene.Directory)) continue;
                    validatedScenes.TryRemove(scene.Directory, out _);
                    removedBytes += bytes; removed++;
                }
            }
            if (removed > 0) SaveValidatedScenes();
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException) { }
        return new { removed, removedBytes };
    }
    public object StorageReport(IEnumerable<(string Name, string MapFile)> maps)
    {
        var installed = maps.Where(map => File.Exists(map.MapFile)).ToArray();
        LoadStorageInventory();
        var inventoryChanged = false;
        var entries = new List<InventoryScene>();
        long retainedBytes = 0, temporaryBytes = 0, sharedTextureBytes = 0;
        int retainedEntries = 0;
        if (Directory.Exists(root)) foreach (var directory in Directory.GetDirectories(root))
        {
            var key = Path.GetFileName(directory);
            if (key.StartsWith("staging-", StringComparison.Ordinal) && CacheStorage.IsOwned(root, directory))
            { try { temporaryBytes += CacheStorage.Bytes(root, directory); } catch (Exception error) when (error is IOException or UnauthorizedAccessException) { } continue; }
            if (key == "SharedTextures" && CacheStorage.IsOwned(root, directory))
            { try { sharedTextureBytes += CacheStorage.Bytes(root, directory); } catch (Exception error) when (error is IOException or UnauthorizedAccessException) { } continue; }
            if (!Regex.IsMatch(key, "^[a-f0-9]{64}$") || !CacheStorage.IsOwned(root, directory)) continue;
            retainedEntries++;
            // Completed scenes are immutable; reuse the summary while both manifests are unchanged.
            var stamp = SceneStamp(directory);
            if (stamp != null && inventoryScenes.TryGetValue(key, out var cached) && cached.Stamp == stamp)
            {
                retainedBytes += cached.Scene.StoredBytes;
                if (cached.Scene.Map.Length > 0) entries.Add(cached.Scene);
                continue;
            }
            var stored = SceneCacheBytes(directory);
            retainedBytes += stored;
            try
            {
                using var marker = JsonDocument.Parse(File.ReadAllText(Path.Combine(directory, "complete.json")));
                using var scene = JsonDocument.Parse(File.ReadAllText(Path.Combine(directory, "scene.json")));
                var source = Path.GetFileNameWithoutExtension(scene.RootElement.GetProperty("sourceFile").GetString() ?? "");
                if (source.StartsWith("REMOVED_", StringComparison.OrdinalIgnoreCase)) source = source.Substring(8);
                if (!Regex.IsMatch(source, "^[a-zA-Z0-9_]+$"))
                {
                    if (stamp != null) { inventoryScenes[key] = (stamp, new InventoryScene(key, "", "", "", false, false, stored, 0, DateTime.MinValue)); inventoryChanged = true; }
                    continue;
                }
                var savedMapHash = marker.RootElement.GetProperty("mapHash").GetString() ?? "";
                var files = marker.RootElement.GetProperty("files").EnumerateArray().ToArray();
                var seen = new HashSet<string>(StringComparer.Ordinal);
                long prepared = 0;
                foreach (var file in files)
                    if (seen.Add(file.GetProperty("hash").GetString() ?? "")) prepared += (long)file.GetProperty("bytes").GetDouble();
                var full = scene.RootElement.TryGetProperty("nativeLightingQuery", out var query) && query.ValueKind == JsonValueKind.Object;
                var savedSharedHash = marker.RootElement.TryGetProperty("sharedHash", out var savedShared) ? savedShared.GetString() ?? "" : "";
                var compatible = SceneResourcesComplete(scene.RootElement, savedMapHash, files.Select(file => file.GetProperty("name").GetString()!), full);
                var entry = new InventoryScene(key, source, savedMapHash, savedSharedHash, full, compatible, stored, prepared, File.GetLastWriteTimeUtc(Path.Combine(directory, "complete.json")));
                entries.Add(entry);
                if (stamp != null) { inventoryScenes[key] = (stamp, entry); inventoryChanged = true; }
            }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException or JsonException or InvalidOperationException or KeyNotFoundException) { }
        }
        if (inventoryChanged || inventoryScenes.Keys.Any(key => !Directory.Exists(Path.Combine(root, key)))) SaveStorageInventory();
        string? sharedHash = null;
        var rows = new List<object>();
        long measuredBytes = 0, currentFullBytes = 0;
        int measuredMaps = 0, currentFullMaps = 0;
        string preparing;
        string preparationState, preparationMessage;
        lock (gate) { preparing = prewarmMap; preparationState = prewarmState; preparationMessage = prewarmMessage; }
        foreach (var map in installed)
        {
            var versions = entries.Where(entry => string.Equals(entry.Map, map.Name, StringComparison.OrdinalIgnoreCase)).OrderByDescending(entry => entry.Saved).ToArray();
            var measured = versions.FirstOrDefault(entry => entry.Full);
            if (measured != null) { measuredMaps++; measuredBytes += measured.PreparedBytes; }
            InventoryScene? currentFull = null, currentPreview = null;
            string state = versions.Length == 0 ? "unprepared" : "saved-unknown";
            if (versions.Length > 0)
            {
                try
                {
                    var mapHash = InventoryDigest(map.MapFile);
                    var shared = Path.Combine(Path.GetDirectoryName(map.MapFile)!, "shared.map");
                    sharedHash ??= File.Exists(shared) ? InventoryDigest(shared) : "none";
                    currentFull = versions.FirstOrDefault(entry => entry.Full && entry.Compatible && entry.MapHash == mapHash && entry.SharedHash == sharedHash);
                    if (currentFull == null)
                        currentPreview = versions.FirstOrDefault(entry => !entry.Full && entry.Compatible && entry.MapHash == mapHash && entry.SharedHash == sharedHash);
                    if (currentFull != null) { state = "full"; currentFullMaps++; currentFullBytes += currentFull.StoredBytes; }
                    else if (currentPreview != null) state = "preview";
                    else if (versions.Any(entry => entry.MapHash == mapHash && entry.SharedHash == sharedHash)) state = "saved-prep-changed";
                    else if (versions.Any(entry => entry.MapHash == mapHash && entry.SharedHash.Length == 0)) state = "saved-unknown";
                    else if (versions.Any(entry => entry.MapHash == mapHash)) state = "shared-source-changed";
                    else state = "map-source-changed";
                }
                catch (Exception error) when (error is IOException or UnauthorizedAccessException or InvalidOperationException) { state = "saved-unknown"; }
            }
            if (string.Equals(preparing, map.Name, StringComparison.OrdinalIgnoreCase)) state = "preparing";
            rows.Add(new { name = map.Name, state, storedBytes = versions.Sum(entry => entry.StoredBytes), versions = versions.Length,
                measuredFullBytes = measured?.PreparedBytes, estimatedFullBytes = currentFull?.StoredBytes ?? measured?.PreparedBytes,
                currentBytes = currentFull?.StoredBytes ?? currentPreview?.StoredBytes ?? 0 });
        }
        var localSample = measuredMaps >= 3;
        var exact = installed.Length > 0 && currentFullMaps == installed.Length;
        var projectedBytes = installed.Length == 0 ? 0 : exact ? currentFullBytes : localSample ? (long)Math.Round((double)measuredBytes / measuredMaps * installed.Length) : 0;
        long? diskFree = null;
        try { diskFree = new DriveInfo(Path.GetPathRoot(Path.GetFullPath(root))!).AvailableFreeSpace; }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or ArgumentException) { }
        return new { maps = rows, installedCount = installed.Length, measuredMaps, currentFullMaps, preparingMap = preparing,
            prewarmState = preparationState, prewarmMessage = preparationMessage, retainedEntries, retainedBytes,
            temporaryBytes, sharedTextureBytes, generatedBytes = retainedBytes + temporaryBytes + sharedTextureBytes,
            cacheBudgetBytes = CacheBudget, diskFreeBytes = diskFree, projectedBytes, projectionExact = exact,
            projectionSource = exact ? "current" : localSample ? "local" : "unavailable", sampleCount = measuredMaps };
    }
    public async Task<object> ClearPrepared()
    {
        CancelPrewarm(); Cancel();
        await serial.WaitAsync();
        try
        {
            lock (gate) { sceneLease?.Dispose(); sceneLease = null; available.Clear(); }
            long removedBytes = 0, remainingBytes = 0;
            int removed = 0, skipped = 0;
            if (Directory.Exists(root)) foreach (var directory in Directory.GetDirectories(root))
            {
                if (!Regex.IsMatch(Path.GetFileName(directory), "^[a-f0-9]{64}$") || !CacheStorage.IsOwned(root, directory)) continue;
                var bytes = SceneCacheBytes(directory);
                if (CacheStorage.TryRemove(root, directory)) { validatedScenes.TryRemove(directory, out _); removed++; removedBytes += bytes; }
                else { skipped++; remainingBytes += bytes; }
            }
            return new { removed, skipped, removedBytes, remainingBytes };
        }
        finally { serial.Release(); }
    }
    private sealed class CacheBudgetReachedException : IOException { }
    // Background preparation keeps every scene it finishes, so the limit is
    // checked against the map's expected size before converting. An earlier
    // scene of the same installed files is the closest estimate. Full scenes
    // measured 1.5-1.7 GB in 2026-10, so a map without one is assumed to need 2 GiB.
    private const long UnmeasuredSceneBytes = 2L * 1024 * 1024 * 1024;
    private long ExpectedSceneBytes(string key, string mapHash, string sharedHash, string converterHash, CancellationToken token)
    {
        var earlier = FindReusableCache(key, mapHash, sharedHash, converterHash, false, token, earlierConverter: true);
        return earlier == null ? UnmeasuredSceneBytes : SceneCacheBytes(earlier);
    }
    // Priority is only a scheduling hint, and the converter may already have exited.
    private static void SetPriority(Process? process, ProcessPriorityClass priority)
    {
        try { if (process != null && !process.HasExited) process.PriorityClass = priority; }
        catch (Exception error) when (error is InvalidOperationException or System.ComponentModel.Win32Exception) { }
    }
    private async Task<bool> Prepare(string name, string mapFile, CancellationToken token, bool foreground = true, Action<string>? progress = null, bool onlyExisting = false, bool firstFrame = false, bool quiet = false, string? knownMapHash = null, string? knownSharedHash = null, int? section = null)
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
        if (assetIdentity == null) prepareExtractor();
        token.ThrowIfCancellationRequested();
        Trace("extractor-assets-ready", new { identityOnly = assetIdentity != null });
        // Hold source caches read-only throughout conversion so updates cannot mix revisions.
        using var mapLock = new FileStream(mapFile, FileMode.Open, FileAccess.Read, FileShare.Read);
        var shared = Path.Combine(Path.GetDirectoryName(mapFile)!, "shared.map");
        using var sharedLock = File.Exists(shared) ? new FileStream(shared, FileMode.Open, FileAccess.Read, FileShare.Read) : null;
        Trace("source-locks-ready");
        var mapHash = knownMapHash ?? SourceDigest(mapFile); Trace("map-hash-ready", new { reused = knownMapHash != null });
        var sharedHash = knownSharedHash ?? (File.Exists(shared) ? SourceDigest(shared) : "none"); Trace("shared-hash-ready", new { present = sharedLock != null, reused = knownSharedHash != null });
        RememberDigest(mapFile, mapHash);
        if (sharedLock != null) RememberDigest(shared, sharedHash);
        if (section != null && firstFrame) throw new InvalidOperationException("Sections have no first-frame scene.");
        sharedHash = SourcesIdentity(sharedHash, section);
        var converterHash = ConverterHash(firstFrame);
        Trace("converter-hash-ready");
        var key = CacheKey(mapHash, sharedHash, converterHash, firstFrame);
        var materialCatalog = Path.Combine(assets, "extractor", "object-material-catalog.json");
        var destination = Path.Combine(root, key); Directory.CreateDirectory(root);
        Trace("cache-validation-start");
        var cacheValid = ValidCache(destination, mapHash, sharedHash, firstFrame);
        if (!cacheValid)
        {
            var reusable = FindReusableCache(key, mapHash, sharedHash, converterHash, firstFrame, token);
            if (reusable != null) { destination = reusable; key = Path.GetFileName(reusable); cacheValid = true; }
        }
        Trace("cache-validation-ready", new { hit = cacheValid, previousPreparation = cacheValid && key != CacheKey(mapHash, sharedHash, converterHash, firstFrame) });
        if (cacheValid)
        {
            if (foreground && quiet) FinishUpgrade(name, token, destination);
            else if (foreground)
            {
                Trace("cache-activation-start");
                Activate(key, destination, name, token, mapHash);
                Trace("cache-activation-ready");
                Update(name, token, "ready", "MCC visuals ready - cached locally", "/local-scene/" + key + "/scene.json");
            }
            Trace("prepare-ready", new { cached = true });
            return true;
        }
        if (onlyExisting) return false;
        token.ThrowIfCancellationRequested();
        if (!foreground && Directory.GetDirectories(root)
            .Where(d => Regex.IsMatch(Path.GetFileName(d), "^[a-f0-9]{64}$"))
            .Sum(SceneCacheBytes) + ExpectedSceneBytes(key, mapHash, sharedHash, converterHash, token) > CacheBudget) throw new CacheBudgetReachedException();
        var staging = Path.Combine(root, "staging-" + Guid.NewGuid().ToString("N"));
        // The sibling lock marks this staging directory live for RemoveAbandonedStaging.
        // The OS deletes it on close, including when the viewer is killed.
        using var stagingLock = new FileStream(staging + ".lock", FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None, 1, FileOptions.DeleteOnClose);
        Directory.CreateDirectory(staging);
        try
        {
            Dictionary<string, (long Bytes, string Hash)>? packagedFiles = null;
            if (firstFrame && prepareConstructPreview != null)
            {
                Trace("packaged-preview-start");
                try { packagedFiles = ExtractPackagedPreview(prepareConstructPreview(), staging, mapHash, sharedHash, converterHash); }
                catch (Exception error) when (!token.IsCancellationRequested)
                {
                    try { diagnostics?.Invoke("local-scenes-packaged-preview-failed", new { map = name, error = error.Message }); } catch { }
                    foreach (var file in Directory.GetFiles(staging)) File.Delete(file);
                }
                Trace("packaged-preview-ready", new { hit = packagedFiles != null });
            }
            if (packagedFiles == null)
            {
                prepareExtractor(); token.ThrowIfCancellationRequested();
                Trace("runtime-ensure-start");
                var host = await sharedRuntime.Ensure(text => { if (foreground && !quiet) Update(name, token, "preparing", text); else if (!foreground) progress?.Invoke(text); }, token);
                Trace("runtime-ensure-ready");
                // A converter rebuild usually changes only some of its stages. The
                // extractor links unchanged ones from the newest earlier complete
                // scene of these same installed files (SceneReuse.cs); the lease keeps
                // that scene in place while it is read.
                string? reuseFrom = null; FileStream? reuseLease = null;
                if (!firstFrame && reuseStages)
                    try { reuseFrom = FindReusableCache(key, mapHash, sharedHash, converterHash, false, token, earlierConverter: true); if (reuseFrom != null) reuseLease = CacheStorage.Lease(reuseFrom); }
                    catch (Exception error) when (error is IOException or UnauthorizedAccessException) { reuseFrom = null; }
                Trace("stage-reuse-source-ready", new { reuse = reuseFrom != null });
                try
                {
                    try
                    {
                        await RunConverter(host, reuseFrom);
                        if (reuseFrom != null && !SceneResourcesComplete(staging, mapHash, Directory.GetFiles(staging).Select(file => Path.GetFileName(file)), true))
                            throw new IOException("Scene with reused stages references missing resources.");
                    }
                    // Reuse only saves time. If anything about it fails, convert everything.
                    catch (Exception error) when (reuseFrom != null && !token.IsCancellationRequested && error is IOException or JsonException or KeyNotFoundException or InvalidOperationException)
                    {
                        try { diagnostics?.Invoke("local-scenes-stage-reuse-failed", new { map = name, error = error.Message }); } catch { }
                        foreach (var file in Directory.GetFiles(staging)) File.Delete(file);
                        await RunConverter(host, null);
                    }
                }
                finally { reuseLease?.Dispose(); }
            }
            async Task RunConverter(string host, string? reuseFrom)
            {
                Trace("conversion-start", new { reuse = reuseFrom != null });
                var start = new ProcessStartInfo(host) { Arguments = Quote(Path.Combine(assets, "extractor", firstFrame ? "MCCSceneExtractor.Fast.dll" : "MCCSceneExtractor.dll")) + " " + Quote(mapFile) + " " + Quote(staging), WorkingDirectory = Path.Combine(assets, "extractor"), UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true };
                start.EnvironmentVariables["MCC_PROTOTYPE_SURFACE_DDS"] = !firstFrame && prototypeDds ? "1" : "0";
                start.EnvironmentVariables["MCC_FIRST_FRAME_TEXTURE_CAP"] = firstFrame ? "512" : "2048";
                if (firstFrame) start.Arguments += " --first-frame";
                else if (File.Exists(materialCatalog)) start.Arguments += " --object-material-catalog " + Quote(materialCatalog);
                if (section != null) start.Arguments += " --section " + section.Value.ToString(System.Globalization.CultureInfo.InvariantCulture);
                if (reuseFrom != null) start.Arguments += " --reuse-from " + Quote(reuseFrom);
                start.EnvironmentVariables["DOTNET_ROLL_FORWARD"] = "LatestPatch";
                using var process = new Process { StartInfo = start };
                if (!process.Start()) throw new IOException("Unable to start local converter.");
                if (!foreground) lock (gate)
                {
                    // Yield the CPU to MCC and playback unless a viewer already waits on this map.
                    backgroundConverter = process;
                    if (!string.Equals(current, name, StringComparison.OrdinalIgnoreCase) || state != "preparing") SetPriority(process, ProcessPriorityClass.BelowNormal);
                }
                // Nobody waits for an upgrade behind a visible scene: leave the processor to the film that is loading.
                else if (quiet) SetPriority(process, ProcessPriorityClass.BelowNormal);
                try
                {
                    using var stop = token.Register(() => { try { if (!process.HasExited) process.Kill(); } catch (InvalidOperationException) { } });
                    var errors = process.StandardError.ReadToEndAsync();
                    var steps = new PreparationSteps(); if (foreground && !quiet) Update(name, token, "preparing", steps.Text); else progress?.Invoke(steps.Text);
                    string? line; while ((line = await process.StandardOutput.ReadLineAsync()) != null)
                    {
                        if (steps.Advance(line)) { if (foreground && !quiet) Update(name, token, "preparing", steps.Text); else progress?.Invoke(steps.Text); }
                        if (diagnostics != null && !Regex.IsMatch(line, @"^Preparing (texture \d+ /|authored object material \d+ /|source PNG fallback \d+)"))
                            try { diagnostics("local-scenes-converter-output", new { map = name, elapsedSeconds = clock!.Elapsed.TotalSeconds, line }); }
                            catch (Exception diagnosticError) { Debug.WriteLine("Unable to record converter timing: " + diagnosticError.Message); }
                    }
                    process.WaitForExit(); token.ThrowIfCancellationRequested();
                    var error = await errors;
                    Trace("conversion-process-exit", new { exitCode = process.ExitCode });
                    if (process.ExitCode != 0) throw new IOException("Local converter failed. " + error.Split('\n').FirstOrDefault());
                }
                finally { if (!foreground) lock (gate) if (backgroundConverter == process) backgroundConverter = null; }
            }
            var sceneFile = Path.Combine(staging, "scene.json");
            using (var scene = JsonDocument.Parse(File.ReadAllText(sceneFile)))
            {
                if (scene.RootElement.GetProperty("schema").GetString() != "mcc-local-scene/v1" || scene.RootElement.GetProperty("sourceMapHash").GetString() != mapHash || scene.RootElement.GetProperty("triangleCount").GetInt32() < 1) throw new IOException("Converted scene failed validation.");
            }
            if (foreground && !quiet) Update(name, token, "preparing", "Checking the finished map...");
            Trace("conversion-file-hash-start");
            // Thousands of freshly written files: one-at-a-time hashing waits on
            // each open and read in turn. Order is kept for complete.json.
            var files = Directory.GetFiles(staging).AsParallel().AsOrdered().WithDegreeOfParallelism(quiet ? 1 : Math.Max(1, Math.Min(8, Environment.ProcessorCount)))
                .Select(f => new { name = Path.GetFileName(f), bytes = new FileInfo(f).Length, hash = Digest(f) }).ToArray();
            Trace("conversion-file-hash-ready", new { files = files.Length, bytes = files.Sum(f => f.bytes) });
            if (packagedFiles != null && (files.Length != packagedFiles.Count || files.Any(f => !packagedFiles.TryGetValue(f.name, out var expected) || f.bytes != expected.Bytes || f.hash != expected.Hash))) throw new IOException("Packaged Construct lighting did not match its source manifest.");
            if (files.Sum(f => f.bytes) > MaximumPreparedSceneBytes) throw new IOException("Unpacked scene exceeds the local cache limit.");
            Trace("conversion-resource-closure-start");
            if (files.Any(f => !SafeAsset(f.name)) || !SceneResourcesComplete(staging, mapHash, files.Select(f => f.name), !firstFrame)) throw new IOException("Prepared scene references missing or unsupported local resources.");
            Trace("conversion-validation-ready", new { files = files.Length });
            // The extractor emits the same immutable DDS under multiple authored
            // roles. Link byte-identical files inside this scene so retaining all
            // maps does not multiply their disk cost. If the volume does not
            // support hard links, the original files remain valid.
            if (foreground && !quiet) Update(name, token, "preparing", "Saving the map...");
            Trace("deduplication-start");
            long linkedBytes = 0;
            foreach (var group in files.GroupBy(f => f.hash))
            {
                var source = Path.Combine(staging, group.First().name);
                foreach (var entry in group.Skip(1))
                {
                    var file = Path.Combine(staging, entry.name);
                    var temporary = file + ".link-" + Guid.NewGuid().ToString("N");
                    if (!CreateHardLink(CacheStorage.IOPath(temporary), CacheStorage.IOPath(source), IntPtr.Zero)) continue;
                    try
                    {
                        File.Delete(CacheStorage.IOPath(file));
                        File.Move(CacheStorage.IOPath(temporary), CacheStorage.IOPath(file));
                        linkedBytes += entry.bytes;
                    }
                    finally { if (File.Exists(CacheStorage.IOPath(temporary))) File.Delete(CacheStorage.IOPath(temporary)); }
                }
            }
            var physicalBytes = CacheStorage.UniqueBytes(staging);
            if (physicalBytes > MaximumPreparedSceneBytes) throw new IOException("Prepared scene exceeds the local cache limit.");
            Trace("deduplication-ready", new { linkedBytes, physicalBytes });
            File.WriteAllText(Path.Combine(staging, "complete.json"), JsonSerializer.Serialize(new { mapHash, sharedHash, converterHash, physicalBytes, files }));
            token.ThrowIfCancellationRequested();
            Trace("cache-activation-start");
            if (Directory.Exists(destination) && !CacheStorage.TryRemove(root, destination)) throw new IOException("Prepared scene is in use by another viewer.");
            validatedScenes.TryRemove(destination, out _);
            Directory.Move(staging, destination);
            RememberValidatedScene(destination, mapHash, sharedHash, firstFrame, files.Select(f => (f.name, f.bytes)));
            if (foreground && quiet) FinishUpgrade(name, token, destination);
            else if (foreground) Activate(key, destination, name, token, mapHash);
            Trace("cache-activation-ready");
            if (foreground && !quiet) Update(name, token, "ready", firstFrame ? "Baked lighting and base textures ready; preparing complete details..." : "MCC visuals ready - prepared from your game files", "/local-scene/" + key + "/scene.json");
            Trace("prepare-ready", new { cached = false });
            return false;
        }
        finally { if (Directory.Exists(staging)) RemoveCacheDirectory(staging); }
    }
    private static Dictionary<string, (long Bytes, string Hash)>? ExtractPackagedPreview(string archivePath, string staging, string mapHash, string sharedHash, string converterHash)
    {
        using var archive = ZipFile.OpenRead(archivePath);
        var marker = archive.GetEntry("complete.json") ?? throw new InvalidDataException("Packaged lighting manifest missing.");
        if (marker.Length > 1024 * 1024) throw new InvalidDataException("Packaged lighting manifest is too large.");
        using var markerStream = marker.Open();
        using var markerReader = new StreamReader(markerStream);
        using var manifest = JsonDocument.Parse(markerReader.ReadToEnd());
        var root = manifest.RootElement;
        if (root.GetProperty("mapHash").GetString() != mapHash || root.GetProperty("sharedHash").GetString() != sharedHash || root.GetProperty("converterHash").GetString() != converterHash) return null;
        var entries = new Dictionary<string, (long Bytes, string Hash)>(StringComparer.Ordinal);
        long total = 0;
        foreach (var item in root.GetProperty("files").EnumerateArray())
        {
            var name = item.GetProperty("name").GetString()!;
            var bytes = (long)item.GetProperty("bytes").GetDouble();
            var hash = item.GetProperty("hash").GetString()!;
            if (!SafeAsset(name) || bytes < 0 || bytes > 128L * 1024 * 1024 || !Regex.IsMatch(hash, "^[a-f0-9]{64}$")) throw new InvalidDataException("Invalid packaged lighting resource.");
            total += bytes;
            if (total > 256L * 1024 * 1024) throw new InvalidDataException("Packaged lighting is too large.");
            entries.Add(name, (bytes, hash));
        }
        if (entries.Count < 4 || archive.Entries.Count != entries.Count + 1) throw new InvalidDataException("Packaged lighting resource list is incomplete.");
        foreach (var entry in archive.Entries)
            if (entry.FullName != "complete.json" && (!entries.TryGetValue(entry.FullName, out var expected) || entry.Length != expected.Bytes))
                throw new InvalidDataException("Packaged lighting resource identity mismatch.");
        foreach (var pair in entries)
        {
            var entry = archive.GetEntry(pair.Key) ?? throw new InvalidDataException("Packaged lighting resource missing.");
            using var source = entry.Open();
            using var destination = File.Create(Path.Combine(staging, pair.Key));
            source.CopyTo(destination);
        }
        return entries;
    }
    private bool ActivateEarlierScene(string name, CancellationToken token, string mapHash, string sharedHash)
    {
        if (assetIdentity == null) prepareExtractor();
        var converterHash = ConverterHash(false);
        var directory = FindReusableCache(CacheKey(mapHash, sharedHash, converterHash, false), mapHash, sharedHash, converterHash, false, token, earlierConverter: true);
        if (directory == null) return false;
        var key = Path.GetFileName(directory);
        // RemoveSupersededScenes may hold this scene's lease while deleting it.
        try { Activate(key, directory, name, token, mapHash); }
        catch (IOException) { return false; }
        lock (gate)
        {
            if (disposed || token.IsCancellationRequested || current != name) return false;
            // Set together with ready so the page keeps polling for the replacement.
            upgrading = true; state = "ready"; message = "MCC visuals from an earlier version are shown; updating them for this version...";
            sceneUrl = "/local-scene/" + key + "/scene.json";
        }
        try { diagnostics?.Invoke("local-scenes-earlier-scene", new { map = name, key }); } catch { }
        return true;
    }
    // Newest first by completion time, which is also the scene ActivateEarlierScene
    // opens and RemoveSupersededScenes keeps. Opening a scene touches its directory.
    private static DateTime CompletedUtc(string directory) => File.GetLastWriteTimeUtc(Path.Combine(directory, "complete.json"));
    private string? FindReusableCache(string currentKey, string mapHash, string sharedHash, string converterHash, bool firstFrame, CancellationToken token, bool earlierConverter = false)
    {
        foreach (var directory in Directory.GetDirectories(root).OrderByDescending(CompletedUtc))
        {
            token.ThrowIfCancellationRequested();
            var candidateKey = Path.GetFileName(directory);
            if (candidateKey == currentKey || !Regex.IsMatch(candidateKey, "^[a-f0-9]{64}$") || !CacheStorage.IsOwned(root, directory)) continue;
            try
            {
                using var marker = JsonDocument.Parse(File.ReadAllText(Path.Combine(directory, "complete.json")));
                if (marker.RootElement.GetProperty("mapHash").GetString() != mapHash ||
                    marker.RootElement.GetProperty("sharedHash").GetString() != sharedHash ||
                    !marker.RootElement.TryGetProperty("converterHash", out var savedConverter) ||
                    (savedConverter.GetString() == converterHash) == earlierConverter) continue;
                using var scene = JsonDocument.Parse(File.ReadAllText(Path.Combine(directory, "scene.json")));
                var full = scene.RootElement.TryGetProperty("nativeLightingQuery", out var query) && query.ValueKind == JsonValueKind.Object;
                if (full == firstFrame) continue;
                if (ValidCache(directory, mapHash, sharedHash, firstFrame)) return directory;
            }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException or JsonException or InvalidOperationException or KeyNotFoundException or ArgumentException) { }
        }
        return null;
    }
    private bool ValidCache(string directory, string mapHash, string sharedHash, bool firstFrame)
    {
        try
        {
            if (!Regex.IsMatch(Path.GetFileName(directory), "^[a-f0-9]{64}$") || !CacheStorage.IsOwned(root, directory)) return false;
            var marker = Path.Combine(directory, "complete.json"); if (!File.Exists(marker)) return false;
            if (validatedScenes.TryGetValue(directory, out var saved) && saved.MapHash == mapHash && saved.SharedHash == sharedHash && saved.FirstFrame == firstFrame)
            {
                var markerInfo = new FileInfo(marker);
                if ((markerInfo.Attributes & FileAttributes.ReparsePoint) == 0 &&
                    markerInfo.Length == saved.MarkerBytes && markerInfo.LastWriteTimeUtc.Ticks == saved.MarkerTicks &&
                    saved.Files.All(entry => {
                        var info = new FileInfo(Path.Combine(directory, entry.Name));
                        return info.Exists && (info.Attributes & FileAttributes.ReparsePoint) == 0 &&
                            info.Length == entry.Bytes && info.LastWriteTimeUtc.Ticks == entry.ModifiedTicks;
                    })) return true;
            }
            validatedScenes.TryRemove(directory, out _);
            using var doc = JsonDocument.Parse(File.ReadAllText(marker));
            if (doc.RootElement.GetProperty("mapHash").GetString() != mapHash || doc.RootElement.GetProperty("sharedHash").GetString() != sharedHash) return false;
            var entries = doc.RootElement.GetProperty("files").EnumerateArray().ToArray();
            if (!new[] { "scene.json", "vertices.bin", "indices.bin", "lighting.bin" }.All(required => entries.Any(e => e.GetProperty("name").GetString() == required))) return false;
            var names = new HashSet<string>(StringComparer.Ordinal);
            var checkedFiles = new List<(string Name, long Bytes)>();
            foreach (var entry in entries)
            {
                var name = entry.GetProperty("name").GetString()!;
                if (!names.Add(name)) return false;
                if (!SafeAsset(name)) return false; var file = Path.Combine(directory, name);
                var before = new FileInfo(file);
                if (!before.Exists || (before.Attributes & FileAttributes.ReparsePoint) != 0 ||
                    before.Length != entry.GetProperty("bytes").GetDouble() || Digest(file) != entry.GetProperty("hash").GetString()) return false;
                var after = new FileInfo(file);
                if (after.Length != before.Length || after.LastWriteTimeUtc != before.LastWriteTimeUtc) return false;
                checkedFiles.Add((name, after.Length));
            }
            if (!SceneResourcesComplete(directory, mapHash, names, !firstFrame)) return false;
            using var scene = JsonDocument.Parse(File.ReadAllText(Path.Combine(directory, "scene.json")));
            var vertexCount = scene.RootElement.GetProperty("vertexCount").GetInt32();
            var triangleCount = scene.RootElement.GetProperty("triangleCount").GetInt32();
            var valid = new FileInfo(Path.Combine(directory, "vertices.bin")).Length == (long)vertexCount * 32 &&
                new FileInfo(Path.Combine(directory, "indices.bin")).Length == (long)triangleCount * 12 &&
                new FileInfo(Path.Combine(directory, "lighting.bin")).Length == (long)vertexCount * 72;
            if (valid) RememberValidatedScene(directory, mapHash, sharedHash, firstFrame, checkedFiles);
            return valid;
        }
        catch (Exception e) when (e is IOException or JsonException or UnauthorizedAccessException or InvalidOperationException or ArgumentException or FormatException or InvalidCastException or OverflowException or System.Collections.Generic.KeyNotFoundException) { return false; }
    }
    private void RememberValidatedScene(string directory, string mapHash, string sharedHash, bool firstFrame, IEnumerable<(string Name, long Bytes)> files)
    {
        var marker = new FileInfo(Path.Combine(directory, "complete.json"));
        var stamps = files.Select(entry => {
            var info = new FileInfo(Path.Combine(directory, entry.Name));
            return (entry.Name, entry.Bytes, info.LastWriteTimeUtc.Ticks);
        }).ToArray();
        validatedScenes[directory] = new ValidatedScene(mapHash, sharedHash, firstFrame, marker.Length, marker.LastWriteTimeUtc.Ticks, stamps);
        SaveValidatedScenes();
    }
    private void SaveValidatedScenes()
    {
        lock (validationGate)
        {
            try
            {
                Directory.CreateDirectory(root);
                var rows = validatedScenes.Where(pair => Regex.IsMatch(Path.GetFileName(pair.Key), "^[a-f0-9]{64}$"))
                    .OrderBy(pair => pair.Key, StringComparer.OrdinalIgnoreCase)
                    .Select(pair => new {
                        key = Path.GetFileName(pair.Key), mapHash = pair.Value.MapHash, sharedHash = pair.Value.SharedHash,
                        firstFrame = pair.Value.FirstFrame, markerBytes = pair.Value.MarkerBytes,
                        markerTicks = pair.Value.MarkerTicks.ToString(System.Globalization.CultureInfo.InvariantCulture),
                        files = pair.Value.Files.Select(file => new { name = file.Name, bytes = file.Bytes,
                            modifiedTicks = file.ModifiedTicks.ToString(System.Globalization.CultureInfo.InvariantCulture) }).ToArray()
                    }).ToArray();
                var temporary = validationPath + ".tmp";
                File.WriteAllText(temporary, JsonSerializer.Serialize(new { scenes = rows }));
                if (File.Exists(validationPath)) File.Replace(temporary, validationPath, null);
                else File.Move(temporary, validationPath);
            }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException)
            { try { File.Delete(validationPath + ".tmp"); } catch (IOException) { } }
        }
    }
    private static bool SceneResourcesComplete(string directory, string mapHash, IEnumerable<string> names, bool full)
    {
        using var scene = JsonDocument.Parse(File.ReadAllText(Path.Combine(directory, "scene.json")));
        return SceneResourcesComplete(scene.RootElement, mapHash, names, full);
    }
    private static bool SceneResourcesComplete(JsonElement root, string mapHash, IEnumerable<string> names, bool full)
    {
        var files = new HashSet<string>(names, StringComparer.Ordinal);
        if (root.GetProperty("schema").GetString() != "mcc-local-scene/v1" || root.GetProperty("sourceMapHash").GetString() != mapHash ||
            root.GetProperty("vertexStride").GetInt32() != 8 || root.GetProperty("vertexCount").GetInt32() < 1 || root.GetProperty("triangleCount").GetInt32() < 1 ||
            root.GetProperty("vertices").GetString() != "vertices.bin" || root.GetProperty("indices").GetString() != "indices.bin" ||
            !files.Contains("vertices.bin") || !files.Contains("indices.bin") || !files.Contains("lighting.bin") || !files.Contains("scene.json")) return false;
        var lighting = root.GetProperty("lighting");
        if (lighting.GetProperty("schema").GetString() != "mcc-baked-diffuse/v1" || lighting.GetProperty("vertexStride").GetInt32() != 18 ||
            lighting.GetProperty("vertices").GetString() != "lighting.bin" || lighting.GetProperty("ranges").EnumerateArray().Count() != 5) return false;
        if (!root.GetProperty("materials").EnumerateArray().Any() || !root.GetProperty("parts").EnumerateArray().Any()) return false;
        if (full && (!root.TryGetProperty("nativeLightingQuery", out var query) || query.ValueKind != JsonValueKind.Object ||
            query.GetProperty("schema").GetString() != "mcc-native-lighting-query/v1")) return false;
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
                if (!name.EndsWith(".bin", StringComparison.OrdinalIgnoreCase) && !name.EndsWith(".png", StringComparison.OrdinalIgnoreCase) && !name.EndsWith(".dds", StringComparison.OrdinalIgnoreCase) && !name.EndsWith(".json", StringComparison.OrdinalIgnoreCase) && !name.EndsWith(".wav", StringComparison.OrdinalIgnoreCase)) return true;
                return SafeAsset(name) && files.Contains(name);
            }
            return true;
        }
        return Visit(root);
    }
    private static bool SafeAsset(string name) => Regex.IsMatch(name, "^(query-[a-zA-Z0-9-]+\\.(json|bin|dds|png)|(scene|acoustics|devices|weapon-state|vehicle-animations|hud-shield|hud-equipment|viewfinders|mp-palette|impact-dispatch|effect-sounds)\\.json|wreckage-[0-9]+\\.json|effect-sound-[a-z]+-[0-9a-f]{8}\\.wav|hud-bitmap-[0-9]+\\.png|vertices\\.bin|indices\\.bin|tangents\\.bin|exposure-weight\\.bin|cook-(cc0236|c78d78|dd0236)\\.bin|reflection-cube-([0-9]+|default)\\.bin|texture-[0-9]+\\.png|mips-[0-9]+\\.bin|effect-[0-9]+-[0-9]+\\.png|lighting\\.bin|lighting-[0-9]+-(coeff|intensity)-[0-9]+\\.png|decorators\\.json|decorator-(vertices|instances|wind)\\.bin|collision-surfaces\\.bin)$");
    // The prepared scene directory for a map file hash (scene.json sourceMapHash); the directory key is a different hash.
    private readonly ConcurrentDictionary<string, string> sourceMapDirectories = new(StringComparer.OrdinalIgnoreCase);
    public string? DirectoryForSourceMap(string hash)
    {
        if (!Regex.IsMatch(hash, "^[a-f0-9]{64}$")) return null;
        if (sourceMapDirectories.TryGetValue(hash, out var known) && Directory.Exists(known)) return known;
        foreach (var directory in available.Values.ToArray())
        {
            var manifest = Path.Combine(directory, "scene.json"); if (!File.Exists(manifest)) continue;
            try { var head = new string(File.ReadAllText(manifest).Take(4096).ToArray()); var match = Regex.Match(head, "\"sourceMapHash\":\"([a-f0-9]{64})\""); if (match.Success && string.Equals(match.Groups[1].Value, hash, StringComparison.OrdinalIgnoreCase)) { sourceMapDirectories[hash] = directory; return directory; } }
            catch (IOException) { }
        }
        return null;
    }
    public string Resolve(string key, string name)
    {
        if (!Regex.IsMatch(key, "^[a-f0-9]{64}$") || !SafeAsset(name) || !available.TryGetValue(key, out var directory)) throw new FileNotFoundException("Local scene is not ready.");
        return Path.Combine(directory, name);
    }
    private long SceneCacheBytes(string directory)
    {
        try
        {
            var marker = Path.Combine(directory, "complete.json");
            using var document = JsonDocument.Parse(File.ReadAllText(CacheStorage.IOPath(marker)));
            if (document.RootElement.TryGetProperty("physicalBytes", out var value))
            {
                var bytes = (long)value.GetDouble();
                if (bytes >= 0 && bytes <= MaximumPreparedSceneBytes) return bytes;
            }
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or JsonException or InvalidOperationException or FormatException) { }
        return CacheStorage.Bytes(root, directory);
    }
    private void Activate(string key, string directory, string name, CancellationToken token, string mapHash)
    {
        lock (gate)
        {
            token.ThrowIfCancellationRequested();
            if (disposed || current != name) throw new OperationCanceledException(token);
            var next = CacheStorage.Lease(directory);
            sceneLease?.Dispose(); sceneLease = next; available[key] = directory;
            // The host renderer draws the same scene the page was given, also after an earlier one of this map.
            sourceMapDirectories[mapHash] = directory;
        }
    }
    public async Task<object> ClearUnused()
    {
        await serial.WaitAsync();
        try {
            long removed = 0;
            if (Directory.Exists(root)) foreach (var directory in Directory.GetDirectories(root).Where(d => Regex.IsMatch(Path.GetFileName(d), "^[a-f0-9]{64}$")))
            { var bytes = SceneCacheBytes(directory); if (CacheStorage.TryRemove(root, directory)) { available.TryRemove(Path.GetFileName(directory), out _); validatedScenes.TryRemove(directory, out _); removed += bytes; } }
            return new { removedBytes = removed, remainingBytes = CacheStorage.UniqueBytes(root), budgetBytes = CacheBudget };
        } finally { serial.Release(); }
    }
    private void RemoveCacheDirectory(string directory)
    {
        var full = Path.GetFullPath(directory);
        if (!full.StartsWith(Path.GetFullPath(root) + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase) || (File.GetAttributes(full) & FileAttributes.ReparsePoint) != 0) throw new IOException("Unsafe local cache path.");
        // Converter output is flat, apart from the converter's own stage work folder, which it removes when it ends
        // by itself and leaves behind when the host stops it. Refuse any other directory rather than following it.
        foreach (var child in Directory.GetDirectories(full))
        {
            if (Path.GetFileName(child) != ".stages") throw new IOException("Unexpected local cache subdirectory.");
            CacheStorage.RemoveTree(root, child);
        }
        foreach (var file in Directory.GetFiles(full)) File.Delete(file); Directory.Delete(full);
    }
    private static string Quote(string value) => "\"" + value.Replace("\"", "") + "\"";
    public void Dispose() { lock (gate) { disposed = true; cancellation?.Cancel(); prewarmCancellation?.Cancel(); sceneLease?.Dispose(); } }
}
// What a map preparation is doing, in a few plain steps for the viewer's badge and status lines. The converter's own output is a
// diagnostic log (counts, timings as JSON, unreadable source bitmaps), written by stages that run side by side: a step only moves
// forward, and a line that marks none changes nothing. The full lines stay in the diagnostics (local-scenes-converter-output).
internal sealed class PreparationSteps
{
    private static readonly (string Starts, string Text)[] Steps =
    {
        ("", "Reading the map..."),
        (@"^Preparing (\d+ scenario objects|weapon state|vehicle animations)", "Preparing objects and weapons..."),
        (@"^Preparing (texture|authored object material) \d+ /", "Preparing textures..."),
        (@"^Preparing original baked lighting atlas", "Preparing lighting..."),
        (@"^(Preparing original surface queries|Scenario decals:|Map collision:|Writing prepared scene)", "Finishing map details...")
    };
    private int step;
    public string Text => Steps[step].Text;
    // True when the line starts a later step.
    public bool Advance(string line)
    {
        for (int i = Steps.Length - 1; i > step; i--) if (Regex.IsMatch(line, Steps[i].Starts)) { step = i; return true; }
        return false;
    }
}
