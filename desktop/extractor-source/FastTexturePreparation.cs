// SPDX-License-Identifier: GPL-3.0-or-later
using System.Diagnostics;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Windows.Media.Imaging;
using Reclaimer.Geometry;
using Reclaimer.Blam.Common;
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
    private static readonly int PreviewCap = Environment.GetEnvironmentVariable("MCC_FIRST_FRAME_TEXTURE_CAP") == "512" ? 512 : 2048;
    // Bump the recipe version when conversion, scaling or encoding semantics
    // change. Unrelated extractor rebuilds must not invalidate immutable pixels.
    private static readonly byte[] Version = Encoding.UTF8.GetBytes("png-cap" + PreviewCap + "/v3/" + typeof(PngBitmapEncoder).Assembly.ManifestModule.ModuleVersionId + "/" + typeof(Texture).Assembly.ManifestModule.ModuleVersionId + "/" + typeof(Reclaimer.Blam.Common.CacheFactory).Assembly.ManifestModule.ModuleVersionId);
    public TexturePreparation(string output)
    {
        root = Environment.GetEnvironmentVariable("MCC_TEXTURE_CACHE") ?? Path.Combine(Path.GetDirectoryName(output)!, "SharedTextures");
        Directory.CreateDirectory(root);
    }
    private static string Hash(string path) { using var s = File.OpenRead(path); return Convert.ToHexString(SHA256.HashData(s)).ToLowerInvariant(); }
    // TexturePreparation (full) defers encoding to workers; the first-frame variant
    // exports synchronously but keeps the same ExportDeferred/Flush contract so
    // shared callers (NativeLightingAssets) compile against either variant.
    public void ExportDeferred(Texture texture, string destination, Action<string> identity, Action<Exception>? failed = null)
    {
        string value;
        try { value = Export(texture, destination); }
        catch (Exception error) when (failed != null) { failed(error); return; }
        identity(value);
    }

    public void Flush() { }

    public string Export(Texture texture, string destination)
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
        bool valid = File.Exists(cached) && File.Exists(marker) && new FileInfo(cached).Length < 64L * 1024 * 1024 && File.ReadAllText(marker) == Hash(cached);
        identityMs += timer.Elapsed.TotalMilliseconds;
        if (!valid)
        {
            misses++; timer.Restart();
            // Reclaimer can index past the compressed data while decoding an
            // installed bitmap. Let the caller mark that texture unsupported
            // instead of aborting the entire scene conversion.
            BitmapSource bitmap;
            try { bitmap = dds.ToBitmapSource(); }
            catch (IndexOutOfRangeException error) { throw new InvalidDataException($"Bitmap {texture.Id} cannot be decoded from its compressed texture data.", error); }
            if (bitmap.PixelWidth > PreviewCap || bitmap.PixelHeight > PreviewCap) { var scale = (double)PreviewCap / Math.Max(bitmap.PixelWidth, bitmap.PixelHeight); bitmap = new TransformedBitmap(bitmap, new System.Windows.Media.ScaleTransform(scale, scale)); }
            // WPF conversion is lazy; encoding time includes deferred pixel work.
            decodeMs += timer.Elapsed.TotalMilliseconds; timer.Restart();
            // Interrupted extraction is cleaned with scene staging, so partial
            // PNGs cannot accumulate outside the bounded shared cache.
            var temp = Path.Combine(Path.GetDirectoryName(destination)!, "texture-cache-" + Guid.NewGuid().ToString("N") + ".tmp");
            try {
                var encoder = new PngBitmapEncoder(); encoder.Frames.Add(BitmapFrame.Create(bitmap));
                using (var stream = File.Create(temp)) encoder.Save(stream);
                File.Move(temp, cached, true); File.WriteAllText(marker, Hash(cached));
            } finally { if (File.Exists(temp)) File.Delete(temp); }
            encodeMs += timer.Elapsed.TotalMilliseconds;
        }
        else hits++;
        timer.Restart(); File.Copy(cached, destination, true); File.SetLastWriteTimeUtc(cached, DateTime.UtcNow); copyMs += timer.Elapsed.TotalMilliseconds;
        return File.ReadAllText(marker);
    }
    // Preserve authored levels for bounded, independently validated 2D
    // textures. Other formats retain the established PNG path.
    public static object? ExportAuthoredMips(Texture texture, string destination, ICacheFile? cache = null)
    {
        if (texture.ContentProvider?.GetContent() is not BitmapTag bitmap || bitmap.Bitmaps.Count != 1) return null;
        var submap = bitmap.Bitmaps[0];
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
    public void Report()
    {
        // Bound persistent reuse independently of the three map-scene cache.
        var files = new DirectoryInfo(root).GetFiles("*.png").Where(f => f.Name.Length == 68 && f.Name[..64].All(Uri.IsHexDigit)).OrderByDescending(f => f.LastWriteTimeUtc);
        long retained = 0;
        foreach (var file in files) { retained += file.Length; if (retained > Limit) { file.Delete(); File.Delete(file.FullName + ".sha256"); } }
        Console.WriteLine("Texture preparation timings " + JsonSerializer.Serialize(new { hits, misses, readMs, identityMs, decodeMs, encodeMs, copyMs, elapsedMs = total.Elapsed.TotalMilliseconds, cacheLimitBytes = Limit }));
    }
}
