using System.Security.Cryptography;
using System.Text.Json;
using TagTool.Cache;
using TagTool.Common;
using TagTool.Tags.Definitions;

if (args.Length != 2) throw new ArgumentException("Usage: armor-metadata-exporter MAP_FILE OUTPUT_JSON");
var mapFile = Path.GetFullPath(args[0]);
var outputFile = Path.GetFullPath(args[1]);
using var input = File.OpenRead(mapFile);
var mapHash = Convert.ToHexString(SHA256.HashData(input)).ToLowerInvariant();
input.Position = 0;

var cache = GameCache.Open(mapFile);
if (cache.Platform != CachePlatform.MCC || cache.Version != CacheVersion.Halo3Retail)
    throw new InvalidDataException("MCC Halo 3 map required");
using var stream = cache.OpenCacheRead();
var mulgTag = cache.TagCache.NonNull().Single(t => t.Group.Tag.ToString() == "mulg");
var matgTag = cache.TagCache.NonNull().Single(t => t.Group.Tag.ToString() == "matg");
var multiplayer = cache.Deserialize<MultiplayerGlobals>(stream, mulgTag);
var globals = cache.Deserialize<Globals>(stream, matgTag);
var universal = multiplayer.Universal.Single();
string Name(StringId id) => cache.StringTable.GetString(id) ?? throw new InvalidDataException("Unresolved customization StringId");
float[] Rgb(RealRgbColor value) => [value.Red, value.Green, value.Blue];
if (universal.TeamColors is null || globals.PlayerColors is null || universal.CustomizableCharacters is null)
    throw new InvalidDataException("Authored armor palette or customization regions unavailable");
var characters = universal.CustomizableCharacters.Select((character, model) => new {
    model,
    name = Name(character.CharacterName),
    regions = character.Regions.Select((region, selector) => new {
        selector,
        name = Name(region.Name),
        permutations = region.Permutations.Select(permutation => new {
            name = Name(permutation.Name),
            variants = permutation.Variant.Select(variant => new {
                region = Name(variant.Region), permutation = Name(variant.Permutation)
            }).ToArray()
        }).ToArray()
    }).ToArray()
}).ToArray();
if (characters.Length != 2 || characters.Any(c => c.regions.Length != 8))
    throw new InvalidDataException("Unexpected Spartan/Elite customization region layout");
var payload = new {
    schema = "halo3-armor-customization/v1",
    sourceMapHash = mapHash,
    sourceFile = Path.GetFileName(mapFile),
    sourceTags = new { multiplayerGlobals = mulgTag.Index, globals = matgTag.Index },
    teamColors = universal.TeamColors.Select(c => Rgb(c.Color)).ToArray(),
    playerColors = globals.PlayerColors.Select(c => Rgb(c.Color)).ToArray(),
    characters
};
Directory.CreateDirectory(Path.GetDirectoryName(outputFile)!);
File.WriteAllText(outputFile, JsonSerializer.Serialize(payload, new JsonSerializerOptions { WriteIndented = true }));
Console.WriteLine($"Exported {characters.Sum(c => c.regions.Sum(r => r.permutations.Length))} armor selections and {payload.playerColors.Length} player colors for {mapHash}");
