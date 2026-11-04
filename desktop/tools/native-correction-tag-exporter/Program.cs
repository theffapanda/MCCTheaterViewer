// Correction-selector tag inputs, read with TagTool (docs/death-airborne-handoff-trace-2026-10-23.md).
// Retail selector 57A24 (type 4 branch 57B65..57BB8) reads the object's multiplayer properties
// through 34B5E4 (object +0x150 header block; H3EK A4F0B0 = object_get_multiplayer_properties).
// That block exists only when the object definition supplies multiplayer object properties, so
// this dumps each biped's MultiplayerObject element count and flags.
using System.Reflection;
using System.Text.Json;
using TagTool.Cache;
using TagTool.Tags.Definitions;

if (args.Length < 2) throw new ArgumentException("Usage: OUTPUT_JSON MAP...");
static object Member(object owner, string name) {
  var t = owner.GetType();
  var f = t.GetField(name, BindingFlags.Public | BindingFlags.Instance);
  if (f != null) return f.GetValue(owner);
  var p = t.GetProperty(name, BindingFlags.Public | BindingFlags.Instance);
  if (p != null) return p.GetValue(owner);
  throw new MissingMemberException(t.FullName, name);
}
var maps = new SortedDictionary<string, object>();
foreach (var file in args.Skip(1)) {
  var cache = GameCache.Open(file);
  using var stream = cache.OpenCacheRead();
  uint mpOffset = 0; foreach (var info in TagTool.Tags.TagStructure.GetTagFieldEnumerable(typeof(Biped), cache.Version, cache.Platform)) if (info.Name == "MultiplayerObject") mpOffset = info.Offset;
  // H3EK object_new A46CE4 sizes header block +0x14E from object definition +0xE0 (block count).
  if (mpOffset != 0xE0) throw new InvalidDataException($"MultiplayerObject at 0x{mpOffset:X}");
  var bipeds = new List<object>();
  foreach (var tag in cache.TagCache.NonNull().Where(t => t.Group.Tag.ToString() == "bipd")) {
    var biped = cache.Deserialize<Biped>(stream, tag);
    var mp = Member(biped, "MultiplayerObject") as System.Collections.IList;
    var entries = new List<string>();
    if (mp != null) foreach (var e in mp) entries.Add(Newtonsoft.Json.Linq.JToken.FromObject(e).ToString(Newtonsoft.Json.Formatting.None));
    bipeds.Add(new { index = tag.Index, name = tag.Name, multiplayerObjectCount = mp?.Count ?? -1, entries });
  }
  maps[Path.GetFileName(file)] = new { multiplayerObjectFieldOffset = mpOffset, bipeds };
}
File.WriteAllText(args[0], JsonSerializer.Serialize(new { maps }, new JsonSerializerOptions { WriteIndented = true }));


