// Player support inputs from each installed map's actual representation tags.
// MCC fall delay: 3CFA24; TagTest: AFE298..AFE2F2. Both read bipd+3B4
// and multiply positive ScaleAirborneReactionTime by 0.18 seconds.
using System.Security.Cryptography;
using System.Text.Json;
using TagTool.Cache;
using TagTool.Tags.Definitions;

if (args.Length < 2) throw new ArgumentException("OUTPUT_JSON MAP...");
var collisionOutput = args.Length > 3 && args[1] == "--collision-out" ? args[2] : null;
var maps = new SortedDictionary<string, object>();
foreach (var file in args.Skip(collisionOutput == null ? 1 : 3)) {
    var cache = GameCache.Open(file);
    using var stream = cache.OpenCacheRead();
    var tags = cache.TagCache.NonNull().ToArray();
    var scenario = tags.FirstOrDefault(t => t.IsInGroup("scnr"));
    var globalsTag = tags.FirstOrDefault(t => t.IsInGroup("matg"));
    if (scenario == null || globalsTag == null) continue;
    var globals = cache.Deserialize<Globals>(stream, globalsTag);
    var representations = new SortedDictionary<string, object>();
    foreach (var rep in globals.PlayerRepresentation) {
        var name = cache.StringTable.GetString(rep.Name);
        if (!new[] { "chief_multiplayer", "elite_multiplayer", "masterchief", "dervish", "elite_coop3", "elite_coop4" }.Contains(name)) continue;
        var tag = rep.ThirdPersonUnit;
        if (tag == null) continue;
        if (!tag.IsInGroup("bipd")) throw new InvalidDataException(name + " is not a biped");
        var b = cache.Deserialize<Biped>(stream, tag);
        var ground = b.BipedGroundPhysics;
        if (!(b.Radius > 0) || !(ground.RuntimeMinimumNormalK > 0 && ground.RuntimeMinimumNormalK < 1)) throw new InvalidDataException("Invalid player physics");
        representations[name] = new { tagIndex = tag.Index, tagName = tag.Name, radius = b.Radius,
            minimumNormalZ = ground.RuntimeMinimumNormalK, airborneReactionScale = ground.ScaleAirborneReactionTime,
            jumpVelocity = b.JumpVelocity };
    }
    if (representations.Count == 0) continue;
    var sha = Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(file))).ToLowerInvariant();
    maps[sha] = new { scenario = scenario.Name, representations };
    if (collisionOutput != null && !scenario.Name.StartsWith("levels\\solo\\")) {
        var directory = Path.Combine(collisionOutput, sha);
        Directory.CreateDirectory(directory);
        var collision = CollisionExport.Write(cache, stream, scenario, directory);
        File.WriteAllText(Path.Combine(directory, "collision.json"), JsonSerializer.Serialize(new { mapHash = sha, scenario = scenario.Name, collision }));
    }
    Console.WriteLine($"{Path.GetFileName(file)}: {representations.Count} player grounding profiles");
}
File.WriteAllText(args[0], JsonSerializer.Serialize(new { schema = "halo3-player-grounding/v1",
    source = new { fields = "Globals.PlayerRepresentation[].ThirdPersonUnit: Biped.Radius, BipedGroundPhysics.RuntimeMinimumNormalK, ScaleAirborneReactionTime, JumpVelocity",
        dllSha256 = "b209d8454b12dc77e54ccd2c9924ec8d44b8619d21cf98e36ffaf601e67efb63",
        tagTestSha256 = "59a78f2c96034d7ceb5d710505b2b36813aa141fc81a083e3f952973dbce4602" }, maps }));
