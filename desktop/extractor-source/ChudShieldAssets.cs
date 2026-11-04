// SPDX-License-Identifier: GPL-3.0-or-later
// Halo 3 MCC unit CHUD shield meters, read from the installed map. For each
// biped's unit HUD interface (chdt), selects the widget
// whose bitmap widget draws chud_meter_shield from ShieldAmount, and exports that
// widget's bitmap widgets (render/animation/state data), the chad animations they
// reference, and the bitmaps they draw. Writes hud-shield.json beside scene.json.
// Consumer: desktop/web/slice/hud.js (shield flash and recent-damage meter).
using System.IO;
using System.Security.Cryptography;
using System.Text.Json;
using System.Windows.Media.Imaging;
using Reclaimer.Blam.Halo3;
using Reclaimer.Drawing;
using TagTool.Cache;
using TagTool.Tags.Definitions;
using CacheFactory = Reclaimer.Blam.Common.CacheFactory;

internal static class ChudShieldAssets
{
    public static object Export(string map, string output, string sourceMapHash, List<string> warnings)
    {
        var cache = GameCache.Open(map);
        if (cache.Platform != CachePlatform.MCC || cache.Version != CacheVersion.Halo3Retail)
            throw new InvalidDataException("Halo 3 MCC CHUD assets required.");
        using var stream = cache.OpenCacheRead();
        string S(TagTool.Common.StringId id) => cache.StringTable.GetString(id);
        object? Ref(CachedTag? t) => t == null ? null : new { tagIndex = t.Index, group = t.Group.Tag.ToString(), name = t.Name };
        // Unit HUD interfaces of every biped in the map (TagTool leaves the Halo 3
        // globals player representation block empty, so read the units themselves).
        var units = cache.TagCache.NonNull().Where(t => t.Group.Tag.ToString() == "bipd").SelectMany(tag =>
        {
            try { return (cache.Deserialize<Biped>(stream, tag).HudInterfaces ?? new()).Select(h => (unit: tag, hud: h.UnitHudInterface)).Where(x => x.hud != null).ToArray(); }
            catch (Exception e) { warnings.Add("HUD shield meter: " + tag.Name + ": " + e.Message); return Array.Empty<(CachedTag unit, CachedTag? hud)>(); }
        }).ToArray();
        if (units.Length == 0) throw new InvalidDataException("No biped names a unit HUD");

        bool DrawsShield(ChudDefinition.HudWidget.BitmapWidget b) => (b.RenderData ?? new()).Any(r =>
            r.ShaderType == ChudDefinition.HudWidgetBase.RenderDatum.ChudShaderType.MeterShield &&
            r.ExternalInput_H3MCC == ChudDefinition.HudWidgetBase.RenderDatum.ChudRenderExternalInput_H3MCC.ShieldAmount);

        var bitmapCache = CacheFactory.ReadCacheFile(map);
        var bitmaps = new Dictionary<int, object>();
        var files = new List<string>();
        object? Bitmap(CachedTag? t)
        {
            if (t == null) return null;
            if (bitmaps.TryGetValue(t.Index, out var known)) return known;
            var (meta, file) = WriteBitmap(bitmapCache, t, output);
            files.Add(file);
            return bitmaps[t.Index] = meta;
        }

        var animations = new Dictionary<string, object>();
        object? Animation(ChudDefinition.HudWidgetBase.AnimationDatum.ChudWidgetAnimationStruct a)
        {
            if (a.Animation == null) return null;
            var key = a.Animation.Index.ToString();
            if (!animations.ContainsKey(key))
            {
                var c = cache.Deserialize<ChudAnimationDefinition>(stream, a.Animation);
                object Scalars(List<ChudAnimationDefinition.ScalarBlock>? blocks) => (blocks ?? new()).Select(s => new
                {
                    keyframes = (s.Keyframes ?? new()).Select(k => new { timeOffset = k.TimeOffset, value = k.ScalarValue }).ToArray(),
                    function = Convert.ToHexString(s.DefaultFunction?.Data ?? Array.Empty<byte>())
                }).ToArray();
                animations[key] = new { tagIndex = a.Animation.Index, tag = a.Animation.Name, flags = c.Flags.ToString(),
                    runtimePeriodMsec = c.RuntimePeriodMsec, alpha = Scalars(c.Alpha), flash = Scalars(c.Flash) };
            }
            return new { animation = Ref(a.Animation), flags = a.Flags.ToString(), inputType = a.InputType.ToString() };
        }

        object Widget(ChudDefinition.HudWidget widget) => new
        {
            name = S(widget.Name),
            bitmaps = (widget.BitmapWidgets ?? new()).Select(b => new
            {
                name = S(b.Name), bitmap = Bitmap(b.Bitmap), sequence = (int)b.BitmapSequenceIndex,
                render = (b.RenderData ?? new()).Select(r => new
                {
                    shaderType = r.ShaderType.ToString(), externalInput = r.ExternalInput_H3MCC.ToString(), rangeInput = r.RangeInput_H3MCC.ToString(),
                    localScalars = new[] { r.LocalScalarA, r.LocalScalarB, r.LocalScalarC, r.LocalScalarD },
                    localColors = new[] { r.LocalColorA, r.LocalColorB, r.LocalColorC, r.LocalColorD }.Select(c => new[] { c.Alpha, c.Red, c.Green, c.Blue }).ToArray(),
                    outputScalars = new[] { r.OutputScalarA, r.OutputScalarB, r.OutputScalarC, r.OutputScalarD, r.OutputScalarE, r.OutputScalarF }.Select(o => o.ToString()).ToArray()
                }).ToArray(),
                animation = (b.AnimationData ?? new()).Select(a => new
                {
                    initializing = Animation(a.Initializing), active = Animation(a.Active), flashing = Animation(a.Flashing),
                    readying = Animation(a.Readying), unreadying = Animation(a.Unreadying), impulse = Animation(a.Impulse)
                }).ToArray(),
                state = JsonDocument.Parse(Newtonsoft.Json.JsonConvert.SerializeObject(b.StateData ?? new())).RootElement.Clone()
            }).ToArray()
        };

        // One entry per distinct unit HUD that draws a shield meter.
        var huds = new List<object>();
        foreach (var group in units.GroupBy(x => x.hud!.Index))
        {
            var hudTag = group.First().hud!;
            var hud = cache.Deserialize<ChudDefinition>(stream, hudTag);
            var widgets = (hud.HudWidgets ?? new()).Where(w => (w.BitmapWidgets ?? new()).Any(DrawsShield)).ToArray();
            if (widgets.Length == 0) continue;
            if (widgets.Length != 1) { warnings.Add("HUD shield meter: " + hudTag.Name + " has " + widgets.Length + " shield widgets"); continue; }
            huds.Add(new
            {
                hud = Ref(hudTag),
                units = group.Select(x => Ref(x.unit)).Distinct().ToArray(),
                widget = Widget(widgets[0])
            });
        }
        if (huds.Count == 0) throw new InvalidDataException("No player unit HUD draws a shield meter");

        var result = new
        {
            schema = "halo3-chud-shield/v2", sourceMapHash, huds, animations,
            limitations = "Cache-map CHUD data for player shield meter widgets only; placement uses the packaged HUD layout."
        };
        File.WriteAllText(Path.Combine(output, "hud-shield.json"), JsonSerializer.Serialize(result));
        return new { schema = "halo3-chud-shield/v2", url = "hud-shield.json", files = files.ToArray(), huds = huds.Count, animations = animations.Count };
    }

    // A CHUD bitmap through Reclaimer (same decode as ShieldImpactAssets: native RGBA of
    // mip 0), written as hud-bitmap-<tag index>.png. Shared by the CHUD exporters.
    internal static (object Meta, string File) WriteBitmap(Reclaimer.Blam.Common.ICacheFile bitmapCache, CachedTag tag, string output, object? sequences = null)
    {
        var source = bitmapCache.TagIndex.Single(x => x.Id == tag.Index && x.ClassCode == "bitm");
        var image = source.ReadMetadata<BitmapTag>().ToDds(0).ToBitmapSource();
        var file = "hud-bitmap-" + tag.Index + ".png";
        var encoder = new PngBitmapEncoder();
        encoder.Frames.Add(BitmapFrame.Create(image));
        var destination = Path.Combine(output, file);
        using (var png = File.Create(destination)) encoder.Save(png);
        return (new { tagIndex = tag.Index, tag = tag.Name, file, width = image.PixelWidth, height = image.PixelHeight,
            sha256 = Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(destination))).ToLowerInvariant(), sequences }, file);
    }
}
