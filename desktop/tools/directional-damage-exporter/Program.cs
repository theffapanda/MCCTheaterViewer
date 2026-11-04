// Directional-flash inputs per installed map, read with TagTool.
// Engine path (halo3.dll 1801B370C, H3EK 1405B8770): jpt! DamageResponse, else the
// globals default (PlayerInformation.DefaultDamageResponse, H3EK globals +0x434/+0xBC).
// The class is chosen by the victim's shield vitality; its directional flash
// supplies duration, fade function and the start gates (1409507D0).
using System.Security.Cryptography;
using System.Text.Json;
using TagTool.Cache;
using TagTool.Tags.Definitions;

if (args.Length < 2) throw new ArgumentException("Usage: OUTPUT_JSON MAP...");
var maps = new SortedDictionary<string, object>();
foreach (var file in args.Skip(1)) {
  var cache = GameCache.Open(file);
  using var stream = cache.OpenCacheRead();
  var tags = cache.TagCache.NonNull().ToArray();
  var scenario = tags.FirstOrDefault(t => t.Group.Tag.ToString() == "scnr");
  var globalsTag = tags.FirstOrDefault(t => t.Group.Tag.ToString() == "matg");
  if (scenario == null || globalsTag == null) { Console.WriteLine($"skip {Path.GetFileName(file)}: no scenario/globals"); continue; }
  var responses = new SortedDictionary<int, object>();
  int? Response(CachedTag tag) {
    if (tag == null) return null;
    if (!responses.ContainsKey(tag.Index)) {
      var drdf = cache.Deserialize<DamageResponseDefinition>(stream, tag);
      responses[tag.Index] = new {
        name = tag.Name,
        classes = drdf.Classes.Select(c => new {
          type = Convert.ToInt32(c.Type),
          flags = Convert.ToInt32(c.Flags),
          duration = c.DirectionalFlash.Duration,
          fadeFunction = Convert.ToInt32(c.DirectionalFlash.FadeFunction),
          size = c.DirectionalFlash.Size,
          innerScale = c.DirectionalFlash.InnerScale,
          outerScale = c.DirectionalFlash.OuterScale
        }).ToArray()
      };
    }
    return tag.Index;
  }
  var globals = cache.Deserialize<Globals>(stream, globalsTag);
  var defaultResponse = Response(globals.PlayerInformation.Single().DefaultDamageResponse);
  var effects = new SortedDictionary<int, object>();
  foreach (var tag in tags.Where(t => t.Group.Tag.ToString() == "jpt!")) {
    var jpt = cache.Deserialize<DamageEffect>(stream, tag);
    effects[tag.Index] = new { name = tag.Name, response = Response(jpt.DamageResponse) };
  }
  var sha = Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(file))).ToLowerInvariant();
  maps[sha] = new { scenario = scenario.Name, defaultResponse, damageEffects = effects, damageResponses = responses };
  Console.WriteLine($"{Path.GetFileName(file)}: {effects.Count} jpt!, {responses.Count} drdf");
}
File.WriteAllText(args[0], JsonSerializer.Serialize(new { maps }));
