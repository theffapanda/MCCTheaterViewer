using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text.Json;
using System.Threading;

namespace MCCTheaterViewer;

// Build-pinned inventory; verify only requested source assets. Objects survive
// bundle revisions, while each running build retains its own immutable view.
internal sealed class EmbeddedAssets : IDisposable
{
    private readonly Assembly assembly;
    private readonly string objects;
    private readonly string cacheRoot;
    private readonly FileStream bundleLease;
    private readonly long cacheBudget;
    private readonly Dictionary<string, (long Bytes, string Hash, string ArchivePath)> files = new(StringComparer.Ordinal);
    private readonly HashSet<string> ready = new(StringComparer.Ordinal);
    private readonly object gate = new();
    private readonly object maintenanceGate = new();
    private bool maintenanceQueued;
    private Stream? payload;
    private ZipArchive? archive;
    private bool disposed;
    private long addedBytesSinceTrim;
    private static readonly TimeSpan LegacyBundleIdle = TimeSpan.FromDays(7);
    public string Root { get; }
    public string Identity { get; }
    public EmbeddedAssets(string dataRoot, Assembly? source = null, long cacheBudget = 2L * 1024 * 1024 * 1024)
    {
        assembly = source ?? Assembly.GetExecutingAssembly();
        using var stream = assembly.GetManifestResourceStream("MCCTheaterViewer.asset-index.json") ?? throw new IOException("Embedded asset inventory missing.");
        using var reader = new StreamReader(stream);
        using var document = JsonDocument.Parse(reader.ReadToEnd());
        Identity = document.RootElement.GetProperty("archiveSha256").GetString()!;
        foreach (var entry in document.RootElement.GetProperty("files").EnumerateArray())
        {
            var name = entry.GetProperty("name").GetString()!;
            files.Add(name, ((long)entry.GetProperty("bytes").GetDouble(), entry.GetProperty("sha256").GetString()!, entry.TryGetProperty("archivePath", out var stored) ? stored.GetString()! : name));
        }
        Root = CacheStorage.CanonicalPath(Path.Combine(dataRoot, "AssetCache", "v2", "Bundles", Identity.Substring(0, 16)));
        objects = CacheStorage.CanonicalPath(Path.Combine(dataRoot, "AssetCache", "v2", "Objects"));
        cacheRoot = CacheStorage.CanonicalPath(Path.Combine(dataRoot, "AssetCache", "v2"));
        this.cacheBudget = Math.Max(0, cacheBudget);
        if (!CacheStorage.IsOwned(dataRoot, Root)) throw new IOException("Unsafe asset cache directory.");
        bundleLease = CacheStorage.Lease(Root);
        var index = Path.Combine(Root, "cache-index.json");
        if (!File.Exists(CacheStorage.IOPath(index))) File.WriteAllText(CacheStorage.IOPath(index), JsonSerializer.Serialize(new { hashes = files.Values.Select(f => f.Hash).Distinct().ToArray() }));
    }
    // Read the build-pinned source identity without extracting an asset. Replay
    // decoding depends on specific inputs, not every texture or UI in the ZIP.
    public string ContentIdentity(string name)
    {
        if (!files.TryGetValue(name, out var entry)) throw new FileNotFoundException("Asset not included: " + name);
        return entry.Hash;
    }
    public string ContentIdentityGroup(params string[] prefixes)
    {
        var entries = files.Where(entry => prefixes.Any(prefix => entry.Key.StartsWith(prefix, StringComparison.Ordinal)))
            .OrderBy(entry => entry.Key, StringComparer.Ordinal)
            .Select(entry => entry.Key + "|" + entry.Value.Hash);
        using var hash = SHA256.Create();
        return BitConverter.ToString(hash.ComputeHash(System.Text.Encoding.UTF8.GetBytes(string.Join("\n", entries)))).Replace("-", "").ToLowerInvariant();
    }
    public string Ensure(string name)
    {
        lock (gate)
        {
            if (disposed) throw new ObjectDisposedException(nameof(EmbeddedAssets));
            if (!files.TryGetValue(name, out var entry)) throw new FileNotFoundException("Asset not included: " + name);
            var output = CacheStorage.CanonicalPath(Path.Combine(Root, name.Replace('/', Path.DirectorySeparatorChar)));
            if (!output.StartsWith(Root + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)) throw new IOException("Invalid embedded asset path.");
            if (!CacheStorage.IsOwned(cacheRoot, output)) throw new IOException("Unsafe embedded asset cache path.");
            var physicalOutput = CacheStorage.IOPath(output);
            if (ready.Contains(name)) return physicalOutput;
            if (!Valid(output, entry))
            {
                var cached = Path.Combine(objects, entry.Hash);
                if (!CacheStorage.IsOwned(cacheRoot, cached)) throw new IOException("Unsafe asset object cache.");
                Directory.CreateDirectory(CacheStorage.IOPath(objects));
                if (!Valid(cached, entry))
                {
                    if (archive == null)
                    {
                        payload = assembly.GetManifestResourceStream("MCCTheaterViewer.assets.zip") ?? throw new IOException("Embedded assets missing.");
                        archive = new ZipArchive(payload, ZipArchiveMode.Read);
                    }
                    var packed = archive.GetEntry(entry.ArchivePath) ?? throw new IOException("Embedded asset missing: " + name);
                    var temporary = cached + "." + Guid.NewGuid().ToString("N") + ".tmp";
                    try
                    {
                        using (var input = packed.Open()) using (var destination = File.Create(CacheStorage.IOPath(temporary))) input.CopyTo(destination);
                        if (!Valid(temporary, entry)) throw new IOException("Embedded asset integrity failed: " + name);
                        if (File.Exists(CacheStorage.IOPath(cached))) File.Delete(CacheStorage.IOPath(cached));
                        try { File.Move(CacheStorage.IOPath(temporary), CacheStorage.IOPath(cached)); }
                        catch (IOException) when (Valid(cached, entry)) { }
                        addedBytesSinceTrim += entry.Bytes;
                    }
                    finally { if (File.Exists(CacheStorage.IOPath(temporary))) File.Delete(CacheStorage.IOPath(temporary)); }
                }
                Directory.CreateDirectory(CacheStorage.IOPath(Path.GetDirectoryName(output)!));
                if (File.Exists(physicalOutput)) File.Delete(physicalOutput);
                var physicalCached = CacheStorage.IOPath(cached);
                if (!CreateHardLink(physicalOutput, physicalCached, IntPtr.Zero)) File.Copy(physicalCached, physicalOutput, true);
            }
            ready.Add(name);
            if (addedBytesSinceTrim >= 64L * 1024 * 1024) { QueueMaintenance(); addedBytesSinceTrim = 0; }
            return physicalOutput;
        }
    }
    // A group that was ensured in the last minute is not walked again. Every native-world-open ensures three groups
    // (626 files on Guardian), and each file's Ensure re-inspects every path component under the one gate: with the
    // corpse bake opening six to nine worlds at once that pinned as many pool threads at 100 % for about 2 s each and
    // held up asset serving behind the gate (11-25, 81 opens in 35 s). The live inspection still runs once a minute.
    private readonly Dictionary<string, DateTime> ensuredGroups = new Dictionary<string, DateTime>(StringComparer.Ordinal);
    private readonly object groupGate = new object();
    public void EnsureGroup(string prefix)
    {
        lock (groupGate)
        {
            if (ensuredGroups.TryGetValue(prefix, out var at) && DateTime.UtcNow - at < TimeSpan.FromSeconds(60)) return;
            foreach (var name in files.Keys.Where(name => name.StartsWith(prefix, StringComparison.Ordinal))) Ensure(name);
            ensuredGroups[prefix] = DateTime.UtcNow;
        }
    }
    public object TrimUnused(bool clear)
    {
        lock (maintenanceGate)
        {
            var bundles = Path.Combine(cacheRoot, "Bundles");
            // Old file views can be reconstructed from the EXE. Active viewers
            // hold leases, including another process running the same build.
            // Views are hard links into Objects, so they rarely push the cache
            // over budget; prune them on every pass or each rebuild leaves
            // another full tree for every later walk.
            if (Directory.Exists(CacheStorage.IOPath(bundles))) foreach (var directory in CacheStorage.Directories(bundles))
            {
                if (directory == Root || !System.Text.RegularExpressions.Regex.IsMatch(Path.GetFileName(directory), "^[a-f0-9]{16}$")) continue;
                // Viewers that predate leases saved no inventory. Remove their
                // views only once they have been idle long enough not to be open.
                if (!File.Exists(CacheStorage.IOPath(Path.Combine(directory, "cache-index.json"))) &&
                    DateTime.UtcNow - Directory.GetLastWriteTimeUtc(CacheStorage.IOPath(directory)) < LegacyBundleIdle) continue;
                CacheStorage.TryRemove(cacheRoot, directory);
            }
            long before = CacheStorage.UniqueBytes(cacheRoot);
            if (!clear && before <= cacheBudget) return new { removedBytes = 0L, remainingBytes = before, budgetBytes = cacheBudget };
            var retained = new HashSet<string>(StringComparer.Ordinal);
            if (Directory.Exists(CacheStorage.IOPath(bundles))) foreach (var directory in CacheStorage.Directories(bundles))
            {
                if (!CacheStorage.IsOwned(cacheRoot, directory)) continue;
                var index = Path.Combine(directory, "cache-index.json");
                // Older viewers did not hold leases or save object inventories.
                // Preserve their bundles and references rather than guessing use.
                if (!File.Exists(CacheStorage.IOPath(index))) { var remaining = CacheStorage.UniqueBytes(cacheRoot); return new { removedBytes = before - remaining, remainingBytes = remaining, budgetBytes = cacheBudget }; }
                try { using var document = JsonDocument.Parse(File.ReadAllText(CacheStorage.IOPath(index))); foreach (var value in document.RootElement.GetProperty("hashes").EnumerateArray()) retained.Add(value.GetString()!); }
                catch (Exception e) when (e is IOException or JsonException or InvalidOperationException or KeyNotFoundException) { return new { removedBytes = 0L, remainingBytes = before, budgetBytes = cacheBudget }; }
            }
            long total = CacheStorage.UniqueBytes(cacheRoot);
            if (Directory.Exists(CacheStorage.IOPath(objects))) foreach (var file in CacheStorage.Files(objects).OrderBy(file => File.GetLastWriteTimeUtc(CacheStorage.IOPath(file))))
            {
                if (!clear && total <= cacheBudget) break;
                var hash = Path.GetFileName(file);
                if (!System.Text.RegularExpressions.Regex.IsMatch(hash, "^[a-f0-9]{64}$") || retained.Contains(hash) || !CacheStorage.IsOwned(cacheRoot, file)) continue;
                var bytes = new FileInfo(CacheStorage.IOPath(file)).Length;
                try { File.Delete(CacheStorage.IOPath(file)); total -= bytes; } catch (IOException) { } catch (UnauthorizedAccessException) { }
            }
            total = CacheStorage.UniqueBytes(cacheRoot);
            return new { removedBytes = before - total, remainingBytes = total, budgetBytes = cacheBudget };
        }
    }
    public void QueueMaintenance()
    {
        lock (gate) { if (disposed || maintenanceQueued) return; maintenanceQueued = true; }
        ThreadPool.QueueUserWorkItem(_ => {
            try { TrimUnused(false); }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException or JsonException or InvalidOperationException or KeyNotFoundException) { /* Cache maintenance must not interrupt playback. */ }
            finally { lock (gate) maintenanceQueued = false; }
        });
    }
    private static bool Valid(string file, (long Bytes, string Hash, string ArchivePath) entry)
    {
        file = CacheStorage.IOPath(file);
        if (!File.Exists(file) || new FileInfo(file).Length != entry.Bytes) return false;
        using var input = File.OpenRead(file);
        using var hash = SHA256.Create();
        return BitConverter.ToString(hash.ComputeHash(input)).Replace("-", "").Equals(entry.Hash, StringComparison.OrdinalIgnoreCase);
    }
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CreateHardLink(string file, string existing, IntPtr reserved);
    public void Dispose() { lock (gate) { disposed = true; archive?.Dispose(); payload?.Dispose(); bundleLease.Dispose(); } }
}
