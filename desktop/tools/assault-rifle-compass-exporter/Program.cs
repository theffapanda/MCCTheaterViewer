// SPDX-License-Identifier: GPL-3.0-or-later
using System.IO;
using System.Security.Cryptography;
using System.Text.Json;
using System.Windows.Media.Imaging;
using Reclaimer.Blam.Common;
using Reclaimer.Blam.Halo3;
using Reclaimer.Drawing;
using Reclaimer.IO;

if (args.Length != 2) throw new ArgumentException("Usage: CompassExporter MAP OUTPUT");
var cache = CacheFactory.ReadCacheFile(args[0]);
var tag = cache.TagIndex.Single(t => t.ClassCode == "bitm" && t.TagName == @"objects\weapons\rifle\assault_rifle\bitmaps\compass");
var bitmap = tag.ReadMetadata<BitmapTag>();
Directory.CreateDirectory(args[1]);
if (bitmap.Bitmaps.Count != 8) throw new InvalidDataException("Expected eight compass directions");
var frames = new List<object>();
for (int i = 0; i < bitmap.Bitmaps.Count; i++) {
    var dds = bitmap.ToDds(i);
    var image = dds.ToBitmapSource();
    var encoder = new PngBitmapEncoder(); encoder.Frames.Add(BitmapFrame.Create(image));
    using var bytes = new MemoryStream(); encoder.Save(bytes);
    var file = $"assault-rifle-compass-{i}.png";
    File.WriteAllBytes(Path.Combine(args[1], file), bytes.ToArray());
    frames.Add(new { file, submap = i, width = image.PixelWidth, height = image.PixelHeight,
        sha256 = Convert.ToHexString(SHA256.HashData(bytes.ToArray())).ToLowerInvariant() });
}
using var source = File.OpenRead(args[0]);
var maps = new Dictionary<string, object>();
foreach (var map in Directory.GetFiles(Path.GetDirectoryName(args[0])!, "*.map")) {
    if (new[] {"shared", "campaign", "mainmenu"}.Contains(Path.GetFileNameWithoutExtension(map))) continue;
    var mapCache = CacheFactory.ReadCacheFile(map);
    var shader = mapCache.TagIndex.FirstOrDefault(t => t.ClassCode == "rmsh" && t.TagName == @"objects\weapons\rifle\assault_rifle\shaders\compass");
    if (shader == null) continue;
    var scenario = mapCache.TagIndex.GetGlobalTag("scnr").ReadMetadata<CompassScenario>();
    using var mapInput = File.OpenRead(map);
    var mapHash = Convert.ToHexString(SHA256.HashData(mapInput)).ToLowerInvariant();
    maps.Add(mapHash, new { sourceFile = Path.GetFileName(map), north = scenario.North, shader = MaterialLighting.Extract(mapCache, shader.Id) });
}
File.WriteAllText(Path.Combine(args[1], "assault-rifle-compass.json"), JsonSerializer.Serialize(new {
    schema = "halo3-assault-rifle-compass/v1", sourceFile = Path.GetFileName(args[0]),
    sourceMapHash = Convert.ToHexString(SHA256.HashData(source)).ToLowerInvariant(),
    tagId = tag.Id, sourceTag = tag.TagName, frames, maps
}));
Console.WriteLine($"Exported {frames.Count} compass frames from {Path.GetFileName(args[0])} and {maps.Count} map heading definitions");

// halo3.dll 18034885C subtracts scenario +0x10 from atan2(forward.x, forward.y).
internal sealed class CompassScenario { [Offset(0x10)] public float North { get; set; } }
