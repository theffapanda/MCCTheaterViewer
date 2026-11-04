// SPDX-License-Identifier: GPL-3.0-or-later
// Halo 3 MCC equipment HUD, read from the installed map: every equipment tag's
// charges and CHUD interface (chdt), that chdt's widgets (placement, bitmap widget
// sequence and placement) and the bitmaps they draw with their sprite sequences.
// Writes hud-equipment.json beside scene.json.
// Consumer: desktop/web/slice/equipment-hud.js.
using System.IO;
using System.Text.Json;
using TagTool.Cache;
using TagTool.Tags.Definitions;
using CacheFactory = Reclaimer.Blam.Common.CacheFactory;

internal static class ChudEquipmentAssets
{
    public static object Export(string map, string output, string sourceMapHash, List<string> warnings)
    {
        var cache = GameCache.Open(map);
        if (cache.Platform != CachePlatform.MCC || cache.Version != CacheVersion.Halo3Retail)
            throw new InvalidDataException("Halo 3 MCC CHUD assets required.");
        using var stream = cache.OpenCacheRead();
        string S(TagTool.Common.StringId id) => cache.StringTable.GetString(id);
        object? Ref(CachedTag? t) => t == null ? null : new { tagIndex = t.Index, group = t.Group.Tag.ToString(), name = t.Name };
        object Placement(ChudDefinition.HudWidgetBase.PlacementDatum p) => new
        {
            anchor = p.Anchor.ToString(), origin = new[] { p.Origin.X, p.Origin.Y }, offset = new[] { p.Offset.X, p.Offset.Y }, scale = new[] { p.Scale.X, p.Scale.Y }
        };

        var bitmapCache = CacheFactory.ReadCacheFile(map);
        var bitmaps = new Dictionary<int, object>();
        var files = new List<string>();
        object? Bitmap(CachedTag? t)
        {
            if (t == null) return null;
            if (bitmaps.TryGetValue(t.Index, out var known)) return known;
            var sequences = (cache.Deserialize<Bitmap>(stream, t).Sequences ?? new()).Select(s => new
            {
                name = s.Name,
                sprites = (s.Sprites ?? new()).Select(p => new { bitmapIndex = p.BitmapIndex, left = p.Left, right = p.Right, top = p.Top, bottom = p.Bottom,
                    registrationPoint = new[] { p.RegistrationPoint.X, p.RegistrationPoint.Y } }).ToArray()
            }).ToArray();
            var (meta, file) = ChudShieldAssets.WriteBitmap(bitmapCache, t, output, sequences);
            files.Add(file);
            return bitmaps[t.Index] = meta;
        }

        var huds = new Dictionary<string, object>();
        var equipment = new Dictionary<string, object>();
        var hudOffsets = new HashSet<int>();
        foreach (var tag in cache.TagCache.NonNull().Where(t => t.Group.Tag.ToString() == "eqip"))
        {
            try
            {
                var e = cache.Deserialize<Equipment>(stream, tag);
                // TagTool deserializes no chdt reference for Halo 3 equipment. Read the raw
                // definition instead: the HUD is the one 16-byte tag reference of class chdt.
                var references = ChdtReferences(bitmapCache, tag.Index);
                if (references.Count > 1) warnings.Add("HUD equipment: " + tag.Name + " has " + references.Count + " chdt references");
                var hudTag = references.Count == 1 ? cache.TagCache.GetTag(references[0].TagIndex) : null;
                if (references.Count == 1) hudOffsets.Add(references[0].Offset);
                equipment[tag.Index.ToString()] = new { tagIndex = tag.Index, tag = tag.Name, charges = e.Charges, hud = Ref(hudTag), hudOffset = references.Count == 1 ? references[0].Offset : (int?)null };
                if (hudTag == null || huds.ContainsKey(hudTag.Index.ToString())) continue;
                var hud = cache.Deserialize<ChudDefinition>(stream, hudTag);
                huds[hudTag.Index.ToString()] = new
                {
                    tagIndex = hudTag.Index, tag = hudTag.Name,
                    widgets = (hud.HudWidgets ?? new()).Select(w => new
                    {
                        name = S(w.Name), placement = (w.PlacementData ?? new()).Select(Placement).ToArray(),
                        bitmaps = (w.BitmapWidgets ?? new()).Select(b => new
                        {
                            name = S(b.Name), bitmap = Bitmap(b.Bitmap), sequence = (int)b.BitmapSequenceIndex,
                            placement = (b.PlacementData ?? new()).Select(Placement).ToArray()
                        }).ToArray()
                    }).ToArray()
                };
            }
            catch (Exception ex) { warnings.Add("HUD equipment: " + tag.Name + ": " + ex.Message); }
        }
        if (equipment.Count == 0) throw new InvalidDataException("No equipment tags in this map");
        // Every equipment definition places its HUD reference at the same field offset.
        if (hudOffsets.Count > 1) throw new InvalidDataException("Equipment chdt references at inconsistent offsets: " + string.Join(",", hudOffsets));

        var result = new
        {
            schema = "halo3-chud-equipment/v1", sourceMapHash, hudReferenceOffset = hudOffsets.Count == 1 ? hudOffsets.First() : (int?)null, equipment, huds,
            limitations = "Cache-map equipment charges, CHUD interfaces, widget placement and sprite sequences. HUD anchor offsets and color come from the packaged HUD profile."
        };
        File.WriteAllText(Path.Combine(output, "hud-equipment.json"), JsonSerializer.Serialize(result));
        return new { schema = "halo3-chud-equipment/v1", url = "hud-equipment.json", files = files.ToArray(), equipment = equipment.Count, huds = huds.Count };
    }

    // Halo 3 cache tag reference: class fourcc (int32), 8 bytes, tag id (int32, index in
    // the low 16 bits). Scans the definition's first 0x400 bytes for chdt references that
    // resolve to a chdt tag of this map.
    private static List<(int Offset, int TagIndex)> ChdtReferences(Reclaimer.Blam.Common.ICacheFile cache, int tagIndex)
    {
        const int chdt = 0x63686474, length = 0x400;
        var item = cache.TagIndex[tagIndex];
        using var reader = CacheFactory.CreateReader(cache, cache.DefaultAddressTranslator);
        reader.Seek(item.MetaPointer.Address, SeekOrigin.Begin);
        var bytes = reader.ReadBytes(length);
        var found = new List<(int, int)>();
        for (var offset = 0; offset + 16 <= bytes.Length; offset += 4)
        {
            if (BitConverter.ToInt32(bytes, offset) != chdt) continue;
            var id = (short)(BitConverter.ToInt32(bytes, offset + 12) & 0xFFFF);
            if (id >= 0 && id < cache.TagIndex.TagCount && cache.TagIndex[id]?.ClassCode == "chdt") found.Add((offset, id));
        }
        return found;
    }
}
