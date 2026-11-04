// First-person eye inputs per installed map, read with TagTool.
// Engine path (docs/halo3-first-person-camera-trace-2026-10-23.md): biped eye height =
// lerp(bipd+0x2E8 standing camera height, bipd+0x2EC crouching camera height, unit+0x384 crouch)
// x object scale (H3EK 140A9A4F8, halo3.dll 18037C61E). Crouch moves at bipd+0x320 runtime
// crouch transition velocity = 1 / crouch transition time (H3EK 140AB795D). The look-down
// shift reads the camera interpolation / movement-scale / exclusion fields (H3EK 140A9BB70).
// Fields are found by name so a TagTool layout change fails loudly instead of misreading.
using System.Reflection;
using System.Security.Cryptography;
using System.Text.Json;
using TagTool.Cache;
using TagTool.Tags.Definitions;

if (args.Length < 2) throw new ArgumentException("Usage: OUTPUT_JSON MAP...");
const BindingFlags Fields = BindingFlags.Public | BindingFlags.Instance;
static object Member(object owner, string name) {
  var type = owner.GetType();
  var field = type.GetField(name, Fields);
  if (field != null) return field.GetValue(owner);
  var property = type.GetProperty(name, Fields);
  if (property != null) return property.GetValue(owner);
  throw new MissingMemberException(type.FullName, name);
}
// Angles are stored as radians in the cache; the engine compares them with asin() results.
static float Real(object owner, string name) => Member(owner, name) switch {
  TagTool.Common.Angle angle => angle.Radians,
  var value => Convert.ToSingle(value)
};
var bipedFields = new[] {
  "StandingCameraHeight", "CrouchingCameraHeight", "CrouchTransitionTime",
  "CameraInterpolationStart", "CameraInterpolationEnd",
  "CameraForwardMovementScale", "CameraSideMovementScale", "CameraVerticalMovementScale",
  "CameraExclusionDistance",
  // Unit "camera field of view" (object tag +0x10C): halo3.dll 18017D99F reads it as the
  // first-person observer's base horizontal FOV, scaled by the MCC FOV setting / 70 degrees.
  "CameraFieldOfView"
};
// Pin the in-memory offset the dll reads so a TagTool layout difference fails loudly.
var nativeOffsets = new Dictionary<string, uint> { ["CameraFieldOfView"] = 0x10C, ["StandingCameraHeight"] = 0x2E8, ["CrouchingCameraHeight"] = 0x2EC };
var maps = new SortedDictionary<string, object>();
foreach (var file in args.Skip(1)) {
  var cache = GameCache.Open(file);
  using var stream = cache.OpenCacheRead();
  var tags = cache.TagCache.NonNull().ToArray();
  var scenario = tags.FirstOrDefault(t => t.Group.Tag.ToString() == "scnr");
  var globalsTag = tags.FirstOrDefault(t => t.Group.Tag.ToString() == "matg");
  if (scenario == null || globalsTag == null) { Console.WriteLine($"skip {Path.GetFileName(file)}: no scenario/globals"); continue; }
  var pinned = 0;
  foreach (var info in TagTool.Tags.TagStructure.GetTagFieldEnumerable(typeof(Biped), cache.Version, cache.Platform))
    if (nativeOffsets.TryGetValue(info.Name, out var expected)) {
      if (info.Offset != expected) throw new InvalidDataException($"{info.Name} at 0x{info.Offset:X}, halo3.dll reads 0x{expected:X}");
      pinned++;
    }
  if (pinned != nativeOffsets.Count) throw new InvalidDataException($"Only {pinned} of {nativeOffsets.Count} native biped offsets found");
  var bipeds = new SortedDictionary<int, object>();
  foreach (var tag in tags.Where(t => t.Group.Tag.ToString() == "bipd")) {
    var biped = cache.Deserialize<Biped>(stream, tag);
    var values = new Dictionary<string, float>();
    foreach (var name in bipedFields) values[name] = Real(biped, name);
    // Dead sphere shapes: the dead biped's Havok spheres (airborne-corpse ground test 6c7330).
    var deadSpheres = new List<object>();
    if (Member(biped, "DeadSphereShapes") is System.Collections.IEnumerable spheres)
      foreach (var s in spheres) deadSpheres.Add(Newtonsoft.Json.Linq.JToken.FromObject(s).ToString(Newtonsoft.Json.Formatting.None));
    bipeds[tag.Index] = new { name = tag.Name, fields = values, deadSpheres };
  }
  // Player representations name the biped each player species spawns as.
  var globals = cache.Deserialize<Globals>(stream, globalsTag);
  var representations = new List<object>();
  if (Member(globals, "PlayerRepresentation") is System.Collections.IEnumerable list)
    foreach (var r in list) {
      var unit = Member(r, "ThirdPersonUnit") as CachedTag;
      var name = Member(r, "Name") is TagTool.Common.StringId id ? cache.StringTable.GetString(id) : null;
      representations.Add(new { name, thirdPersonUnit = unit?.Index, thirdPersonUnitName = unit?.Name });
    }
  var sha = Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(file))).ToLowerInvariant();
  maps[sha] = new { scenario = scenario.Name, bipeds, representations };
  Console.WriteLine($"{Path.GetFileName(file)}: {bipeds.Count} bipd, {representations.Count} representations");
}
File.WriteAllText(args[0], JsonSerializer.Serialize(new { maps }));
