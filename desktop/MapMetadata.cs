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
        public static object Read(string file)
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
                    var bsps = new List<object>();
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
                    }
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
                        ["worldWeapons"] = ReadWorldWeapons(reader, offsetTable, magic, tags, hierarchy)
                    });
                }
                if (layouts.Count != 1) throw new IOException("Ambiguous or unsupported cache layout: " + layouts.Count);
                var result = layouts[0];
                result["file"] = file; result["bytes"] = reader.Length;
                result["build"] = reader.NullString(160); result["scenario"] = reader.NullString(224);
                result["sha256"] = reader.Sha256();
                result["note"] = "Bounds from every BSP tag. Use active BSP set before dequantizing; single-BSP maps are unambiguous.";
                return result;
            }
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
            if (r.Fits(strings, r.U32(40)) && r.Fits(indices, count * 4L)) for (int n = 0; n < count; n++)
            {
                if (group(n) != "weap") continue;
                int offset = i(indices + n * 4);
                if (offset < 0 || offset >= r.U32(40)) continue;
                string name = r.NullString(strings + offset);
                string kind = name.EndsWith(@"\flag\flag", StringComparison.OrdinalIgnoreCase) ? "flag" : name.EndsWith(@"\ball\ball", StringComparison.OrdinalIgnoreCase) ? "ball" : "";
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
                        if (placementCenter.All(v => !double.IsNaN(v) && !double.IsInfinity(v))) placements.Add(new { index = j, ordinal = nativeObjects.IndexOf(tag), center = placementCenter, sourceFileOffset = p });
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
            return new { weapons, hills, placements };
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
