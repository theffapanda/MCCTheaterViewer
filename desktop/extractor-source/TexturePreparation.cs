// SPDX-License-Identifier: GPL-3.0-or-later
using System.Diagnostics;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using Reclaimer.Blam.Common;
using Reclaimer.Drawing;
using Reclaimer.Geometry;
using BitmapTag = Reclaimer.Blam.Halo3.BitmapTag;
using TextureType = Reclaimer.Blam.Halo3.TextureType;
using PageType = Reclaimer.Blam.Halo3.PageType;

// Only immutable texture pixels are shared. Map-local bindings, lighting and
// placement metadata remain in their original scene. Tag IDs never form keys.
internal sealed class TexturePreparation
{
    private readonly string root;
    private readonly Stopwatch total = Stopwatch.StartNew();
    private double readMs, identityMs, decodeMs, encodeMs, copyMs;
    private int hits, misses;
    private const long Limit = 512L * 1024 * 1024;
    // Bump the recipe version when conversion, scaling or encoding semantics
    // change. Unrelated extractor rebuilds must not invalidate immutable pixels.
    private static readonly byte[] Version = Encoding.UTF8.GetBytes("png-cap2048/v2/" + typeof(PngBitmapEncoder).Assembly.ManifestModule.ModuleVersionId + "/" + typeof(Texture).Assembly.ManifestModule.ModuleVersionId + "/" + typeof(Reclaimer.Blam.Common.CacheFactory).Assembly.ManifestModule.ModuleVersionId);
    public TexturePreparation(string output)
    {
        root = Environment.GetEnvironmentVariable("MCC_TEXTURE_CACHE") ?? Path.Combine(Path.GetDirectoryName(output)!, "SharedTextures");
        Directory.CreateDirectory(root);
    }
    private static string Hash(string path) { using var s = File.OpenRead(path); return Convert.ToHexString(SHA256.HashData(s)).ToLowerInvariant(); }
    // Source reads and DXT decoding stay on the caller's thread: they share
    // Reclaimer's page cache, and decode failures must reach the caller's own
    // unsupported-texture handling. Only scaling and PNG encoding of a frozen,
    // already-decoded image run on workers; each image is encoded exactly as
    // before, so output bytes do not depend on concurrency.
    private static readonly int Workers = Math.Max(1, Math.Min(8, Environment.ProcessorCount - 1));
    private static readonly TaskScheduler EncodeScheduler = new ConcurrentExclusiveSchedulerPair(TaskScheduler.Default, Workers).ConcurrentScheduler;
    // Bounds decoded images waiting for an encoder.
    private readonly SemaphoreSlim queued = new(Workers * 2);
    private readonly object counters = new();
    private readonly Dictionary<string, Task> inFlight = new(StringComparer.Ordinal);
    private readonly List<(Task Work, string Cached, string Destination, Action<string> Identity, Action<Exception>? Failed)> pending = new();
    public string Export(Texture texture, string destination)
    {
        string? identity = null;
        ExportDeferred(texture, destination, value => identity = value);
        Flush();
        return identity!;
    }
    public void ExportDeferred(Texture texture, string destination, Action<string> identity, Action<Exception>? failed = null)
    {
        var timer = Stopwatch.StartNew();
        var dds = texture.GetDds(); readMs += timer.Elapsed.TotalMilliseconds;
        timer.Restart();
        // DDS includes dimensions/format and payload, including shared.map data.
        using var bytes = new MemoryStream(); dds.WriteToStream(bytes);
        using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        hash.AppendData(Version); hash.AppendData(bytes.GetBuffer(), 0, checked((int)bytes.Length));
        var key = Convert.ToHexString(hash.GetHashAndReset()).ToLowerInvariant();
        var cached = Path.Combine(root, key + ".png"); var marker = cached + ".sha256";
        if (inFlight.TryGetValue(key, out var work)) { identityMs += timer.Elapsed.TotalMilliseconds; hits++; pending.Add((work, cached, destination, identity, failed)); return; }
        bool valid = File.Exists(cached) && File.Exists(marker) && new FileInfo(cached).Length < 64L * 1024 * 1024 && File.ReadAllText(marker) == Hash(cached);
        identityMs += timer.Elapsed.TotalMilliseconds;
        if (valid) { hits++; pending.Add((Task.CompletedTask, cached, destination, identity, failed)); return; }
        misses++; timer.Restart();
        // Reclaimer can index past the compressed data while decoding an
        // installed bitmap. Let the caller mark that texture unsupported
        // instead of aborting the entire scene conversion.
        BitmapSource Decode()
        {
            try { return dds.ToBitmapSource(); }
            catch (IndexOutOfRangeException error) { throw new InvalidDataException($"Bitmap {texture.Id} cannot be decoded from its compressed texture data.", error); }
        }
        // A caller with a failure handler receives decode errors at Flush, so
        // its decode can run on a worker as well.
        BitmapSource? bitmap = null;
        if (failed == null) { bitmap = Decode(); decodeMs += timer.Elapsed.TotalMilliseconds; }
        // Interrupted extraction is cleaned with scene staging, so partial
        // PNGs cannot accumulate outside the bounded shared cache.
        var temp = Path.Combine(Path.GetDirectoryName(destination)!, "texture-cache-" + Guid.NewGuid().ToString("N") + ".tmp");
        void Encode()
        {
            var clock = Stopwatch.StartNew();
            if (bitmap == null) { bitmap = Decode(); lock (counters) decodeMs += clock.Elapsed.TotalMilliseconds; clock.Restart(); }
            try {
                BitmapSource source = bitmap;
                if (source.PixelWidth > 2048 || source.PixelHeight > 2048) { var scale = 2048.0 / Math.Max(source.PixelWidth, source.PixelHeight); source = new TransformedBitmap(source, new System.Windows.Media.ScaleTransform(scale, scale)); }
                var encoder = new PngBitmapEncoder(); encoder.Frames.Add(BitmapFrame.Create(source));
                using (var stream = File.Create(temp)) encoder.Save(stream);
                File.Move(temp, cached, true); File.WriteAllText(marker, Hash(cached));
            } finally { if (File.Exists(temp)) File.Delete(temp); }
            // WPF conversion is lazy; encoding time includes deferred pixel work
            // and is summed across workers.
            lock (counters) encodeMs += clock.Elapsed.TotalMilliseconds;
        }
        if (bitmap != null && !bitmap.CanFreeze) { Encode(); pending.Add((Task.CompletedTask, cached, destination, identity, failed)); return; }
        bitmap?.Freeze();
        queued.Wait();
        work = Task.Factory.StartNew(Encode, CancellationToken.None, TaskCreationOptions.None, EncodeScheduler);
        work.ContinueWith(_ => queued.Release(), TaskScheduler.Default);
        inFlight.Add(key, work);
        pending.Add((work, cached, destination, identity, failed));
    }
    // Deliver identities in request order once their PNGs exist.
    public void Flush()
    {
        foreach (var item in pending)
        {
            try { item.Work.GetAwaiter().GetResult(); }
            catch (Exception error) when (item.Failed != null) { item.Failed(error); continue; }
            var timer = Stopwatch.StartNew();
            File.Copy(item.Cached, item.Destination, true); File.SetLastWriteTimeUtc(item.Cached, DateTime.UtcNow);
            var identity = File.ReadAllText(item.Cached + ".sha256");
            copyMs += timer.Elapsed.TotalMilliseconds;
            item.Identity(identity);
        }
        pending.Clear(); inFlight.Clear();
    }
    // Preserve authored levels for bounded, independently validated 2D
    // textures. Other formats retain the established PNG path.
    public static object? ExportAuthoredMips(Texture texture, string destination, ICacheFile? cache = null)
    {
        if (texture.ContentProvider?.GetContent() is not BitmapTag bitmap || bitmap.Bitmaps.Count != 1) return null;
        var submap = bitmap.Bitmaps[0];
        if (cache != null && submap.BitmapFormat.ToString() == "DXT1")
            return ExportDxt1Mips(bitmap, cache, destination);
        if (submap.BitmapType != TextureType.Texture2D || submap.BitmapFormat.ToString() != "A8R8G8B8" ||
            submap.Width < 2 || submap.Height < 2 || submap.Width > 2048 || submap.Height > 2048 ||
            submap.MipmapCount < 1 || submap.MipmapCount > 12 || bitmap.InterleavedResources.Count > 0 || bitmap.Resources.Count == 0) return null;
        var levels = Enumerable.Range(1, submap.MipmapCount).Select(level => new {
            width = Math.Max(1, submap.Width >> level), height = Math.Max(1, submap.Height >> level)
        }).ToArray();
        var total = levels.Sum(level => checked(level.width * level.height * 4));
        if (total > 8 * 1024 * 1024) return null;
        var basePixels = bitmap.ToDds(0).CopyPixelData();
        if (basePixels.Length != submap.Width * submap.Height * 4) return null;
        byte[] data;
        try { data = bitmap.Resources[0].ResourcePointer.ReadData(PageType.Primary, total); }
        catch (Exception e) when (e is IOException or InvalidOperationException or ArgumentOutOfRangeException) { return null; }
        if (data.Length != total) return null;
        // A wrong page or unrelated segment must not silently become texture
        // levels. Authored mips can differ from box filtering; this bound only
        // checks that mip 1 is plausibly derived from the source image.
        double error = 0; long samples = 0;
        var first = levels[0];
        for (var y = 0; y < first.height; y++) for (var x = 0; x < first.width; x++)
        for (var channel = 0; channel < 4; channel++) {
            var source = ((y * 2) * submap.Width + x * 2) * 4 + channel;
            var average = (basePixels[source] + basePixels[source + 4] +
                basePixels[source + submap.Width * 4] + basePixels[source + submap.Width * 4 + 4]) / 4.0;
            var delta = data[(y * first.width + x) * 4 + channel] - average;
            error += delta * delta; samples++;
        }
        if (Math.Sqrt(error / samples) > 16) return null;
        var manifest = new List<object>(); var offset = 0;
        foreach (var level in levels) {
            var bytes = checked(level.width * level.height * 4);
            manifest.Add(new {level.width, level.height, offset, bytes,
                sha256 = Convert.ToHexString(SHA256.HashData(data.AsSpan(offset, bytes))).ToLowerInvariant()});
            offset += bytes;
        }
        File.WriteAllBytes(destination, data);
        return new {schema = "mcc-authored-mips/v1", file = Path.GetFileName(destination), format = "BGRA8",
            baseWidth = submap.Width, baseHeight = submap.Height,
            sha256 = Convert.ToHexString(SHA256.HashData(data)).ToLowerInvariant(), levels = manifest};
    }
    private static object? ExportDxt1Mips(BitmapTag bitmap, ICacheFile cache, string destination)
    {
        var submap = bitmap.Bitmaps[0];
        if (submap.BitmapType != TextureType.Texture2D || submap.Width < 2 || submap.Height < 2 ||
            submap.Width > 2048 || submap.Height > 2048 || submap.MipmapCount < 1 ||
            submap.MipmapCount > 11 || bitmap.InterleavedResources.Count != 0 || bitmap.Resources.Count != 1) return null;
        try {
            var resource = bitmap.Resources[0].ResourcePointer;
            var gestalt = cache.TagIndex.GetGlobalTag("zone").ReadMetadata<Reclaimer.Blam.Halo3.CacheFileResourceGestaltTag>();
            var entry = gestalt.ResourceEntries[resource.ResourceIndex];
            using var stream = File.OpenRead(cache.FileName);
            using var reader = new BinaryReader(stream);
            stream.Seek(gestalt.FixupDataPointer.Address + entry.FixupOffset, SeekOrigin.Begin);
            var fixup = reader.ReadBytes(entry.FixupSize);
            if (fixup.Length < 24) return null;
            var primaryBytes = BitConverter.ToInt32(fixup, 0);
            var secondaryBytes = BitConverter.ToInt32(fixup, 20);
            var levels = Enumerable.Range(0, submap.MipmapCount + 1).Select(level => new {
                width = Math.Max(1, submap.Width >> level), height = Math.Max(1, submap.Height >> level)
            }).ToArray();
            var lengths = levels.Select(level => checked(((level.width + 3) / 4) * ((level.height + 3) / 4) * 8)).ToArray();
            if (primaryBytes < 0 || secondaryBytes < 0 || (long)primaryBytes + secondaryBytes != lengths.Sum() ||
                secondaryBytes != lengths[0]) return null;
            var secondary = resource.ReadData(PageType.Secondary, secondaryBytes);
            var primary = resource.ReadData(PageType.Primary, primaryBytes);
            if (secondary.Length != secondaryBytes || primary.Length != primaryBytes ||
                !secondary.AsSpan().SequenceEqual(bitmap.ToDds(0).CopyPixelData())) return null;
            var compressed = secondary.Concat(primary).ToArray();
            var raw = new List<byte>();
            var manifest = new List<object>();
            var sourceOffset = lengths[0];
            foreach (var level in levels.Skip(1).Select((size, index) => (size, index))) {
                var bytes = compressed.AsSpan(sourceOffset, lengths[level.index + 1]).ToArray();
                var dds = new DdsImage(level.size.height, level.size.width, (DxgiFormat)71, bytes);
                var image = new FormatConvertedBitmap(dds.ToBitmapSource(), PixelFormats.Bgra32, null, 0);
                var pixels = new byte[checked(level.size.width * level.size.height * 4)];
                image.CopyPixels(pixels, level.size.width * 4, 0);
                var offset = raw.Count;
                raw.AddRange(pixels);
                manifest.Add(new {level.size.width, level.size.height, offset, bytes = pixels.Length,
                    sha256 = Convert.ToHexString(SHA256.HashData(pixels)).ToLowerInvariant()});
                sourceOffset += bytes.Length;
            }
            if (raw.Count > 8 * 1024 * 1024) return null;
            var data = raw.ToArray();
            File.WriteAllBytes(destination, data);
            return new {schema = "mcc-authored-mips/v1", file = Path.GetFileName(destination), format = "BGRA8",
                baseWidth = submap.Width, baseHeight = submap.Height,
                sha256 = Convert.ToHexString(SHA256.HashData(data)).ToLowerInvariant(), levels = manifest};
        } catch (Exception error) when (error is IOException or InvalidOperationException or ArgumentOutOfRangeException or OverflowException or InvalidDataException) {
            return null;
        }
    }
    public void Report()
    {
        Flush();
        // Bound persistent reuse independently of the three map-scene cache.
        var files = new DirectoryInfo(root).GetFiles("*.png").Where(f => f.Name.Length == 68 && f.Name[..64].All(Uri.IsHexDigit)).OrderByDescending(f => f.LastWriteTimeUtc);
        long retained = 0;
        foreach (var file in files) { retained += file.Length; if (retained > Limit) { file.Delete(); File.Delete(file.FullName + ".sha256"); } }
        Console.WriteLine("Texture preparation timings " + JsonSerializer.Serialize(new { hits, misses, readMs, identityMs, decodeMs, encodeMs, copyMs, elapsedMs = total.Elapsed.TotalMilliseconds, cacheLimitBytes = Limit }));
    }
}
