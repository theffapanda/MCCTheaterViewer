// SPDX-License-Identifier: GPL-3.0-or-later
// Usage: EquipmentPresentationExporter OUTPUT_DIR MAP...
// Per map: cached eqip object functions and, for models with an animation graph,
// the rigid/skin node bindings plus decoded "emitting"/"idle" clips. Equipment
// init 0x1803833A4 and update 0x18038366E select only these two labels (string
// ids 0x2A1/0xC); "deploy" is never referenced by equipment code.
using System.IO;
using System.Security.Cryptography;
using System.Text.Json;
using TagTool.Cache;
using TagTool.Tags.Definitions;

var output = Path.GetFullPath(args[0]);
Directory.CreateDirectory(output);
foreach (var map in args[1..])
{
    string hash; using (var file = File.OpenRead(map)) hash = Convert.ToHexString(SHA256.HashData(file)).ToLowerInvariant();
    var cache = GameCache.Open(map);
    using var stream = cache.OpenCacheRead();
    var geometryCache = Reclaimer.Blam.Common.CacheFactory.ReadCacheFile(map);
    var definitions = new Dictionary<string, object>();
    var warnings = new List<string>();
    foreach (var tag in cache.TagCache.NonNull().Where(t => t.Group.Tag.ToString() == "eqip"))
    {
        var definition = cache.Deserialize<Equipment>(stream, tag);
        // Packaging rewrites source function data, so the cache is authoritative. Shape is
        // the one slice/native-object-functions.js reads: string ids keep their native value
        // (lookup 0x1803463B0 compares ids), flags {value}, function data base64.
        var functions = definition.Functions.Select(f => f.GetType().GetFields().ToDictionary(x => x.Name, x => { var v = x.GetValue(f); return v switch { TagTool.Common.StringId s => (object?)new { text = cache.StringTable.GetString(s), value = s.Value }, TagTool.Tags.TagFunction t => new { Data = new { base64 = Convert.ToBase64String(t.Data ?? Array.Empty<byte>()) } }, Enum e => new { value = Convert.ToInt64(e) }, _ => v is float || v is int || v is short || v is byte || v is uint ? v : v?.ToString() }; })).ToArray();
        object? animation = null; string? animationError = null;
        if (definition.Model != null)
        {
            var model = cache.Deserialize<Model>(stream, definition.Model);
            if (model.Animation != null)
            {
                try { animation = MachineAssets.Export(cache, stream, geometryCache, definition.Model, new[] { "emitting", "idle" }); }
                catch (Exception e) { animationError = e.Message; warnings.Add(tag.Name + ": " + e.Message); }
            }
        }
        definitions[tag.Name] = new { tagIndex = tag.Index, functions, animation, animationError };
    }
    var result = new { schema = "halo3-equipment-presentation/v1", sourceMapHash = hash, map = Path.GetFileNameWithoutExtension(map), definitions, warnings };
    File.WriteAllText(Path.Combine(output, hash[..12] + ".json"), JsonSerializer.Serialize(result));
    Console.WriteLine($"{Path.GetFileName(map)} {definitions.Count} eqip, {warnings.Count} warnings");
}
