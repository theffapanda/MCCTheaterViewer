// Installed-map regression; VendorDir is the packaged extractor dependency folder.
// Compare the extraction reader against TagTool's independent native part layout.
using System.IO;
using Reclaimer.Blam.Common;
using Reclaimer.Blam.Halo3;
using Reclaimer.Geometry;
using TagTool.Cache;
using TagTool.Tags.Definitions;

if (args.Length == 0) throw new ArgumentException("Pass one or more installed MCC Halo 3 .map files.");
foreach (var file in args)
{
    var cache = CacheFactory.ReadCacheFile(file);
    var bsp = cache.TagIndex.Single(t => t.ClassCode == "sbsp");
    var lighting = new BakedLighting(cache, bsp);
    var model = bsp.ReadMetadata<ScenarioStructureBspTag>().GetContent().EnumerateGroupHierarchy()
        .SelectMany(g => g.ChildObjects).Select(p => p.Object).OfType<Reclaimer.Geometry.Model>().Single();
    var native = GameCache.Open(file);
    using var input = native.OpenCacheRead();
    var tag = native.TagCache.NonNull().Single(t => t.Group.Tag.ToString() == "Lbsp" && t.Name == bsp.TagName);
    var geometry = native.Deserialize<ScenarioLightmapBspData>(input, tag).Geometry;
    int checkedParts = 0, hidden = 0, visibleGlow = 0;
    for (int mesh = 0; mesh < model.Meshes.Count; mesh++)
    {
        var source = model.Meshes[mesh];
        if (source == null) continue;
        if (source.Segments.Count != geometry.Meshes[mesh].Parts.Count) throw new Exception("Part count differs");
        for (int part = 0; part < source.Segments.Count; part++)
        {
            var segment = source.Segments[part];
            var expected = geometry.Meshes[mesh].Parts[part].TypeNew.ToString() == "LightmapOnly";
            if (lighting.IsLightmapOnly(mesh, part, segment) != expected) throw new Exception($"Visibility differs: {mesh}/{part}");
            checkedParts++;
            if (expected) hidden++;
            else if (segment.Material?.Name is "cit_beam" or "cit_beamb") visibleGlow++;
        }
    }
    if (Path.GetFileName(file).Equals("chill.map", StringComparison.OrdinalIgnoreCase) && (hidden != 10 || visibleGlow != 5))
        throw new Exception($"Narrows must hide 10 baking parts and retain 5 visible glow parts; got {hidden}/{visibleGlow}");
    Console.WriteLine($"PASS {Path.GetFileName(file)}: {checkedParts} native parts, {hidden} lightmap-only, {visibleGlow} visible beam parts");
}
