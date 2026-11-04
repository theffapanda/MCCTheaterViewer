// SPDX-License-Identifier: GPL-3.0-or-later
// Halo 3 MCC multiplayer color palettes, read from the installed map: the globals
// tag's multiplayer globals (mulg) universal TeamColors and the globals PlayerColors.
// Writes mp-palette.json beside scene.json.
// Consumer: desktop/web/slice/objective-assets.js (King of the Hill hill color).
using System.IO;
using System.Text.Json;
using TagTool.Cache;
using TagTool.Tags.Definitions;

internal static class MultiplayerPaletteAssets
{
    public static object Export(string map, string output, string sourceMapHash, List<string> warnings)
    {
        var cache = GameCache.Open(map);
        if (cache.Platform != CachePlatform.MCC || cache.Version != CacheVersion.Halo3Retail)
            throw new InvalidDataException("Halo 3 MCC multiplayer palette required.");
        using var stream = cache.OpenCacheRead();
        var globalsTag = cache.TagCache.NonNull().Single(t => t.Group.Tag.ToString() == "matg");
        var globals = cache.Deserialize<Globals>(stream, globalsTag);
        // The globals tag names its multiplayer globals; TagTool keeps the reference under
        // either field depending on build, so use whichever this map populates.
        var mulgTag = new[] { globals.MultiplayerGlobals, globals.MultiplayerGlobalsMCC }.Where(t => t?.Group.Tag.ToString() == "mulg").Distinct().ToArray();
        if (mulgTag.Length != 1) throw new InvalidDataException("Globals name " + mulgTag.Length + " multiplayer globals");
        var mulg = cache.Deserialize<MultiplayerGlobals>(stream, mulgTag[0]);
        float[] Rgb(TagTool.Common.RealRgbColor c) => new[] { c.Red, c.Green, c.Blue };
        var universal = mulg.Universal?.Count == 1 ? mulg.Universal[0] : throw new InvalidDataException("Multiplayer globals universal block missing");
        var result = new
        {
            schema = "halo3-mp-palette/v1", sourceMapHash,
            sourceTags = new { multiplayerGlobals = mulgTag[0]!.Index, globals = globalsTag.Index },
            teamColors = (universal.TeamColors ?? new()).Select(c => Rgb(c.Color)).ToArray(),
            playerColors = (globals.PlayerColors ?? new()).Select(c => Rgb(c.Color)).ToArray()
        };
        File.WriteAllText(Path.Combine(output, "mp-palette.json"), JsonSerializer.Serialize(result));
        return new { schema = "halo3-mp-palette/v1", url = "mp-palette.json", teamColors = result.teamColors.Length, playerColors = result.playerColors.Length };
    }
}
