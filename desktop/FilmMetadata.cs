using System;
using System.IO;
using System.Text;

namespace MCCTheaterViewer
{
    internal sealed class FilmGameMetadata
    {
        public string? GameType { get; }
        public string? GameVariantName { get; }

        public FilmGameMetadata(string? gameType, string? gameVariantName)
        {
            GameType = gameType;
            GameVariantName = gameVariantName;
        }
    }

    internal static class FilmMetadata
    {
        // Mirrors decoder-worker.js tools/film-game-variant.cjs. Catalog reads
        // only chunk headers and these fields, never the recorded game stream.
        private const int VariantOffset = 0x1718;
        private const int VariantNameOffset = 0x14;
        private const int VariantNameBytes = 32 * 2;
        private const int MaxHeaderOffset = 1024 * 1024;
        private static readonly Encoding VariantEncoding = new UnicodeEncoding(false, false, true);

        public static FilmGameMetadata? Read(string file)
        {
            try
            {
                using (var stream = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
                    return Read(stream);
            }
            catch (IOException) { return null; }
            catch (UnauthorizedAccessException) { return null; }
        }

        internal static FilmGameMetadata? Read(Stream stream)
        {
            if (!stream.CanRead || !stream.CanSeek) return null;
            long length = stream.Length, offset = 0;
            var header = new byte[12];
            for (int chunks = 0; chunks < 64 && offset <= MaxHeaderOffset; chunks++)
            {
                if (offset > length - header.Length || !ReadAt(stream, offset, header)) return null;
                string tag = Encoding.ASCII.GetString(header, 0, 4);
                if (offset == 0 && tag != "_blf") return null;
                uint size = tag == "flmd" ? U32LittleEndian(header, 4) : U32BigEndian(header, 4);
                if (size < header.Length || size > length - offset) return null;
                if (tag == "flmh")
                {
                    if (size != 0xfc80 || U16BigEndian(header, 8) != 10 || U16BigEndian(header, 10) != 1) return null;
                    var variant = new byte[VariantNameOffset + VariantNameBytes];
                    if (!ReadAt(stream, offset + VariantOffset, variant)) return null;
                    uint engineType = U32LittleEndian(variant, 0);
                    if (engineType > 12) return null;
                    return new FilmGameMetadata(GameTypeName(engineType), VariantName(variant));
                }
                if (tag == "_eof") return null;
                offset += size;
            }
            return null;
        }

        private static string? GameTypeName(uint engineType)
        {
            // Native engine IDs, also used by build-multiplayer-intro.cjs;
            // these differ from the scoreboard event's mode indexes.
            switch (engineType)
            {
                case 1: return "Capture the Flag";
                case 2: return "Slayer";
                case 3: return "Oddball";
                case 4: return "King of the Hill";
                case 5: return "Forge";
                case 6: return "VIP";
                case 7: return "Juggernaut";
                case 8: return "Territories";
                case 9: return "Assault";
                case 10: return "Infection";
                case 12: return "Gun Game";
                default: return null;
            }
        }

        private static string? VariantName(byte[] variant)
        {
            int count = 0;
            while (count < VariantNameBytes && (variant[VariantNameOffset + count] != 0 || variant[VariantNameOffset + count + 1] != 0)) count += 2;
            try
            {
                string name = VariantEncoding.GetString(variant, VariantNameOffset, count);
                if (string.IsNullOrWhiteSpace(name)) return null;
                foreach (char character in name) if (char.IsControl(character)) return null;
                return name;
            }
            catch (DecoderFallbackException) { return null; }
        }

        private static bool ReadAt(Stream stream, long offset, byte[] buffer)
        {
            stream.Position = offset;
            for (int read = 0; read < buffer.Length;)
            {
                int count = stream.Read(buffer, read, buffer.Length - read);
                if (count == 0) return false;
                read += count;
            }
            return true;
        }

        private static uint U32BigEndian(byte[] bytes, int offset) =>
            ((uint)bytes[offset] << 24) | ((uint)bytes[offset + 1] << 16) | ((uint)bytes[offset + 2] << 8) | bytes[offset + 3];

        private static uint U32LittleEndian(byte[] bytes, int offset) =>
            bytes[offset] | ((uint)bytes[offset + 1] << 8) | ((uint)bytes[offset + 2] << 16) | ((uint)bytes[offset + 3] << 24);

        private static int U16BigEndian(byte[] bytes, int offset) => (bytes[offset] << 8) | bytes[offset + 1];
    }
}
