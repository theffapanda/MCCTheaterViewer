// SPDX-License-Identifier: GPL-3.0-or-later
// Halo 3 MCC definitions for the native film executor (story #1, slice 1).
// Written into weapon-state.json as `nativeFilm` so no new scene file name is
// needed (LocalScenes.SafeAsset rejects a prepared scene with an unknown file).
// Consumed by desktop/web/slice/native-film-definitions.js, which builds the
// `definitions` bundle createNativeFilmState (slice/native-film-state.js) reads.
// Every value is read from the opened cache map; nothing is keyed by map.
//
// Native readers (retail halo3.dll b209d845):
//  * unit update 0x18034ED00: definition = tag table[object word +0] (0x18034ED66..7D);
//    0x18034EEF8 tests definition +0xF8 bit 8 (exported as weapon-state `units[tag].flags`,
//    WeaponFireAssets.ReadUnits). The unit's animation graph is its object model's
//    animation (hlmt), the graph the unit's animation manager binds (22D658 / 26DB70).
//  * accepted zoom 0x18034F3D0 / 0x180352BEC: weapon magnification levels/range and
//    zoom in/out sounds; binocular route: globals player representation zoom sounds and
//    player information binocular zoom count/range (representation 0x1800E5ECC).
using System.IO;
using System.Text.Json;
using TagTool.Cache;
using TagTool.Tags.Definitions;

internal static class NativeFilmDefinitionAssets
{
    static object? Member(object? o, string name) => o?.GetType().GetField(name)?.GetValue(o) ?? o?.GetType().GetProperty(name)?.GetValue(o);
    static bool IsUnit(CachedTag t) => new[] { t.Group.Tag, t.Group.ParentTag, t.Group.GrandParentTag }.Any(g => g.ToString() == "unit");

    // Unit tag -> model -> animation graph. Graphs are queued for the shared graph export.
    public static Dictionary<string, object> Units(GameCache cache, Stream stream, Func<CachedTag?, object?> reference, Action<CachedTag> queueGraph, List<string> warnings)
    {
        var units = new Dictionary<string, object>();
        foreach (var tag in cache.TagCache.NonNull().Where(IsUnit))
        {
            try
            {
                var model = Member(cache.Deserialize(stream, tag), "Model") as CachedTag;
                CachedTag? graph = null;
                Model? hlmt = model != null ? cache.Deserialize<Model>(stream, model) : null;
                graph = hlmt?.Animation;
                if (graph != null) queueGraph(graph);
                // Instant damage responses (damage section +0x10, stride 0x88): 0x1803743F0 copies
                // response flags (+8) bits 1..4 into object +0x15 bits 0..3; bit 4 is object
                // +0x14 bit 11, which 0x18034EF25 tests before the weapon actions.
                var damageSections = (hlmt?.NewDamageInfo?.FirstOrDefault()?.DamageSections ?? new()).Select((s, i) => new
                {
                    index = i, name = cache.StringTable.GetString(s.Name),
                    instantResponses = (s.InstantResponses ?? new()).Select(r => new { responseType = Convert.ToInt32(r.ResponseType), flags = Convert.ToInt32(r.Flags) }).ToArray()
                }).ToArray();
                // Graph bind 0x18022D750 (from object_new 0x180342274): skeleton vs render model nodes.
                int? renderNodeCount = hlmt?.RenderModel != null ? cache.Deserialize<RenderModel>(stream, hlmt.RenderModel).Nodes?.Count : null;
                units[tag.Index.ToString()] = new { tagIndex = tag.Index, tag = tag.Name, group = tag.Group.Tag.ToString(), model = reference(model), animationGraph = reference(graph), renderModel = reference(hlmt?.RenderModel), renderNodeCount, damageSections };
            }
            catch (Exception e) { warnings.Add("NativeFilm unit " + tag.Name + ": " + e.Message); }
        }
        return units;
    }

    // object_new 0x180341AE8 gives an object with a model animation graph its own graph
    // manager (22D658 / 22D750). 0x18036A168 writes weapon +0x17C only after that manager
    // accepts the state's action (0x18036A200 skips the write without one), so a weapon whose
    // model has no graph keeps its constructor state.
    public static object ObjectGraph(GameCache cache, Stream stream, CachedTag? model, Func<CachedTag?, object?> reference, Action<CachedTag> queueGraph)
    {
        var hlmt = model != null ? cache.Deserialize<Model>(stream, model) : null;
        if (hlmt?.Animation != null) queueGraph(hlmt.Animation);
        // Graph bind 0x18022D750: skeleton vs render model nodes, as for units.
        int? renderNodeCount = hlmt?.RenderModel != null ? cache.Deserialize<RenderModel>(stream, hlmt.RenderModel).Nodes?.Count : null;
        return new { model = reference(model), animationGraph = reference(hlmt?.Animation), renderModel = reference(hlmt?.RenderModel), renderNodeCount };
    }

    public static object WeaponZoom(Weapon w, Func<CachedTag?, object?> reference) => new
    {
        levels = w.MagnificationLevels, range = new[] { w.MagnificationRange.Lower, w.MagnificationRange.Upper },
        zoomTimeSeconds = w.WeaponZoomTime, inSound = reference(w.ZoomInSound), outSound = reference(w.ZoomOutSound)
    };

    public static object Globals(GameCache cache, Stream stream, Func<CachedTag?, object?> reference, List<string> warnings)
    {
        var tag = cache.TagCache.NonNull().FirstOrDefault(t => t.Group.Tag.ToString() == "matg");
        if (tag == null) { warnings.Add("NativeFilm globals: no matg tag"); return new { source = "unavailable" }; }
        var g = cache.Deserialize<Globals>(stream, tag);
        var representations = (g.PlayerRepresentation ?? new()).Select((r, i) => new { index = i, flags = r.Flags, binocularIn = reference(r.BinocularsZoomInSound), binocularOut = reference(r.BinocularsZoomOutSound) }).ToArray();
        var information = (g.PlayerInformation ?? new()).Select((p, i) => new { index = i, binocularLevels = p.BinocularsZoomCount, binocularRange = new[] { p.BinocularZoomRange.Lower, p.BinocularZoomRange.Upper } }).ToArray();
        if (representations.Length == 0) warnings.Add("NativeFilm globals: matg player representation block empty in TagTool");
        return new { source = "matg", tag = reference(tag), representations, playerInformation = information };
    }

    // Content identity for a graph export (sha256 of its UTF-8 JSON without this field).
    public static string Sha256(object value) => Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(value))).ToLowerInvariant();
}
