// First-person body inputs per installed map, read with TagTool.
// Engine path (docs/first-person-body-trace-2026-10-28.md):
//  - globals player representation +0x24 (first person body) is copied per user at
//    halo3.dll 1802C4ADE; the representation index is 0E5ECC (MP: species 0 -> 2, 1 -> 3).
//  - 1802C0D20 appends the body when body render model +0x30 (node count) and +0x2C
//    (node list checksum) equal the unit's render model, and body +0x60 ("don't draw over
//    camera cosine angle") is 0 or greater than the camera value.
// Fields are found by name and their tag offsets pinned, so a TagTool layout change
// fails loudly instead of misreading.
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
static int Count(object owner, string name) => Member(owner, name) is System.Collections.ICollection c ? c.Count : -1;
// halo3.dll reads render model +0x2C checksum, +0x30 node count (tag block count) and +0x60 cosine.
var renderOffsets = new Dictionary<string, uint> { ["NodeListChecksum"] = 0x2C, ["Nodes"] = 0x30, ["DontDrawOverCameraCosineAngle"] = 0x60 };
var maps = new SortedDictionary<string, object>();
foreach (var file in args.Skip(1)) {
  var cache = GameCache.Open(file);
  using var stream = cache.OpenCacheRead();
  var tags = cache.TagCache.NonNull().ToArray();
  var scenario = tags.FirstOrDefault(t => t.Group.Tag.ToString() == "scnr");
  var globalsTag = tags.FirstOrDefault(t => t.Group.Tag.ToString() == "matg");
  if (scenario == null || globalsTag == null) { Console.WriteLine($"skip {Path.GetFileName(file)}: no scenario/globals"); continue; }
  var pinned = 0;
  foreach (var info in TagTool.Tags.TagStructure.GetTagFieldEnumerable(typeof(RenderModel), cache.Version, cache.Platform))
    if (renderOffsets.TryGetValue(info.Name, out var expected)) {
      if (info.Offset != expected) throw new InvalidDataException($"RenderModel.{info.Name} at 0x{info.Offset:X}, halo3.dll reads 0x{expected:X}");
      pinned++;
    }
  if (pinned != renderOffsets.Count) throw new InvalidDataException($"Only {pinned} of {renderOffsets.Count} native render model offsets found");
  object RenderGate(CachedTag tag) {
    if (tag == null) return null;
    var mode = cache.Deserialize<RenderModel>(stream, tag);
    return new { tagIndex = tag.Index, name = tag.Name, nodeCount = Count(mode, "Nodes"),
      nodeListChecksum = Convert.ToInt32(Member(mode, "NodeListChecksum")),
      dontDrawOverCameraCosineAngle = Convert.ToSingle(Member(mode, "DontDrawOverCameraCosineAngle")) };
  }
  // The unit's render model: unit object -> model (hlmt) -> render model.
  object UnitGate(CachedTag unitTag) {
    if (unitTag == null) return null;
    var unit = cache.Deserialize<Biped>(stream, unitTag);
    var modelTag = Member(unit, "Model") as CachedTag;
    if (modelTag == null) return null;
    var model = cache.Deserialize<Model>(stream, modelTag);
    var gate = RenderGate(Member(model, "RenderModel") as CachedTag);
    return new { unit = unitTag.Name, unitIndex = unitTag.Index, model = modelTag.Name, render = gate };
  }
  var globals = cache.Deserialize<Globals>(stream, globalsTag);
  var representations = new List<object>();
  if (Member(globals, "PlayerRepresentation") is System.Collections.IList list)
    for (var i = 0; i < list.Count; i++) {
      var r = list[i];
      var name = Member(r, "Name") is TagTool.Common.StringId id ? cache.StringTable.GetString(id) : null;
      var hands = Member(r, "FirstPersonHands") as CachedTag;
      var body = Member(r, "FirstPersonBody") as CachedTag;
      var unit = Member(r, "ThirdPersonUnit") as CachedTag;
      representations.Add(new { index = i, name, firstPersonHands = hands?.Name, firstPersonBody = RenderGate(body),
        thirdPersonUnit = unit != null && unit.Group.Tag.ToString() == "bipd" ? UnitGate(unit) : null });
    }
  var sha = Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(file))).ToLowerInvariant();
  maps[sha] = new { scenario = scenario.Name, file = Path.GetFileName(file), representations };
  Console.WriteLine($"{Path.GetFileName(file)}: {representations.Count} representations");
}
File.WriteAllText(args[0], JsonSerializer.Serialize(new { maps }));
