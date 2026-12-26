// Narrow, read-only MCC Halo 3 cache metadata reader. Mirrors tools/read-halo3-map-bounds.cjs.
// Reads only the cache header/tag tables/BSP bounds, then streams SHA-256 over the source.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;

namespace MCCTheaterViewer
{
    internal static class MapMetadata
    {
        // One structure BSP of the scenario, in scenario block order (the order zone sets and
        // placement origin-BSP indices use). Tag-table order differs on campaign maps.
        internal sealed class Section { public int Index; public int TagIndex; public double[][] Bounds = new double[0][]; }
        // Header and tag tables only; no digest.
        public static Section[] ReadSections(string file) => (Section[])Read(file, true);
        public static object Read(string file) => Read(file, false);
        private static object Read(string file, bool sectionsOnly)
        {
            // Exclude concurrent writers while pointers, metadata and digest are read.
            using (var reader = new CacheReader(file))
            {
                if (reader.Length < 16384 || reader.Ascii(0, 4) != "daeh" || reader.U32(8) != reader.Length)
                    throw new IOException("Unsupported cache header");
                long basePointer = reader.U64(736), indexPointer = reader.U64(744);
                var layouts = new List<Dictionary<string, object>>();
                foreach (int offsetTable in new[] { 1228, 1196 })
                {
                    int sectionTable = offsetTable + 16;
                    uint metaStart = unchecked(reader.U32(sectionTable + 16) + reader.U32(offsetTable + 8));
                    long magic = basePointer - metaStart, index = indexPointer - magic;
                    if (index < 16384 || !reader.Fits(index, 72)) continue;
                    uint classCount = reader.U32(index), tagCount = reader.U32(index + 16);
                    // Probe layouts before interpreting their pointer slots. Rat's
                    // Nest's rejected 1196 candidate contains non-pointer bytes
                    // above Int64.MaxValue; converting them first crashed the host.
                    if (classCount < 1 || classCount > 1024 || tagCount < 1 || tagCount > 65536) continue;
                    long classTable = reader.U64(index + 8) - magic, tagTable = reader.U64(index + 24) - magic;
                    if (classCount < 1 || classCount > 1024 || tagCount < 1 || tagCount > 65536 ||
                        classTable < 16384 || !reader.Fits(classTable, classCount * 16L) ||
                        tagTable < 16384 || !reader.Fits(tagTable, tagCount * 8L)) continue;
                    var hierarchy = new string[(int)classCount][];
                    var classBytes = reader.Bytes(classTable, checked((int)classCount * 16));
                    for (int i = 0; i < hierarchy.Length; i++)
                    {
                        hierarchy[i] = new string[3];
                        for (int j = 0; j < 3; j++)
                        {
                            int offset = i * 16 + j * 4;
                            hierarchy[i][j] = Encoding.ASCII.GetString(new[] { classBytes[offset + 3], classBytes[offset + 2], classBytes[offset + 1], classBytes[offset] });
                        }
                    }
                    if (!hierarchy.Any(c => c[0] == "sbsp") || !hierarchy.Any(c => c[0] == "scnr")) continue;
                    var bsps = new List<object>(); var bspBounds = new Dictionary<int, double[][]>();
                    var objects = new List<int>(); var weapons = new List<int>();
                    var groups = new Dictionary<string, List<int>>();
                    foreach (string group in new[] { "weap", "proj", "eqip", "obje", "item", "jpt!", "effe", "lsnd", "snd!" }) groups[group] = new List<int>();
                    // Largest supported tag table is 512 KiB; source maps can be hundreds of MiB.
                    var tags = reader.Bytes(tagTable, checked((int)tagCount * 8));
                    for (int i = 0; i < tagCount; i++)
                    {
                        short c = BitConverter.ToInt16(tags, i * 8);
                        if (c < 0 || c >= hierarchy.Length || BitConverter.ToUInt16(tags,i*8+2)==ushort.MaxValue) continue;
                        foreach (var pair in groups) if (hierarchy[c].Contains(pair.Key)) pair.Value.Add(i);
                        if (hierarchy[c].Contains("obje")) objects.Add(i);
                        if (hierarchy[c].Contains("weap")) weapons.Add(i);
                        if (hierarchy[c][0] != "sbsp") continue;
                        long metadataOffset = (long)BitConverter.ToInt32(tags, i * 8 + 4) * 4 - magic;
                        if (metadataOffset < 16384 || !reader.Fits(metadataOffset, 88)) throw new IOException("Invalid BSP metadata pointer");
                        var rawBounds = reader.Bytes(metadataOffset + 64, 24);
                        var bounds = new double[3][];
                        for (int axis = 0; axis < 3; axis++)
                        {
                            double low = BitConverter.ToSingle(rawBounds, axis * 8), high = BitConverter.ToSingle(rawBounds, axis * 8 + 4);
                            if (double.IsNaN(low) || double.IsInfinity(low) || double.IsNaN(high) || double.IsInfinity(high) || low >= high)
                                throw new IOException("Invalid BSP bounds");
                            bounds[axis] = new[] { low, high };
                        }
                        bsps.Add(new { tagIndex = i, metadataOffset, boundsOffset = metadataOffset + 64, bounds });
                        bspBounds[i] = bounds;
                    }
                    if (sectionsOnly) { layouts.Add(new Dictionary<string, object> { ["sections"] = ReadSections(reader, magic, tags, hierarchy, bspBounds) }); continue; }
                    // Match native salt:index signed datum sorting (0x51A08/0x51DA4).
                    Comparison<int> nativeOrder=(a,b)=>unchecked((int)(((uint)BitConverter.ToUInt16(tags,a*8+2)<<16)|(uint)a)).CompareTo(unchecked((int)(((uint)BitConverter.ToUInt16(tags,b*8+2)<<16)|(uint)b)));
                    objects.Sort(nativeOrder); weapons.Sort(nativeOrder);
                    foreach(var group in groups.Values)group.Sort(nativeOrder);
                    var references = new Dictionary<string, object>();
                    foreach (var group in groups) references[group.Key] = new { tagIndices = group.Value, bits = Bits(group.Value.Count) };
                    layouts.Add(new Dictionary<string, object> {
                        ["offsetTable"] = offsetTable, ["indexOffset"] = index, ["classCount"] = classCount, ["tagCount"] = tagCount,
                        ["referenceTableVersion"] = 2, ["bsps"] = bsps, ["objectTagIndices"] = objects, ["objectTagReferenceBits"] = Bits(objects.Count),
                        ["weaponTagIndices"] = weapons, ["weaponTagReferenceBits"] = Bits(weapons.Count), ["referenceGroups"] = references,
                        ["objectives"] = ReadObjectives(reader, offsetTable, magic, tags, hierarchy),
                        ["worldWeapons"] = ReadWorldWeapons(reader, offsetTable, magic, tags, hierarchy),
                        ["deadCamera"] = ReadDeadCamera(reader, magic, tags, hierarchy),
                        ["sceneryLighting"] = ReadSceneryLighting(reader, magic, tags, hierarchy)
                    });
                }
                if (layouts.Count != 1) throw new IOException("Ambiguous or unsupported cache layout: " + layouts.Count);
                var result = layouts[0];
                if (sectionsOnly) return result["sections"];
                result["file"] = file; result["bytes"] = reader.Length;
                result["build"] = reader.NullString(160); result["scenario"] = reader.NullString(224);
                result["sha256"] = reader.Sha256();
                result["note"] = "Bounds from every BSP tag. Use active BSP set before dequantizing; single-BSP maps are unambiguous.";
                return result;
            }
        }
        // Scenario structure-BSP block: count at scnr +0x18, address at +0x1C, 0x6C-byte elements whose
        // first field is the sbsp tag reference (tag index at +12). Same layout the scene extractor reads
        // (AtmosphereData.cs AtmosphereScenario / AtmosphereScenarioBsp).
        private static Section[] ReadSections(CacheReader r, long magic, byte[] tags, string[][] hierarchy, Dictionary<int, double[][]> bspBounds)
        {
            int count = tags.Length / 8;
            for (int n = 0; n < count; n++)
            {
                int c = BitConverter.ToInt16(tags, n * 8);
                if (c < 0 || c >= hierarchy.Length || hierarchy[c][0] != "scnr" || BitConverter.ToUInt16(tags, n * 8 + 2) == ushort.MaxValue) continue;
                long s = (long)BitConverter.ToInt32(tags, n * 8 + 4) * 4 - magic;
                if (!r.Fits(s, 0x20)) throw new IOException("Scenario metadata is truncated");
                int sections = unchecked((int)r.U32(s + 0x18));
                long block = (long)unchecked((int)r.U32(s + 0x1C)) * 4 - magic;
                if (sections < 1 || sections > 32 || !r.Fits(block, sections * 0x6CL)) throw new IOException("Unsupported scenario structure BSP block");
                var result = new Section[sections];
                for (int j = 0; j < sections; j++)
                {
                    int tag = BitConverter.ToUInt16(r.Bytes(block + j * 0x6CL + 12, 2), 0);
                    if (!bspBounds.TryGetValue(tag, out var bounds)) throw new IOException("Scenario structure BSP reference is not an sbsp tag");
                    result[j] = new Section { Index = j, TagIndex = tag, Bounds = bounds };
                }
                return result;
            }
            throw new IOException("No scenario tag");
        }
        private static object ReadWorldWeapons(CacheReader r, int offsetTable, long magic, byte[] tags, string[][] hierarchy)
        {
            int count = tags.Length / 8;
            Func<int, long> meta = n => (long)BitConverter.ToInt32(tags, n * 8 + 4) * 4 - magic;
            Func<int, string> group = n => { int c = BitConverter.ToInt16(tags, n * 8); return c >= 0 && c < hierarchy.Length ? hierarchy[c][0] : ""; };
            Func<long, int> i = p => unchecked((int)r.U32(p));
            Func<long, double> f = p => BitConverter.ToSingle(r.Bytes(p, 4), 0);
            long strings = unchecked(r.U32(36) + r.U32(offsetTable)), indices = unchecked(r.U32(44) + r.U32(offsetTable));
            uint stringBytes = r.U32(40);
            var definitions = new Dictionary<string, object>(); var placements = new List<object>();
            for (int n = 0; n < count; n++) if (group(n) == "weap")
            {
                long p = meta(n); int offset = i(indices + n * 4);
                if (offset < 0 || offset >= stringBytes || !r.Fits(p, 68)) continue;
                int model = BitConverter.ToUInt16(r.Bytes(p + 64, 2), 0);
                int render = model < count && r.Fits(meta(model), 16) ? BitConverter.ToUInt16(r.Bytes(meta(model) + 12, 2), 0) : 65535;
                definitions[n.ToString()] = new { tagPath = r.NullString(strings + offset), modelTagIndex = model, renderModelTagIndex = render == 65535 ? (int?)null : render };
            }
            for (int n = 0; n < count; n++) if (group(n) == "scnr")
            {
                long s = meta(n); if (!r.Fits(s, 300)) throw new IOException("Scenario weapon metadata is truncated");
                int itemCount = i(s + 276), paletteCount = i(s + 288);
                long items = (long)i(s + 280) * 4 - magic, palette = (long)i(s + 292) * 4 - magic;
                if (itemCount < 0 || itemCount > 4096 || paletteCount < 0 || paletteCount > 4096 || !r.Fits(items, itemCount * 168L) || !r.Fits(palette, paletteCount * 16L)) throw new IOException("Unsupported scenario weapon block layout");
                for (int j = 0; j < itemCount; j++)
                {
                    long p = items + j * 168L; int pal = BitConverter.ToInt16(r.Bytes(p, 2), 0);
                    if (pal < 0 || pal >= paletteCount) continue;
                    int tag = BitConverter.ToUInt16(r.Bytes(palette + pal * 16L + 12, 2), 0);
                    if (!definitions.ContainsKey(tag.ToString())) continue;
                    var position = new[] { f(p + 8), f(p + 12), f(p + 16) }; var rotation = new[] { f(p + 20), f(p + 24), f(p + 28) }; double scale = f(p + 32);
                    if (position.Concat(rotation).Concat(new[] { scale }).Any(v => double.IsNaN(v) || double.IsInfinity(v))) throw new IOException("Non-finite scenario weapon placement");
                    placements.Add(new { index = j, tagIndex = tag, position, rotation, scale, placementFlags = r.U32(p + 4), sourceFileOffset = p });
                }
            }
            return new { schema = "halo3-world-weapon-map/v1", definitions, placements, limitations = "Scenario metadata is a fallback only for recorded object creations; it does not establish Forge placements or respawn lifetimes." };
        }
        // Multiplayer object types (halo3_tag_test enum 0x1418c06b0): 15 ctf flag spawn, 17 ctf flag
        // return area (also assault goal), 19 infection safe area, 20 territory area, 23 juggernaut destination.
        private static readonly int[] GoalTypes = { 15, 17, 19, 20, 23 };
        private static object ReadObjectives(CacheReader r, int offsetTable, long magic, byte[] tags, string[][] hierarchy)
        {
            int count = tags.Length / 8;
            Func<int, long> meta = n => (long)BitConverter.ToInt32(tags, n * 8 + 4) * 4 - magic;
            Func<int, string> group = n => { int c = BitConverter.ToInt16(tags, n * 8); return c >= 0 && c < hierarchy.Length ? hierarchy[c][0] : ""; };
            Func<long, int> i = p => unchecked((int)r.U32(p));
            Func<long, double> f = p => BitConverter.ToSingle(r.Bytes(p, 4), 0);
            long strings = unchecked(r.U32(36) + r.U32(offsetTable)), indices = unchecked(r.U32(44) + r.U32(offsetTable));
            var weapons = new Dictionary<string, object>();
            var nativeObjects = Enumerable.Range(0, count).Where(n => {
                int c = BitConverter.ToInt16(tags, n * 8);
                return c >= 0 && c < hierarchy.Length && BitConverter.ToUInt16(tags, n * 8 + 2) != 65535 && hierarchy[c].Contains("obje");
            }).OrderBy(n => unchecked((BitConverter.ToUInt16(tags, n * 8 + 2) << 16) | n)).ToList();
            var nativeWeapons = nativeObjects.Where(n => group(n) == "weap").ToList();
            var hills = new List<Dictionary<string, object>>();
            var placements = new List<object>();
            var goals = new List<object>();
            if (r.Fits(strings, r.U32(40)) && r.Fits(indices, count * 4L)) for (int n = 0; n < count; n++)
            {
                if (group(n) != "weap") continue;
                int offset = i(indices + n * 4);
                if (offset < 0 || offset >= r.U32(40)) continue;
                string name = r.NullString(strings + offset);
                // "bomb" as in decoder-worker objective-map.cjs (assault_bomb\assault_bomb).
                string kind = name.EndsWith(@"\flag\flag", StringComparison.OrdinalIgnoreCase) ? "flag" : name.EndsWith(@"\ball\ball", StringComparison.OrdinalIgnoreCase) ? "ball" : name.EndsWith(@"\assault_bomb\assault_bomb", StringComparison.OrdinalIgnoreCase) ? "bomb" : "";
                if (kind.Length > 0) weapons[n.ToString()] = new { kind, name, ordinal = nativeObjects.IndexOf(n), weaponOrdinal = nativeWeapons.IndexOf(n) };
            }
            for (int n = 0; n < count; n++)
            {
                if (group(n) != "scnr") continue;
                long scenario = meta(n);
                if (!r.Fits(scenario, 0x5d4)) continue;
                int crateCount = i(scenario + 0x5bc), paletteCount = i(scenario + 0x5c8);
                long crates = (long)i(scenario + 0x5c0) * 4 - magic, palette = (long)i(scenario + 0x5cc) * 4 - magic;
                if (crateCount < 0 || crateCount > 4096 || paletteCount < 0 || paletteCount > 4096 || !r.Fits(crates, crateCount * 0xb0L) || !r.Fits(palette, paletteCount * 16L)) continue;
                for (int j = 0; j < crateCount; j++)
                {
                    long p = crates + j * 0xb0L;
                    int pal = BitConverter.ToInt16(r.Bytes(p, 2), 0);
                    if (pal < 0 || pal >= paletteCount) continue;
                    int tag = BitConverter.ToUInt16(r.Bytes(palette + pal * 16 + 12, 2), 0);
                    if (tag >= count) continue;
                    long m = meta(tag);
                    if (!r.Fits(m, 0xe8) || i(m + 0xe0) != 1) continue;
                    long mp = (long)i(m + 0xe4) * 4 - magic;
                    if (!r.Fits(mp, 0xc4)) continue;
                    int objectiveType = r.Bytes(mp + 2, 1)[0];
                    if (objectiveType == 14 || objectiveType == 15) {
                        var placementCenter = new[] { f(p + 8), f(p + 12), f(p + 16) };
                        var placementRotation = new[] { f(p + 20), f(p + 24), f(p + 28) };
                        if (placementCenter.All(v => !double.IsNaN(v) && !double.IsInfinity(v))) placements.Add(new { index = j, ordinal = nativeObjects.IndexOf(tag), center = placementCenter, rotation = placementRotation.All(v => !double.IsNaN(v) && !double.IsInfinity(v)) ? placementRotation : null, sourceFileOffset = p });
                    }
                    // Goal-area crates (types 15/17/19/20/23); owner team +0x82, spawn order +0x84.
                    // Mirrors decoder-worker tools/objective-map.cjs readObjectives.
                    if (GoalTypes.Contains(objectiveType)) {
                        var goalCenter = new[] { f(p + 8), f(p + 12), f(p + 16) };
                        var goalRotation = new[] { f(p + 20), f(p + 24), f(p + 28) };
                        if (goalCenter.Concat(goalRotation).All(v => !double.IsNaN(v) && !double.IsInfinity(v)))
                            goals.Add(new { index = j, ordinal = nativeObjects.IndexOf(tag), type = objectiveType, team = (int)BitConverter.ToInt16(r.Bytes(p + 0x82, 2), 0), spawnOrder = (int)(sbyte)r.Bytes(p + 0x84, 1)[0], center = goalCenter, rotation = goalRotation, sourceFileOffset = p });
                    }
                    if (objectiveType != 18) continue;
                    int shape = r.Bytes(p + 0x8d, 1)[0]; if (shape == 0) shape = r.Bytes(mp + 6, 1)[0];
                    var center = new[] { f(p + 8), f(p + 12), f(p + 16) };
                    var rotation = new[] { f(p + 20), f(p + 24), f(p + 28) };
                    var d = new[] { f(p + 0x9c), f(p + 0xa0), f(p + 0xa4), f(p + 0xa8) };
                    if ((shape != 2 && shape != 3) || center.Concat(rotation).Concat(d).Any(v => double.IsNaN(v) || double.IsInfinity(v)) || Math.Abs(rotation[1]) > .01 || Math.Abs(rotation[2]) > .01 || d[0] <= 0 || shape == 3 && d[1] <= 0 || d[2] + d[3] <= 0) continue;
                    hills.Add(new Dictionary<string, object> {
                        ["hill"] = j + 1, ["spawnOrder"] = (int)r.Bytes(p + 0x84, 1)[0], ["center"] = center, ["rotation"] = rotation,
                        ["shape"] = shape == 2 ? "cylinder" : "box", ["radius"] = shape == 2 ? (object)d[0] : null!,
                        ["width"] = shape == 3 ? (object)d[0] : null!, ["length"] = shape == 3 ? (object)d[1] : null!,
                        ["zRange"] = new[] { center[2] - d[3], center[2] + d[2] }, ["sourceFileOffset"] = p
                    });
                }
            }
            hills = hills.OrderBy(h => (int)h["spawnOrder"]).ThenBy(h => (int)h["hill"]).ToList();
            for (int j = 0; j < hills.Count; j++) hills[j]["hill"] = j + 1;
            // Game engine flags of each object definition's multiplayer object block (u16 at block +0): bit 0 ctf, 1 slayer,
            // 2 oddball, 3 king, 4 juggernaut, 5 territories, 6 assault, 7 vip, 8 infection; 0 = every engine. Keyed by tag index.
            // Mirrors tools/worker-engine-flags-patch.cjs (engine census there); local-scene.js placementInEngine reads it.
            var multiplayerEngineFlags = new Dictionary<string, object>();
            var goalDefinitions = new Dictionary<string, object>();
            foreach (int n in nativeObjects)
            {
                long m = meta(n);
                if (!r.Fits(m, 0xe8) || i(m + 0xe0) != 1) continue;
                long mp = (long)i(m + 0xe4) * 4 - magic;
                if (!r.Fits(mp, 0xc4)) continue;
                int type = r.Bytes(mp + 2, 1)[0];
                multiplayerEngineFlags[n.ToString()] = (int)BitConverter.ToUInt16(r.Bytes(mp, 2), 0);
                if (GoalTypes.Contains(type)) goalDefinitions[nativeObjects.IndexOf(n).ToString()] = type;
            }
            // Each scenario placement's own multiplayer properties (halo3.dll scenario object creation 0x18037867C, multiplayer
            // only): the block sits at the end of the placement element by object type (scenery +0x80 of 0xB4, crate +0x7C of
            // 0xB0; vehicle/weapon +0x74, equipment +0x58; machines and controls have none). +0 symmetry (0 both, 1 symmetric
            // variants only, 2 asymmetric only; 0x1800BF484, skipped in Forge 0x180111DF8), +4 engine flags (same bits and rule
            // as the definition's, 0x1803789B7). Only non-zero entries, keyed by kind then placement index; local-scene.js
            // placementInEngine reads them. Mirrors decoder-worker.js readObjectives.
            var placementMultiplayer = new Dictionary<string, object>();
            for (int n = 0; n < count; n++)
            {
                if (group(n) != "scnr") continue;
                long scenario = meta(n);
                foreach (var (kind, block, stride, offset) in new[] { ("scenery", 0xb4, 0xb4, 0x80), ("crates", 0x5bc, 0xb0, 0x7c) })
                {
                    if (!r.Fits(scenario, block + 8)) continue;
                    int c = i(scenario + block); long items = (long)i(scenario + block + 4) * 4 - magic;
                    if (c <= 0 || c > 4096 || !r.Fits(items, c * (long)stride)) continue;
                    var rows = new Dictionary<string, object>();
                    for (int j = 0; j < c; j++)
                    {
                        long p = items + j * (long)stride + offset;
                        int symmetry = i(p), flags = BitConverter.ToUInt16(r.Bytes(p + 4, 2), 0);
                        if (symmetry != 0 || flags != 0) rows[j.ToString()] = new[] { symmetry, flags };
                    }
                    placementMultiplayer[kind] = rows;
                }
                break;
            }
            // halo3.dll 0x1a701d..1a7080: matg +0x4A8 -> mulg runtime (+0xC/+0x10) -> multiplayer
            // constants (+0x120/+0x124) -> +0x158 "territories waypoint vertical offset".
            double? territoriesWaypointVerticalOffset = null;
            for (int n = 0; n < count; n++)
            {
                if (group(n) != "matg") continue;
                long globals = meta(n);
                if (!r.Fits(globals, 0x4ac)) break;
                int mulgIndex = BitConverter.ToUInt16(r.Bytes(globals + 0x4a8, 2), 0);
                if (mulgIndex >= count || group(mulgIndex) != "mulg") break;
                long mulg = meta(mulgIndex);
                if (!r.Fits(mulg, 0x14) || i(mulg + 0xc) < 1) break;
                long runtime = (long)i(mulg + 0x10) * 4 - magic;
                if (!r.Fits(runtime, 0x128) || i(runtime + 0x120) < 1) break;
                long constantsBlock = (long)i(runtime + 0x124) * 4 - magic;
                if (r.Fits(constantsBlock, 0x15c)) { double v = f(constantsBlock + 0x158); if (!double.IsNaN(v) && !double.IsInfinity(v)) territoriesWaypointVerticalOffset = v; }
                break;
            }
            var constants = new { territoriesWaypointVerticalOffset };
            // Active camouflage ding / regrowth rate of each weapon definition (+0x3D0 / +0x3D4), keyed by tag index.
            // halo3.dll weapon fire 0x180366858 passes them to 0x18035D744 for every fired shot; mirrors
            // tools/worker-weapon-camo-patch.cjs (evidence there); slice/equipment-state.js recordedCamoAt reads them.
            var weaponCamo = new Dictionary<string, object>();
            foreach (int n in nativeWeapons)
            {
                long m = meta(n);
                if (!r.Fits(m, 0x3d8)) continue;
                double ding = f(m + 0x3d0), regrowth = f(m + 0x3d4);
                if (!double.IsNaN(ding) && !double.IsInfinity(ding) && !double.IsNaN(regrowth) && !double.IsInfinity(regrowth)) weaponCamo[n.ToString()] = new[] { ding, regrowth };
            }
            // HUD icon characters of each weapon / equipment definition (low words of +0x11C and +0x120), keyed by tag index.
            // halo3.dll gun game next-tier token U+E471 (0x1802EA5B4) reads them; mirrors tools/worker-item-hud-icons-patch.cjs
            // (evidence there); game-mode-state.js gunGameChud builds the icon string.
            var itemHudIcons = new Dictionary<string, object>();
            foreach (int n in nativeObjects)
            {
                string hudGroup = group(n); long hudMeta = meta(n);
                if ((hudGroup != "weap" && hudGroup != "eqip") || !r.Fits(hudMeta, 0x124)) continue;
                var hudRaw = r.Bytes(hudMeta + 0x11c, 8);
                itemHudIcons[n.ToString()] = new[] { (int)BitConverter.ToUInt16(hudRaw, 0), (int)BitConverter.ToUInt16(hudRaw, 4) };
            }
            // "Active camouflage damage" of each damage effect definition (+0x30), keyed by tag index, where it is above zero.
            // halo3.dll unit damage aftermath 0x18035433C passes it to 0x18035D744 (0x180354780); mirrors
            // tools/worker-damage-camo-patch.cjs (evidence there); slice/equipment-state.js camoDingTimeline reads it.
            var damageCamo = new Dictionary<string, object>();
            for (int n = 0; n < count; n++)
            {
                if (BitConverter.ToInt16(tags, n * 8) < 0 || BitConverter.ToUInt16(tags, n * 8 + 2) == 65535 || group(n) != "jpt!") continue;
                long camoMeta = meta(n);
                if (!r.Fits(camoMeta, 0x34)) continue;
                double camoDamage = f(camoMeta + 0x30);
                if (!double.IsNaN(camoDamage) && !double.IsInfinity(camoDamage) && camoDamage > 0) damageCamo[n.ToString()] = camoDamage;
            }
            return new { weapons, hills, placements, goals, goalDefinitions, constants, multiplayerEngineFlags, placementMultiplayer, weaponCamo, itemHudIcons, damageCamo };
        }
        // Dead-camera fall latch damage; mirrors decoder-worker readDeadCameraGlobals. halo3.dll
        // c_dead_camera::update 0x1802168A0 latches on unit +0x460 bit 4; both writers (H3EK
        // 0x140A9E586 outside the world, 0x140ACE884 below the kill height) then damage the unit with
        // matg +0x458 falling-damage element 0 DistanceDamage (tag reference +0x5C, index +0x68).
        private static object ReadDeadCamera(CacheReader r, long magic, byte[] tags, string[][] hierarchy)
        {
            int count = tags.Length / 8;
            for (int n = 0; n < count; n++)
            {
                int c = BitConverter.ToInt16(tags, n * 8);
                if (c < 0 || c >= hierarchy.Length || hierarchy[c][0] != "matg") continue;
                long globals = (long)BitConverter.ToInt32(tags, n * 8 + 4) * 4 - magic;
                if (globals < 16384 || !r.Fits(globals, 0x460) || BitConverter.ToInt32(r.Bytes(globals + 0x458, 4), 0) < 1)
                    return new { distanceDamageTag = (int?)null, reason = "matg has no falling-damage block" };
                long element = (long)BitConverter.ToInt32(r.Bytes(globals + 0x45c, 4), 0) * 4 - magic;
                if (element < 16384 || !r.Fits(element, 0x78)) return new { distanceDamageTag = (int?)null, reason = "falling-damage block out of range" };
                int index = BitConverter.ToUInt16(r.Bytes(element + 0x68, 2), 0);
                if (r.Ascii(element + 0x5c, 4) != "!tpj" || index >= count) return new { distanceDamageTag = (int?)null, reason = "no DistanceDamage reference" };
                return new { distanceDamageTag = (int?)index, source = "matg +0x458[0] +0x5C DistanceDamage" };
            }
            return new { distanceDamageTag = (int?)null, reason = "no matg tag" };
        }
        // Scenery light-probe identity, per scnr scenery placement (block +0xB4, stride 0xB4, palette
        // +0xC0 of 16-byte tag refs). object_new 0x180341ae8 copies the placement's object id
        // (+0x38: unique id u32, origin BSP i16, type u8, source u8; via 0x18037867c at 0x180378c07)
        // to object+0x90; 0x1803426dc (at 0x1803426c2) then sets object+0x154 from the light airprobe
        // name (+0x34; 0 = none, 0x1C8 -> 0xFFFA) and otherwise object+0x158 from the lightmap
        // SceneryLightProbes entry whose id equals it (0x18034b994). The producer 0x1803ae77c first
        // tests byte hlmt+0xE8 (bits 0x8/0x20) through definition+0x40; no model skips both tests
        // (0x1803ae804/0x1803ae840), reported as 0. Ghost Town: 140 placements, all 140 ids in its
        // 143 probes; the hlmt byte is 0 for all of its scenery models.
        // +0x46 parent object (scenario object name index, -1 none; the extractor's PlacementFlag
        // +70): the placement attaches to that parent's marker, so its stored transform is not a
        // world transform. Standoff's dishes (scenery 145-147) report name 67, its sky.
        private static object ReadSceneryLighting(CacheReader r, long magic, byte[] tags, string[][] hierarchy)
        {
            int count = tags.Length / 8;
            Func<int, long> meta = n => (long)BitConverter.ToInt32(tags, n * 8 + 4) * 4 - magic;
            Func<int, string> group = n => { int c = BitConverter.ToInt16(tags, n * 8); return c >= 0 && c < hierarchy.Length ? hierarchy[c][0] : ""; };
            Func<long, int> i = p => unchecked((int)r.U32(p));
            var placements = new List<object>();
            for (int n = 0; n < count; n++)
            {
                if (group(n) != "scnr") continue;
                long s = meta(n);
                if (!r.Fits(s, 0xc8)) return new { schema = "halo3-scenery-lighting/v1", placements, reason = "Scenario scenery block is truncated" };
                int sceneryCount = i(s + 0xb4), paletteCount = i(s + 0xc0);
                long scenery = (long)i(s + 0xb8) * 4 - magic, palette = (long)i(s + 0xc4) * 4 - magic;
                if (sceneryCount < 0 || sceneryCount > 4096 || paletteCount < 0 || paletteCount > 4096 || sceneryCount > 0 && !r.Fits(scenery, sceneryCount * 0xb4L) || paletteCount > 0 && !r.Fits(palette, paletteCount * 16L))
                    return new { schema = "halo3-scenery-lighting/v1", placements, reason = "Unsupported scenario scenery block layout" };
                for (int j = 0; j < sceneryCount; j++)
                {
                    long p = scenery + j * 0xb4L; var b = r.Bytes(p, 0x48);
                    int pal = BitConverter.ToInt16(b, 0); int? tag = null, modelFlags = null;
                    if (pal >= 0 && pal < paletteCount)
                    {
                        int t = BitConverter.ToUInt16(r.Bytes(palette + pal * 16L + 12, 2), 0);
                        if (t < count && r.Fits(meta(t), 0x44))
                        {
                            tag = t; int model = i(meta(t) + 0x40), m = model & 0xffff;
                            if (model == -1) modelFlags = 0;
                            else if (m < count && group(m) == "hlmt" && r.Fits(meta(m), 0xe9)) modelFlags = r.Bytes(meta(m) + 0xe8, 1)[0];
                        }
                    }
                    placements.Add(new { index = j, tagIndex = tag, sourceFileOffset = p, lightAirprobe = BitConverter.ToUInt32(b, 0x34), uniqueId = BitConverter.ToUInt32(b, 0x38), originBsp = (int)BitConverter.ToInt16(b, 0x3c), objectType = (int)b[0x3e], source = (int)b[0x3f], modelFlags, parentObject = (int)BitConverter.ToInt16(b, 0x46) });
                }
                // Scenario +2 bit 7 selects the render-triangle object lighting route (halo3.dll 0x18022910B).
                return new { schema = "halo3-scenery-lighting/v1", placements, reason = (string?)null, eldoLikeObjectLighting = (r.Bytes(s + 2, 1)[0] & 0x80) != 0 };
            }
            return new { schema = "halo3-scenery-lighting/v1", placements, reason = "No scenario tag" };
        }
        private static int Bits(int count)
        {
            int bits = 0, values = 1;
            while (values < count + 1) { values <<= 1; bits++; }
            return bits;
        }
        private sealed class CacheReader : IDisposable
        {
            private readonly FileStream stream;
            public long Length { get; }
            public CacheReader(string file)
            {
                stream = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.Read, 65536, FileOptions.RandomAccess);
                Length = stream.Length;
            }
            public bool Fits(long position, long count) => position >= 0 && count >= 0 && position <= Length && count <= Length - position;
            public byte[] Bytes(long position, int count)
            {
                if (!Fits(position, count)) throw new IOException("Cache read outside file bounds");
                stream.Position = position; var bytes = new byte[count]; int read = 0;
                while (read < count) { int n = stream.Read(bytes, read, count - read); if (n == 0) throw new EndOfStreamException(); read += n; }
                return bytes;
            }
            public uint U32(long p) => BitConverter.ToUInt32(Bytes(p, 4), 0);
            public long U64(long p)
            {
                var value = BitConverter.ToUInt64(Bytes(p, 8), 0);
                if (value > long.MaxValue) throw new IOException("Cache pointer outside supported address range");
                return (long)value;
            }
            public string Ascii(long p, int n) => Encoding.ASCII.GetString(Bytes(p, n));
            public string NullString(long position)
            {
                var bytes = Bytes(position, (int)Math.Min(4096, Length - position));
                int end = Array.IndexOf(bytes, (byte)0);
                if (end < 0) throw new IOException("Unterminated cache header string");
                return Encoding.UTF8.GetString(bytes, 0, end);
            }
            public string Sha256()
            {
                stream.Position = 0;
                using (var hash = SHA256.Create()) return BitConverter.ToString(hash.ComputeHash(stream)).Replace("-", "").ToLowerInvariant();
            }
            public void Dispose() => stream.Dispose();
        }
    }
}
