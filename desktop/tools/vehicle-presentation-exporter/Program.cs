using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Serialization;
using TagTool.Cache;
using TagTool.Common;
using TagTool.Tags.Definitions;
using System.IO;
using System.Windows.Media.Imaging;
using Reclaimer.Blam.Common;

if (args.Length != 2) throw new ArgumentException("MAP_FILE OUTPUT_JSON");
using var source = File.OpenRead(args[0]);
var hash = Convert.ToHexString(SHA256.HashData(source)).ToLowerInvariant();
var cache = GameCache.Open(args[0]);
var bitmapCache = CacheFactory.ReadCacheFile(args[0]);
var outputDir = Path.GetDirectoryName(Path.GetFullPath(args[1]))!;
Directory.CreateDirectory(outputDir);
var exported = new Dictionary<int, string>();
if (cache.Platform != TagTool.Cache.CachePlatform.MCC || cache.Version != CacheVersion.Halo3Retail) throw new InvalidDataException("MCC Halo 3 map required");
using var stream = cache.OpenCacheRead();
string Name(TagTool.Common.StringId id) => cache.StringTable.GetString(id) ?? "invalid";
object Placement(ChudDefinition.HudWidgetBase.PlacementDatum p) => new { anchor = p.Anchor.ToString(), origin = new[] { p.Origin.X, p.Origin.Y }, offset = new[] { p.Offset.X, p.Offset.Y }, scale = new[] { p.Scale.X, p.Scale.Y } };
var vehicles = new Dictionary<int, object>();
foreach (var tag in cache.TagCache.NonNull().Where(t => t.Group.Tag.ToString() == "vehi")) {
    var v = cache.Deserialize<Vehicle>(stream, tag);
    if (v.Seats is null || !v.Seats.Any(s => s.Flags.ToString().Contains("Gunner")) || v.Weapons is null || v.Weapons.Count == 0) continue;
    var weaponTag = v.Weapons[0].Weapon;
    if (weaponTag is null) continue;
    var weapon = cache.Deserialize<Weapon>(stream, weaponTag);
    if (weapon.HudInterface is null) continue;
    var hud = cache.Deserialize<ChudDefinition>(stream, weapon.HudInterface);
    var widgets = new List<object>();
    foreach (var group in hud.HudWidgets) foreach (var w in group.BitmapWidgets) {
        if (w.Bitmap is null) continue;
        var bitmap = cache.Deserialize<Bitmap>(stream, w.Bitmap);
        var sequence = bitmap.Sequences.ElementAtOrDefault(w.BitmapSequenceIndex);
        if (!exported.TryGetValue(w.Bitmap.Index, out var bitmapFile)) {
            var bitmapTag = bitmapCache.TagIndex.Single(t => t.ClassCode == "bitm" && t.TagName == w.Bitmap.Name);
            var image = bitmapTag.ReadMetadata<Reclaimer.Blam.Halo3.BitmapTag>().ToDds(0).ToBitmapSource();
            bitmapFile = $"vehicle-hud-{hash[..12]}-{w.Bitmap.Index}.png";
            var encoder = new PngBitmapEncoder(); encoder.Frames.Add(BitmapFrame.Create(image));
            using var imageStream = File.Create(Path.Combine(outputDir, bitmapFile)); encoder.Save(imageStream);
            exported[w.Bitmap.Index] = bitmapFile;
        }
        widgets.Add(new { group = Name(group.Name), name = Name(w.Name), bitmap = w.Bitmap.Name, file = bitmapFile, sequence = w.BitmapSequenceIndex,
            parent = group.PlacementData.Select(Placement).ToArray(), placement = w.PlacementData.Select(Placement).ToArray(),
            states = w.StateData, parentStates = group.StateData, render = w.RenderData,
            sprites = sequence?.Sprites.Select(s => new { left = s.Left, right = s.Right, top = s.Top, bottom = s.Bottom }).ToArray() });
    }
    var seat = v.Seats.First(s => s.Flags.ToString().Contains("Gunner") && !s.Flags.ToString().Contains("BoardingSeat"));
    var cameraTag = seat.UnitCamera.CameraTracks?.FirstOrDefault()?.Track;
    var cameraTrack = cameraTag is null ? null : cache.Deserialize<CameraTrack>(stream, cameraTag);
    vehicles[tag.Index] = new { tag = tag.Name, weaponTagId = weaponTag.Index, weapon = weaponTag.Name, hudTagId = weapon.HudInterface.Index,
        pitch = new[] { seat.UnitCamera.PitchRange.Lower.Radians, seat.UnitCamera.PitchRange.Upper.Radians },
        cameraTrack = cameraTrack?.ControlPoints.Select(p => new { position = new[] { p.Position.I, p.Position.J, p.Position.K }, rotation = new[] { p.Orientation.I, p.Orientation.J, p.Orientation.K, p.Orientation.W } }).ToArray(), widgets };
}
var options = new JsonSerializerOptions { IncludeFields = true, WriteIndented = true };
options.Converters.Add(new JsonStringEnumConverter());
Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(args[1]))!);
File.WriteAllText(args[1], JsonSerializer.Serialize(new { schema = "halo3-vehicle-presentation-source/v1", mapSha256 = hash, vehicles }, options));
Console.WriteLine($"{Path.GetFileName(args[0])}: {vehicles.Count} mounted weapon HUD sources");
