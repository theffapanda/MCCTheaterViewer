using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Xml;

namespace MCCTheaterViewer;

// Read-only inputs for slice/mcc-emblems.js (docs/mcc-player-emblem-trace-2026-10-27.md):
// MCC's carnage-report emblem records, the installed customization catalog and
// UI texture-pack entries. Interpretation stays in the web module.
internal static class MccEmblems
{
    private const uint PackMagic = 0xCDBFA090;
    private const int PackEntryBytes = 0x1E0;
    private const long MaxReportBytes = 16L * 1024 * 1024;
    private const int MaxReports = 256;
    // MCC registers every listed perm pack; emblem art lives in these two.
    private static readonly string[] Packs = { "emblemstexturepack", "mainmenuandcampaigntexturepack" };
    private sealed record Texture(string Name, int Width, int Height, string Format, long Offset, int Bytes, string Pack);

    private static string Temporary => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "AppData", "LocalLow", "MCC", "Temporary");

    public static (byte[] Body, string Type) Serve(string[] parts, string mapsFolder)
    {
        if (parts.Length == 2 && parts[1] == "records.json") return (Json(Records()), "application/json");
        if (parts.Length == 2 && parts[1] == "catalog.xml") return (File.ReadAllBytes(Path.Combine(DataRoot(mapsFolder), "ui", "playercustomization.xml")), "application/xml");
        if (parts.Length == 2 && parts[1] == "textures.json")
            return (Json(new { schema = "mcc-emblem-textures/v1", textures = Index(mapsFolder).Values.Select(t => new { name = t.Name, width = t.Width, height = t.Height, format = t.Format, pack = t.Pack }) }), "application/json");
        if (parts.Length == 3 && parts[1] == "texture" && Regex.IsMatch(parts[2], "^[A-Za-z0-9_]{1,36}$"))
        {
            if (!Index(mapsFolder).TryGetValue(parts[2].ToUpperInvariant(), out var texture)) throw new FileNotFoundException("MCC texture is not in the emblem packs.");
            return (Json(new { name = texture.Name, width = texture.Width, height = texture.Height, format = texture.Format, data = Convert.ToBase64String(Read(mapsFolder, texture)) }), "application/json");
        }
        throw new FileNotFoundException();
    }

    private static byte[] Json(object value) => Encoding.UTF8.GetBytes(JsonSerializer.Serialize(value));

    private static byte[] Read(string mapsFolder, Texture texture)
    {
        var data = new byte[texture.Bytes];
        using var temp = new FileStream(Path.Combine(DataRoot(mapsFolder), "ui", "texturepacks", texture.Pack + ".temp.bin"), FileMode.Open, FileAccess.Read, FileShare.Read);
        temp.Position = texture.Offset;
        for (int read = 0; read < data.Length;) { int count = temp.Read(data, read, data.Length - read); if (count == 0) throw new IOException("Truncated MCC texture pack."); read += count; }
        return data;
    }

    // maps = ...\Halo The Master Chief Collection\halo3\maps; data sits at the MCC root.
    private static string DataRoot(string mapsFolder)
    {
        var data = Path.GetFullPath(Path.Combine(mapsFolder, "..", "..", "data"));
        if (!File.Exists(Path.Combine(data, "ui", "playercustomization.xml"))) throw new FileNotFoundException("MCC data folder not found beside the maps folder.");
        return data;
    }

    // Any element carrying mXboxUserId plus EmblemTexture0/1 and EmblemColor0..2
    // (Player in multiplayer reports, PlayerInfo in campaign/survival).
    private static object Records()
    {
        var reports = new List<object>();
        if (!Directory.Exists(Temporary)) return new { schema = "mcc-carnage-emblem-records/v1", reports };
        var files = Directory.EnumerateFiles(Temporary, "*carnagereport*.xml", SearchOption.AllDirectories)
            .Select(path => new FileInfo(path)).Where(file => file.Length <= MaxReportBytes)
            .OrderByDescending(file => file.LastWriteTimeUtc).Take(MaxReports);
        foreach (var file in files)
        {
            var players = new List<object>();
            try
            {
                var settings = new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null, MaxCharactersInDocument = MaxReportBytes };
                using var reader = XmlReader.Create(file.FullName, settings);
                while (reader.Read())
                {
                    if (reader.NodeType != XmlNodeType.Element) continue;
                    var xuid = reader.GetAttribute("mXboxUserId");
                    var values = new[] { "EmblemTexture0", "EmblemTexture1", "EmblemColor0", "EmblemColor1", "EmblemColor2" }.Select(name => reader.GetAttribute(name)).ToArray();
                    if (xuid == null || values.Any(v => v == null) || !Regex.IsMatch(xuid, "^0x[0-9A-Fa-f]{16}$")) continue;
                    var numbers = values.Select(v => int.TryParse(v, out var n) ? (int?)n : null).ToArray();
                    if (numbers.Any(n => n == null)) continue;
                    players.Add(new { xuid, gamertag = reader.GetAttribute("mGamertagText") ?? reader.GetAttribute("GamertagText"), foreground = numbers[0], background = numbers[1], colors = new[] { numbers[2], numbers[3], numbers[4] } });
                }
            }
            catch (Exception error) when (error is XmlException or IOException or UnauthorizedAccessException) { continue; }
            if (players.Count > 0) reports.Add(new { file = Path.GetFileName(file.FullName), modifiedUtc = file.LastWriteTimeUtc.ToString("o"), players });
        }
        return new { schema = "mcc-carnage-emblem-records/v1", reports };
    }

    // Texture pack .perm.bin: 0x1E0-byte entries (magic, name at +0x44, format
    // at +0x6C, width/height at +0x74/+0x76, byte count +0x88, .temp.bin offset +0x90).
    private static readonly object IndexLock = new();
    private static (string Key, Dictionary<string, Texture> Index)? cachedIndex;
    private static Dictionary<string, Texture> Index(string mapsFolder)
    {
        var folder = Path.Combine(DataRoot(mapsFolder), "ui", "texturepacks");
        var key = string.Join("|", Packs.SelectMany(pack => new[] { pack + ".perm.bin", pack + ".temp.bin" }).Select(name => new FileInfo(Path.Combine(folder, name))).Select(file => file.FullName + ":" + file.Length + ":" + file.LastWriteTimeUtc.Ticks));
        lock (IndexLock)
        {
            if (cachedIndex?.Key != key) cachedIndex = (key, BuildIndex(mapsFolder));
            return cachedIndex.Value.Index;
        }
    }
    private static Dictionary<string, Texture> BuildIndex(string mapsFolder)
    {
        var index = new Dictionary<string, Texture>(StringComparer.Ordinal);
        var ambiguous = new HashSet<string>(StringComparer.Ordinal);
        foreach (var pack in Packs)
        {
            var folder = Path.Combine(DataRoot(mapsFolder), "ui", "texturepacks");
            var perm = File.ReadAllBytes(Path.Combine(folder, pack + ".perm.bin"));
            var tempLength = new FileInfo(Path.Combine(folder, pack + ".temp.bin")).Length;
            if (perm.Length % PackEntryBytes != 0) throw new IOException("Unexpected MCC texture pack layout: " + pack);
            for (int entry = 0; entry < perm.Length; entry += PackEntryBytes)
            {
                if (BitConverter.ToUInt32(perm, entry) != PackMagic) throw new IOException("Unexpected MCC texture pack entry: " + pack);
                int end = Array.IndexOf(perm, (byte)0, entry + 0x44, 0x24); if (end < 0) end = entry + 0x68;
                var name = Encoding.ASCII.GetString(perm, entry + 0x44, end - entry - 0x44).ToUpperInvariant();
                uint format = BitConverter.ToUInt32(perm, entry + 0x6C);
                int width = BitConverter.ToUInt16(perm, entry + 0x74), height = BitConverter.ToUInt16(perm, entry + 0x76);
                int bytes = (int)BitConverter.ToUInt32(perm, entry + 0x88); long offset = BitConverter.ToUInt32(perm, entry + 0x90);
                string? kind = format switch { 1 => "bc1", 2 => "bc2", 3 => "bc3", _ => null };
                int block = format == 1 ? 8 : 16;
                if (kind == null || bytes != ((width + 3) / 4) * ((height + 3) / 4) * block || offset + bytes > tempLength) throw new IOException("Unexpected MCC texture entry: " + name);
                var texture = new Texture(name, width, height, kind, offset, bytes, pack);
                // E_126/E_166 are stored twice with identical bytes; differing copies stay unresolved.
                if (!index.TryGetValue(name, out var first)) index.Add(name, texture);
                else if (first.Width != width || first.Height != height || first.Format != kind || !Read(mapsFolder, first).SequenceEqual(Read(mapsFolder, texture))) ambiguous.Add(name);
            }
        }
        foreach (var name in ambiguous) index.Remove(name);
        return index;
    }
}
