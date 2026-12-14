// Streaming JSON reader for the large query files (the collision BSP is up to ~130 MB). One row at a time is read into
// arrays that the next row reuses, so a load leaves almost nothing for the garbage collector: as separate JSON tokens
// the same load allocated 1-4 GB, and its collections paused the window and frame threads while playback started.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text;

namespace MCCTheaterViewer.NativeLighting
{
    // A value of the row last read; valid until the next row. A missing value answers Exists = false and reads as 0 / empty.
    internal readonly struct JsonRow
    {
        readonly JsonRows rows; readonly int node;
        public JsonRow(JsonRows rows, int node) { this.rows = rows; this.node = node; }
        char Kind => node < 0 ? 'm' : rows.Nodes[node].Kind;
        public bool Exists => node >= 0 && Kind != 'n';
        public bool IsObject => Kind == '{';
        public bool IsArray => Kind == '[';
        public int Count => IsArray || IsObject ? (int)rows.Nodes[node].Bits : 0;
        // A repeated name keeps its last value.
        public JsonRow this[string name]
        {
            get
            {
                if (!IsObject) return default(JsonRow).Missing();
                int id = rows.KeyId(name), found = -1; if (id < 0) return default(JsonRow).Missing();
                var nodes = rows.Nodes; for (int i = node + 1, left = Count; left > 0; left--, i = nodes[i].Next) if (nodes[i].Key == id) found = i;
                return new JsonRow(rows, found);
            }
        }
        // Walks from the start: use Items() for long arrays.
        public JsonRow this[int index] { get { foreach (var item in Items()) if (index-- == 0) return item; return default(JsonRow).Missing(); } }
        JsonRow Missing() => new(null!, -1);
        public Enumerator Items() => new(rows, IsArray ? node + 1 : 0, IsArray ? Count : 0);
        // The array's items; throws when the value is not an array.
        public Enumerator Required() { if (!IsArray) throw new InvalidDataException("Expected a JSON array"); return Items(); }
        public double Double
        {
            get
            {
                switch (Kind)
                {
                    case 'i': return rows.Nodes[node].Bits;
                    case 'd': return BitConverter.Int64BitsToDouble(rows.Nodes[node].Bits);
                    case 't': return 1;
                    case 's': return double.Parse(Text!, NumberStyles.Float | NumberStyles.AllowThousands, CultureInfo.InvariantCulture);
                    case 'm': case 'n': case 'f': return 0;
                    default: throw new InvalidDataException("Expected a JSON number");
                }
            }
        }
        // JS numbers used as int32 (bit operations) or as plain indices: a uint32 field wraps.
        public int Int => Kind == 'i' ? unchecked((int)rows.Nodes[node].Bits) : (int)Double;
        public string? Text => Kind == 's' ? rows.String(rows.Nodes[node].Bits) : null;
        public ulong UInt64Text { get { if (Kind != 's') throw new InvalidDataException("Expected a JSON string"); return rows.UInt64(rows.Nodes[node].Bits); } }

        public struct Enumerator
        {
            readonly JsonRows rows; int next, left;
            public int Count { get; }
            public Enumerator(JsonRows rows, int first, int count) { this.rows = rows; next = first; left = Count = count; Current = default; }
            public JsonRow Current { get; private set; }
            public Enumerator GetEnumerator() => this;
            public bool MoveNext() { if (left <= 0) return false; left--; Current = new JsonRow(rows, next); next = rows.Nodes[next].Next; return true; }
        }
    }

    internal sealed class JsonRows : IDisposable
    {
        // Kind: { [ s(tring) i(nteger) d(ouble) t(rue) f(alse) n(ull). Bits: item count, number bits, or text offset and length.
        internal struct Node { public long Bits; public int Key, Next; public char Kind; }
        internal Node[] Nodes = new Node[1024]; int nodeCount;
        byte[] text = new byte[4096]; int textCount;
        readonly Stream stream; readonly byte[] buffer = new byte[1 << 16]; int at, length;
        // Property names seen in this file, by content.
        readonly List<byte[]> keys = new(); readonly Dictionary<string, int> keyIds = new(); int[] keyTable = new int[512];
        readonly StringBuilder number = new();
        static readonly double[] Powers = { 1e0, 1e1, 1e2, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11, 1e12, 1e13, 1e14, 1e15, 1e16, 1e17, 1e18, 1e19, 1e20, 1e21, 1e22 };
        static readonly UTF8Encoding Utf8 = new(false);

        public JsonRows(string path)
        {
            stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete, 1, FileOptions.SequentialScan);
            Fill(); if (length >= 3 && buffer[0] == 0xEF && buffer[1] == 0xBB && buffer[2] == 0xBF) at = 3;
        }
        public void Dispose() => stream.Dispose();
        static InvalidDataException Bad(string what) => new("Invalid JSON: " + what);
        bool Fill() { at = 0; length = stream.Read(buffer, 0, buffer.Length); return length > 0; }
        int Peek() => at < length || Fill() ? buffer[at] : -1;
        int Next() => at < length || Fill() ? buffer[at++] : throw Bad("truncated");
        int Token() { for (; ; ) { int c = Peek(); if (c == ' ' || c == '\n' || c == '\r' || c == '\t') at++; else return c; } }
        void Expect(char c) { if (Token() != c) throw Bad("expected " + c); at++; }

        // The object at the reader: onProperty(name) reads the value and returns true, or returns false to skip it.
        public void Object(Func<string, bool> onProperty)
        {
            Expect('{'); if (Token() == '}') { at++; return; }
            for (; ; )
            {
                textCount = 0; ReadString(out int offset, out int size); string name = Utf8.GetString(text, offset, size); Expect(':');
                if (!onProperty(name)) Skip();
                int c = Token(); at++; if (c == '}') return; if (c != ',') throw Bad("expected , or }");
            }
        }
        // The array at the reader, one element at a time; onElement reads the element.
        public void Elements(Action onElement)
        {
            Expect('['); if (Token() == ']') { at++; return; }
            for (; ; ) { onElement(); int c = Token(); at++; if (c == ']') return; if (c != ',') throw Bad("expected , or ]"); }
        }
        // The array at the reader, one row at a time. ignored: property names left out of the rows.
        public void Rows(Action<JsonRow> onRow, params string[] ignored)
        {
            var ids = new int[ignored.Length]; for (int i = 0; i < ids.Length; i++) { var bytes = Utf8.GetBytes(ignored[i]); ids[i] = Key(bytes, 0, bytes.Length); }
            Elements(() => onRow(Read(ids)));
        }
        static readonly int[] None = new int[0];
        public JsonRow Read() => Read(None);
        JsonRow Read(int[] ignored) { nodeCount = 0; textCount = 0; Value(-1, ignored); return new JsonRow(this, 0); }

        int Value(int key, int[] ignored)
        {
            int c = Token(), index = nodeCount++; if (index == Nodes.Length) Array.Resize(ref Nodes, index * 2);
            long bits = 0; char kind;
            switch (c)
            {
                case '{':
                    kind = '{'; at++; if (Token() == '}') { at++; break; }
                    for (; ; )
                    {
                        int mark = textCount; ReadString(out int offset, out int size); int id = Key(text, offset, size); textCount = mark; Expect(':');
                        if (ignored.Length > 0 && Array.IndexOf(ignored, id) >= 0) Skip(); else { Value(id, ignored); bits++; }
                        int d = Token(); at++; if (d == '}') break; if (d != ',') throw Bad("expected , or }");
                    }
                    break;
                case '[':
                    kind = '['; at++; if (Token() == ']') { at++; break; }
                    for (; ; ) { Value(-1, ignored); bits++; int d = Token(); at++; if (d == ']') break; if (d != ',') throw Bad("expected , or ]"); }
                    break;
                case '"': { kind = 's'; ReadString(out int offset, out int size); bits = offset | (long)size << 32; break; }
                case 't': kind = 't'; Word("true"); break;
                case 'f': kind = 'f'; Word("false"); break;
                case 'n': kind = 'n'; Word("null"); break;
                default: kind = Number(out bits); break;
            }
            Nodes[index] = new Node { Bits = bits, Key = key, Next = nodeCount, Kind = kind };
            return index;
        }
        void Word(string word) { foreach (char c in word) if (Next() != c) throw Bad(word); }
        void Skip()
        {
            int depth = 0;
            do
            {
                int c = Token(); if (c < 0) throw Bad("truncated");
                if (c == '"') SkipString();
                else if (c == '{' || c == '[') { at++; depth++; }
                else if (c == '}' || c == ']') { at++; depth--; }
                else if (c == ',' || c == ':') at++;
                else for (; ; ) { c = Peek(); if (c < 0 || c == ',' || c == '}' || c == ']' || c <= ' ') break; at++; }
            } while (depth > 0);
        }
        void SkipString() { at++; for (; ; ) { int c = Next(); if (c == '"') return; if (c == '\\') Next(); } }

        char Number(out long bits)
        {
            // Up to 15 digits with a power of ten up to 22 convert exactly with one operation; longer ones go through double.Parse.
            number.Clear(); bool negative = false, whole = true, seen = false; int digits = 0, scale = 0; long mantissa = 0;
            int c = Peek(); if (c == '-') { negative = true; number.Append('-'); at++; c = Peek(); }
            for (; c >= '0' && c <= '9'; at++, c = Peek()) { seen = true; number.Append((char)c); if (digits > 0 || c != '0') { if (digits < 18) mantissa = mantissa * 10 + (c - '0'); digits++; } }
            if (c == '.')
            {
                whole = false; number.Append('.'); at++; c = Peek();
                for (; c >= '0' && c <= '9'; at++, c = Peek()) { seen = true; number.Append((char)c); if (digits > 0 || c != '0') { if (digits < 18) mantissa = mantissa * 10 + (c - '0'); digits++; } scale--; }
            }
            if (!seen) throw Bad("unexpected character");
            if (c == 'e' || c == 'E')
            {
                whole = false; number.Append('e'); at++; c = Peek(); bool down = c == '-'; if (c == '-' || c == '+') { number.Append((char)c); at++; c = Peek(); }
                int exponent = 0; for (; c >= '0' && c <= '9'; at++, c = Peek()) { number.Append((char)c); if (exponent < 100000) exponent = exponent * 10 + (c - '0'); }
                scale += down ? -exponent : exponent;
            }
            if (whole && digits <= 18) { bits = negative ? -mantissa : mantissa; return 'i'; }
            if (whole && long.TryParse(number.ToString(), NumberStyles.AllowLeadingSign, CultureInfo.InvariantCulture, out bits)) return 'i';
            double value;
            if (digits <= 15 && scale >= -22 && scale <= 22) { value = scale < 0 ? mantissa / Powers[-scale] : mantissa * Powers[scale]; if (negative) value = -value; }
            else value = double.Parse(number.ToString(), NumberStyles.Float, CultureInfo.InvariantCulture);
            bits = BitConverter.DoubleToInt64Bits(value); return 'd';
        }

        void Add(byte b) { if (textCount == text.Length) Array.Resize(ref text, textCount * 2); text[textCount++] = b; }
        void ReadString(out int offset, out int size)
        {
            Expect('"'); offset = textCount; int pending = -1;
            for (; ; )
            {
                int c = Next(); if (c == '"') break;
                if (c != '\\') { Add((byte)c); continue; }
                c = Next();
                switch (c)
                {
                    case 'b': Add(8); break; case 'f': Add(12); break; case 'n': Add(10); break; case 'r': Add(13); break; case 't': Add(9); break;
                    case 'u':
                        {
                            int code = 0; for (int i = 0; i < 4; i++) { int h = Next(); code = code * 16 + (h <= '9' ? h - '0' : (h | 32) - 'a' + 10); }
                            if (code >= 0xD800 && code < 0xDC00) { pending = code; break; }
                            if (code >= 0xDC00 && code < 0xE000 && pending >= 0) { code = 0x10000 + ((pending - 0xD800) << 10) + (code - 0xDC00); pending = -1; }
                            foreach (byte b in Utf8.GetBytes(char.ConvertFromUtf32(code >= 0xD800 && code < 0xE000 ? 0xFFFD : code))) Add(b);
                            break;
                        }
                    default: Add((byte)c); break;
                }
            }
            size = textCount - offset;
        }
        internal string String(long bits) => Utf8.GetString(text, (int)bits, (int)(bits >> 32));
        internal ulong UInt64(long bits)
        {
            int offset = (int)bits, size = (int)(bits >> 32); if (size == 0) throw Bad("empty number"); ulong value = 0;
            for (int i = 0; i < size; i++) { int digit = text[offset + i] - '0'; if (digit < 0 || digit > 9) throw Bad("unsigned number"); value = checked(value * 10 + (ulong)digit); }
            return value;
        }

        internal int KeyId(string name) => keyIds.TryGetValue(name, out int id) ? id : -1;
        // keyTable: open addressing, id + 1 per slot.
        int Key(byte[] source, int offset, int size)
        {
            uint hash = 2166136261; for (int i = 0; i < size; i++) hash = (hash ^ source[offset + i]) * 16777619;
            for (uint slot = hash; ; slot++)
            {
                int id = keyTable[slot & (uint)(keyTable.Length - 1)] - 1;
                if (id >= 0) { var key = keys[id]; if (key.Length == size) { int i = 0; while (i < size && key[i] == source[offset + i]) i++; if (i == size) return id; } continue; }
                var copy = new byte[size]; Array.Copy(source, offset, copy, 0, size); keys.Add(copy); keyIds[Utf8.GetString(copy)] = keys.Count - 1;
                if (keys.Count * 2 > keyTable.Length) Rehash(); else keyTable[slot & (uint)(keyTable.Length - 1)] = keys.Count;
                return keys.Count - 1;
            }
        }
        void Rehash()
        {
            keyTable = new int[keyTable.Length * 2];
            for (int id = 0; id < keys.Count; id++)
            {
                uint hash = 2166136261; foreach (byte b in keys[id]) hash = (hash ^ b) * 16777619;
                while (keyTable[hash & (uint)(keyTable.Length - 1)] != 0) hash++;
                keyTable[hash & (uint)(keyTable.Length - 1)] = id + 1;
            }
        }
    }
}
