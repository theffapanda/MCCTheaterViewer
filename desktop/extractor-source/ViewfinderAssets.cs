// SPDX-License-Identifier: GPL-3.0-or-later
// Halo 3 MCC first-person weapon viewfinders, read from the installed map. For every
// weapon's first-person render model, each material whose render method binds a
// texture to an extern camera (TagTool ExternTextureMode other than UseBitmapAsNormal)
// is exported with its template, blend mode, extern textures and native argument table
// (MaterialLighting.Extract). Writes viewfinders.json beside scene.json.
// Consumer: desktop/web/slice/preview.js (weapon-viewfinder.js scope material).
using System.IO;
using System.Text.Json;
using TagTool.Cache;
using TagTool.Tags.Definitions;
using CacheFactory = Reclaimer.Blam.Common.CacheFactory;

internal static class ViewfinderAssets
{
    public static object Export(string map, string output, string sourceMapHash, List<string> warnings)
    {
        var cache = GameCache.Open(map);
        if (cache.Platform != CachePlatform.MCC || cache.Version != CacheVersion.Halo3Retail)
            throw new InvalidDataException("Halo 3 MCC viewfinder assets required.");
        using var stream = cache.OpenCacheRead();
        string S(TagTool.Common.StringId id) => cache.StringTable.GetString(id);
        var materialCache = CacheFactory.ReadCacheFile(map);

        var shaders = new Dictionary<int, object?>();
        object? Viewfinder(CachedTag tag)
        {
            if (shaders.TryGetValue(tag.Index, out var known)) return known;
            object? result = null;
            if (cache.Deserialize(stream, tag) is RenderMethod method && method.ShaderProperties?.Count == 1)
            {
                var property = method.ShaderProperties[0];
                var externs = (property.TextureConstants ?? new()).Select((t, i) => (t, i))
                    .Where(x => x.t.ExternTextureMode != RenderMethod.RenderMethodPostprocessBlock.TextureConstant.RenderMethodExternTextureMode.UseBitmapAsNormal).ToArray();
                if (externs.Length > 0)
                {
                    var template = cache.Deserialize<RenderMethodTemplate>(stream, property.Template);
                    object? parameters = null;
                    try { parameters = MaterialLighting.Extract(materialCache, tag.Index); }
                    catch (Exception e) { warnings.Add("Viewfinder parameters " + tag.Name + ": " + e.Message); }
                    result = new
                    {
                        tagIndex = tag.Index, tag = tag.Name, group = tag.Group.Tag.ToString(), template = property.Template?.Name,
                        blendMode = property.BlendMode.ToString(), blendModeValue = Convert.ToInt32(property.BlendMode),
                        externTextures = externs.Select(x => new
                        {
                            usage = x.i < (template.TextureParameterNames?.Count ?? 0) ? S(template.TextureParameterNames![x.i].Name) : null,
                            mode = x.t.ExternTextureMode.ToString(), modeValue = (int)x.t.ExternTextureMode
                        }).ToArray(),
                        parameters
                    };
                }
            }
            return shaders[tag.Index] = result;
        }

        var models = new Dictionary<string, object>();
        foreach (var tag in cache.TagCache.NonNull().Where(t => t.Group.Tag.ToString() == "weap"))
        {
            try
            {
                foreach (var block in cache.Deserialize<Weapon>(stream, tag).FirstPerson ?? new())
                {
                    var modelTag = block.FirstPersonModel;
                    if (modelTag == null || models.ContainsKey(modelTag.Index.ToString())) continue;
                    var render = cache.Deserialize<RenderModel>(stream, modelTag);
                    var viewfinders = (render.Materials ?? new()).Select(m => m.RenderMethod).Where(m => m != null && Viewfinder(m) != null).Select(m => m!.Name).Distinct().ToArray();
                    models[modelTag.Index.ToString()] = new { tagIndex = modelTag.Index, tag = modelTag.Name, weapon = tag.Name, shaders = viewfinders };
                }
            }
            catch (Exception e) { warnings.Add("Viewfinder " + tag.Name + ": " + e.Message); }
        }

        var exported = shaders.Where(p => p.Value != null).ToDictionary(p => p.Key.ToString(), p => p.Value);
        var result = new
        {
            schema = "halo3-weapon-viewfinders/v1", sourceMapHash, models, shaders = exported,
            limitations = "Cache-map render method data for first-person weapon materials that bind an extern camera texture."
        };
        File.WriteAllText(Path.Combine(output, "viewfinders.json"), JsonSerializer.Serialize(result));
        return new { schema = "halo3-weapon-viewfinders/v1", url = "viewfinders.json", models = models.Count, shaders = exported.Count };
    }
}
