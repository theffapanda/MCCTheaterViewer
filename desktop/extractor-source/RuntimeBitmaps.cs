// SPDX-License-Identifier: GPL-3.0-or-later
using System.IO;
using System.Security.Cryptography;
using System.Text.Json;
using System.Windows.Media.Imaging;
using Reclaimer.Blam.Common;
using Reclaimer.Blam.Halo3;
using Reclaimer.Drawing;

internal static class RuntimeBitmaps
{
    private sealed record Request(string Sha256, int TagIndex, int Submap, string? TagPath = null, string? Decode = null);
    public static void Export(string map, string requestFile, string output)
    {
        Directory.CreateDirectory(output);
        using var sourceLock = new FileStream(map, FileMode.Open, FileAccess.Read, FileShare.Read);
        var hash = Convert.ToHexString(SHA256.HashData(sourceLock)).ToLowerInvariant();
        using var sharedLock = File.Exists(Path.Combine(Path.GetDirectoryName(map)!, "shared.map")) ? new FileStream(Path.Combine(Path.GetDirectoryName(map)!, "shared.map"), FileMode.Open, FileAccess.Read, FileShare.Read) : null;
        using var document = JsonDocument.Parse(File.ReadAllText(requestFile));
        if (document.RootElement.GetProperty("mapSha256").GetString() != hash) throw new InvalidDataException("Runtime bitmap map revision mismatch.");
        var requests = JsonSerializer.Deserialize<Request[]>(document.RootElement.GetProperty("requests").GetRawText(), new JsonSerializerOptions { PropertyNameCaseInsensitive = true })!;
        var cache = CacheFactory.ReadCacheFile(map);
        using var resources = new ResourceDataScope();
        var rows = new List<object>();
        foreach (var request in requests)
        {
            if (!System.Text.RegularExpressions.Regex.IsMatch(request.Sha256, "^[a-f0-9]{64}$")) throw new InvalidDataException("Invalid bitmap identity.");
            var tag = cache.TagIndex.Single(t => t.Id == request.TagIndex);
            if (tag.ClassCode != "bitm" || (request.TagPath != null && request.TagPath != tag.TagName)) throw new InvalidDataException("Runtime bitmap tag identity mismatch.");
            var bitmap = tag.ReadMetadata<BitmapTag>();
            var dds = ((IBitmap)bitmap).ToDds(request.Submap);
            bool matched = false; string? decode = null; string? error = null;
            foreach (var mode in request.Decode == null ? new[] { "default", "unscaled-raw" } : new[] { request.Decode })
            {
                try {
                    var image = mode == "default" ? dds.ToBitmapSource() : mode == "unscaled-raw" ? dds.ToBitmapSource(new DdsOutputArgs((DecompressOptions)0)) : throw new InvalidDataException("Unsupported bitmap decode recipe.");
                    var encoder = new PngBitmapEncoder(); encoder.Frames.Add(BitmapFrame.Create(image));
                    using var bytes = new MemoryStream(); encoder.Save(bytes);
                    if (Convert.ToHexString(SHA256.HashData(bytes.ToArray())).ToLowerInvariant() != request.Sha256) continue;
                    File.WriteAllBytes(Path.Combine(output, request.Sha256 + ".png"), bytes.ToArray()); matched = true; decode = mode; break;
                } catch (Exception e) when (e is NotSupportedException or InvalidDataException or ArgumentException) { error = e.Message; }
            }
            rows.Add(new { sha256 = request.Sha256, tagIndex = tag.Id, tagPath = tag.TagName, submap = request.Submap, matched, decode, error });
        }
        File.WriteAllText(Path.Combine(output,"result.json"),JsonSerializer.Serialize(new { schema="mcc-runtime-bitmaps/v1", mapSha256=hash, sharedMapSha256=sharedLock==null?null:Convert.ToHexString(SHA256.HashData(sharedLock)).ToLowerInvariant(), rows }));
        Console.WriteLine($"Prepared {requests.Length} source bitmap recipes");
    }
}
