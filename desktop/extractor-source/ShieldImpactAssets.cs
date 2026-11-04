// SPDX-License-Identifier: GPL-3.0-or-later
// Halo 3 `shit` tag layout (164 bytes), checked against installed MCC maps and
// TagTool's versioned ShieldImpact.H3ValuesBlock. No cross-map material fallback.
using System.Security.Cryptography;
using System.IO;
using System.Text.Json;
using System.Windows.Media.Imaging;
using Reclaimer.Blam.Common;
using Reclaimer.Blam.Halo3;
using Reclaimer.Drawing;
using Reclaimer.IO;

internal static class ShieldImpactAssets
{
    public static void Export(string mapPath, string outputPath)
    {
        Directory.CreateDirectory(outputPath);
        using var source = new FileStream(mapPath, FileMode.Open, FileAccess.Read, FileShare.Read);
        var mapHash = Convert.ToHexString(SHA256.HashData(source)).ToLowerInvariant();
        var cache = CacheFactory.ReadCacheFile(mapPath);
        var noises = new Dictionary<int, object>();
        foreach (var name in new[] {
            "levels\\shared\\bitmaps\\test_maps\\cloud_1",
            "levels\\shared\\bitmaps\\test_maps\\cloud_2"
        })
        {
            var tag = cache.TagIndex.Single(t => t.ClassCode == "bitm" && t.TagName == name);
            var file = $"shield-noise-{tag.Id}.png";
            var bitmap = tag.ReadMetadata<BitmapTag>();
            var encoder = new PngBitmapEncoder();
            encoder.Frames.Add(BitmapFrame.Create(bitmap.ToDds(0).ToBitmapSource()));
            var destination = Path.Combine(outputPath, file);
            using (var stream = File.Create(destination)) encoder.Save(stream);
            // The PNG holds the stored texels; `view` is the shader view halo3.dll
            // 1802A233C creates for this format/curve (sRGB decode on sample or not).
            var view = NativeLightingAssets.NativeBitmapView(bitmap);
            noises[tag.Id] = new { tagIndex = tag.Id, tag = tag.TagName, file,
                sha256 = Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(destination))).ToLowerInvariant(),
                formatValue = view["formatValue"], curveValue = view["curveValue"], view = view["view"] };
        }

        // The Spartan CHUD's shield flash uses its own authored `bitm` tag.
        // Export native RGBA; its cyan color and alpha are both significant.
        object? hudFlash = null;
        var hudTag = cache.TagIndex.FirstOrDefault(t => t.ClassCode == "bitm" && t.TagName == "ui\\chud\\bitmaps\\shield_flash_bleed");
        if (hudTag is not null)
        {
            const string file = "hud-shield_flash_bleed-native.png";
            var encoder = new PngBitmapEncoder();
            encoder.Frames.Add(BitmapFrame.Create(hudTag.ReadMetadata<BitmapTag>().ToDds(0).ToBitmapSource()));
            var destination = Path.Combine(outputPath, file);
            using (var stream = File.Create(destination)) encoder.Save(stream);
            hudFlash = new { tagIndex = hudTag.Id, tag = hudTag.TagName, file,
                sha256 = Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(destination))).ToLowerInvariant() };
        }

        // `chud_meter_shield` reads the Spartan meter bitmap's alpha and
        // green channels. Preserve the native RGBA image for HUD playback.
        var meterTag = cache.TagIndex.FirstOrDefault(t => t.ClassCode == "bitm" && t.TagName == "ui\\chud\\bitmaps\\shield_meter");
        if (meterTag is not null)
        {
            const string file = "hud-shield_meter-native.png";
            var encoder = new PngBitmapEncoder();
            encoder.Frames.Add(BitmapFrame.Create(meterTag.ReadMetadata<BitmapTag>().ToDds(0).ToBitmapSource()));
            using var stream = File.Create(Path.Combine(outputPath, file));
            encoder.Save(stream);
        }

        var settings = cache.TagIndex.Where(t => t.ClassCode == "shit" && t.TagName.StartsWith("globals\\"))
            .Select(tag => {
                var value = tag.ReadMetadata<Halo3ShieldImpact>();
                if (!value.Noise1.IsValid || !value.Noise2.IsValid ||
                    !noises.ContainsKey(value.Noise1.TagId) || !noises.ContainsKey(value.Noise2.TagId))
                    throw new InvalidDataException("Shield noise reference is missing from the authored map");
                return new {
                    tagIndex = tag.Id, tag = tag.TagName,
                    noise1 = noises[value.Noise1.TagId], noise2 = noises[value.Noise2.TagId],
                    extrusion = value.Extrusion, textureScale = value.TextureScale, scrollSpeed = value.ScrollSpeed,
                    plasma1 = new[] { value.PlasmaSharpness1, value.PlasmaScale1, value.PlasmaThreshold1 },
                    plasma2 = new[] { value.PlasmaSharpness2, value.PlasmaScale2, value.PlasmaThreshold2 },
                    overshield1 = new[] { value.Over1R, value.Over1G, value.Over1B, value.Over1I },
                    overshield2 = new[] { value.Over2R, value.Over2G, value.Over2B, value.Over2I },
                    overshieldAmbient = new[] { value.OverAR, value.OverAG, value.OverAB, value.OverAI },
                    impact1 = new[] { value.Impact1R, value.Impact1G, value.Impact1B, value.Impact1I },
                    impact2 = new[] { value.Impact2R, value.Impact2G, value.Impact2B, value.Impact2I },
                    impactAmbient = new[] { value.ImpactAR, value.ImpactAG, value.ImpactAB, value.ImpactAI }
                };
            }).ToArray();
        const string defaultShield = "globals\\global_shield_impact_settings";
        if (!settings.Any(t => t.tag == defaultShield))
            throw new InvalidDataException("Global shield impact settings are absent from the authored map");
        // H3 `hlmt` (model) binds a separate effect for the first-person body.
        // Keep the binding in the exported profile so playback never guesses
        // that the global third-person shield material applies to the hands.
        var models = cache.TagIndex.Where(t => t.ClassCode == "hlmt")
            .Select(tag => (tag, references: tag.ReadMetadata<Halo3ModelShieldReferences>()))
            .Where(item => item.references.ThirdPerson.IsValid || item.references.FirstPerson.IsValid)
            .Select(item => new {
                tagIndex = item.tag.Id, tag = item.tag.TagName,
                thirdPerson = item.references.ThirdPerson.IsValid ? item.references.ThirdPerson.Tag.TagName : null,
                firstPerson = item.references.FirstPerson.IsValid ? item.references.FirstPerson.Tag.TagName : null
            }).ToArray();
        var profile = new {
            schema = "halo3-native-shields/v1", map = Path.GetFullPath(mapPath).Replace('\\', '/'),
            sha256 = mapHash, defaultShield, shields = settings, models, hudFlash
        };
        File.WriteAllText(Path.Combine(outputPath, "shield-assets-" + Path.GetFileNameWithoutExtension(mapPath) + ".json"),
            JsonSerializer.Serialize(profile, new JsonSerializerOptions { WriteIndented = true }));
    }
}

// TagTool's Halo 3 Model layout: 392 bytes, two shield-impact references at
// offsets 360 and 376. Checked against installed Icebox `hlmt` tag metadata.
[FixedSize(392)] internal sealed class Halo3ModelShieldReferences
{
    [Offset(360)] public TagReference ThirdPerson { get; set; }
    [Offset(376)] public TagReference FirstPerson { get; set; }
}

[FixedSize(164)] internal sealed class Halo3ShieldImpact
{
    [Offset(0)] public TagReference Noise1 { get; set; }
    [Offset(16)] public TagReference Noise2 { get; set; }
    [Offset(32)] public float Extrusion { get; set; }
    [Offset(36)] public float TextureScale { get; set; }
    [Offset(40)] public float ScrollSpeed { get; set; }
    [Offset(44)] public float PlasmaSharpness1 { get; set; }
    [Offset(48)] public float PlasmaScale1 { get; set; }
    [Offset(52)] public float PlasmaThreshold1 { get; set; }
    [Offset(56)] public float PlasmaSharpness2 { get; set; }
    [Offset(60)] public float PlasmaScale2 { get; set; }
    [Offset(64)] public float PlasmaThreshold2 { get; set; }
    [Offset(68)] public float Over1R { get; set; }
    [Offset(72)] public float Over1G { get; set; }
    [Offset(76)] public float Over1B { get; set; }
    [Offset(80)] public float Over1I { get; set; }
    [Offset(84)] public float Over2R { get; set; }
    [Offset(88)] public float Over2G { get; set; }
    [Offset(92)] public float Over2B { get; set; }
    [Offset(96)] public float Over2I { get; set; }
    [Offset(100)] public float OverAR { get; set; }
    [Offset(104)] public float OverAG { get; set; }
    [Offset(108)] public float OverAB { get; set; }
    [Offset(112)] public float OverAI { get; set; }
    [Offset(116)] public float Impact1R { get; set; }
    [Offset(120)] public float Impact1G { get; set; }
    [Offset(124)] public float Impact1B { get; set; }
    [Offset(128)] public float Impact1I { get; set; }
    [Offset(132)] public float Impact2R { get; set; }
    [Offset(136)] public float Impact2G { get; set; }
    [Offset(140)] public float Impact2B { get; set; }
    [Offset(144)] public float Impact2I { get; set; }
    [Offset(148)] public float ImpactAR { get; set; }
    [Offset(152)] public float ImpactAG { get; set; }
    [Offset(156)] public float ImpactAB { get; set; }
    [Offset(160)] public float ImpactAI { get; set; }
}
