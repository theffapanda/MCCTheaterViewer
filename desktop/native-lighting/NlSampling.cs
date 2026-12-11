// Ports of desktop/web/halo3-lightmap-sampling.js (CPU lightmap sampling 246c70/246f04/26f57c over the paired BC3
// arrays, 22ab88) and halo3-material-sampling.js (CPU material queries 2a392c/2a384c/22b054: authored mips, curves).
using System;
using System.Collections.Generic;
using static MCCTheaterViewer.NativeLighting.Nl;

namespace MCCTheaterViewer.NativeLighting
{
    internal sealed class Bc3Array { public int Width, Height, Layers, LayerBytes; public byte[] Data = Array.Empty<byte>(); public int DataOffset; }

    internal static class LightmapSampling
    {
        static uint U32(byte[] b, int o) => BitConverter.ToUInt32(b, o);
        public static Bc3Array ReadDds(byte[] bytes)
        {
            if (bytes.Length < 148) throw new InvalidOperationException("Original DX10 BC3 array required");
            if (U32(bytes, 0) != 0x20534444 || U32(bytes, 4) != 124 || U32(bytes, 84) != 0x30315844 || U32(bytes, 128) != 77 || U32(bytes, 132) != 3 || U32(bytes, 136) != 0 || U32(bytes, 28) > 1) throw new InvalidOperationException("Only original linear BC3 mip0 arrays are bound");
            int width = (int)U32(bytes, 16), height = (int)U32(bytes, 12), layers = (int)U32(bytes, 140), layerBytes = ((width + 3) / 4) * ((height + 3) / 4) * 16;
            if (width == 0 || height == 0 || layers == 0 || 148 + (long)layers * layerBytes != bytes.Length) throw new InvalidOperationException("Native BC3 array dimensions mismatch");
            return new Bc3Array { Width = width, Height = height, Layers = layers, LayerBytes = layerBytes, Data = bytes, DataOffset = 148 };
        }
        // Returns [alpha, r, g, b] as 0..255 integers.
        public static int[] DecodeBc3(byte[] data, int offset, int x, int y)
        {
            int Word(int o) => data[o] | data[o + 1] << 8;
            int[] Expand(int w) { int b = (w & 31) << 3, g = ((w >> 5) & 63) << 2, r = (w >> 11) << 3; return new[] { r | r >> 5, g | g >> 6, b | b >> 5 }; }
            var a = Expand(Word(offset + 8)); var b2 = Expand(Word(offset + 10)); int pixel = y * 4 + x;
            var colors = new[] { a, b2, new[] { (2 * a[0] + b2[0] + 1) / 3, (2 * a[1] + b2[1] + 1) / 3, (2 * a[2] + b2[2] + 1) / 3 }, new[] { (2 * b2[0] + a[0] + 1) / 3, (2 * b2[1] + a[1] + 1) / 3, (2 * b2[2] + a[2] + 1) / 3 } };
            uint colorBits = (uint)(data[offset + 12] | data[offset + 13] << 8 | data[offset + 14] << 16 | data[offset + 15] << 24);
            var color = colors[(int)((colorBits >> (pixel * 2)) & 3)];
            int a0 = data[offset], a1 = data[offset + 1]; var alpha = new List<int> { a0, a1 };
            if (a0 > a1) for (int i = 1; i <= 6; i++) alpha.Add(((7 - i) * a0 + i * a1) / 7);
            else { for (int i = 1; i <= 4; i++) alpha.Add(((5 - i) * a0 + i * a1) / 5); alpha.Add(0); alpha.Add(255); }
            int half = y < 2 ? offset + 2 : offset + 5; int alphaBits = data[half] | data[half + 1] << 8 | data[half + 2] << 16, ai = (alphaBits >> (((y & 1) * 4 + x) * 3)) & 7;
            return new[] { alpha[ai], color[0], color[1], color[2] };
        }
        public static float[] SampleArray(Bc3Array texture, float[] uv, int layer)
        {
            if (layer < 0 || layer >= texture.Layers) throw new InvalidOperationException("Native lightmap array layer and UV required");
            int x = (int)Min(texture.Width - 1, Max(0, Math.Floor(Mul(texture.Width, uv[0])))), y = (int)Min(texture.Height - 1, Max(0, Math.Floor(Mul(texture.Height, uv[1]))));
            int offset = texture.DataOffset + layer * texture.LayerBytes + ((y / 4) * ((texture.Width + 3) / 4) + x / 4) * 16;
            var d = DecodeBc3(texture.Data, offset, x & 3, y & 3);
            return new[] { F(d[0] / 255.0), F(d[1] / 255.0), F(d[2] / 255.0), F(d[3] / 255.0) };
        }
        // 22ab88: paired DXT5 layers reconstruct the RGB first-order coefficients and the dominant intensity.
        public static Probe SampleProbe(Bc3Array coefficients, Bc3Array intensity, double[] scales, float[] uv, out float[] lightingIntensity, out float[][] lightingCoefficients)
        {
            if (coefficients.Layers != 8 || intensity.Layers != 2 || scales.Length < 5) throw new InvalidOperationException("Native paired lightmap arrays and five authored scales required");
            float[] Pair(Bc3Array texture, int layer, double scale)
            {
                var a = SampleArray(texture, uv, layer); var b = SampleArray(texture, uv, layer + 1); float factor = Mul(Mul(b[0], a[0]), scale);
                var r = new float[3]; for (int i = 1; i <= 3; i++) { float sum = Sub(Add(b[i], a[i]), .5); r[i - 1] = Mul(Sub(Add(sum, sum), 1), factor); }
                return r;
            }
            lightingCoefficients = new[] { Pair(coefficients, 0, scales[0]), Pair(coefficients, 2, scales[1]), Pair(coefficients, 4, scales[2]), Pair(coefficients, 6, scales[3]) };
            lightingIntensity = Pair(intensity, 0, scales[4]);
            return Probes.ExpandSurfaceLighting(lightingIntensity, lightingCoefficients);
        }
    }

    internal sealed class MaterialTexture
    {
        public int Width, Height, Mipmaps, FormatValue, CurveValue; public byte[] Data = Array.Empty<byte>(); public int DataOffset;
        public int[] LevelWidth = Array.Empty<int>(), LevelHeight = Array.Empty<int>(); public long[] LevelOffset = Array.Empty<long>(), LevelSize = Array.Empty<long>();
    }
    internal sealed class MaterialTextureRecord { public int TagId, Submap; public string File = ""; public int Width, Height, Mipmaps, FormatValue, CurveValue; public string Type = ""; }

    internal static class MaterialSampling
    {
        static uint U32(byte[] b, int o) => BitConverter.ToUInt32(b, o);
        public static MaterialTexture ReadDds(byte[] bytes, MaterialTextureRecord m)
        {
            int format = m.FormatValue; int dxgi = format == 11 ? 87 : format == 14 ? 71 : format == 16 ? 77 : -1;
            if (bytes.Length < 148 || U32(bytes, 0) != 0x20534444 || U32(bytes, 4) != 124 || U32(bytes, 84) != 0x30315844 || U32(bytes, 128) != (uint)dxgi || U32(bytes, 132) != 3 || U32(bytes, 136) != 0 || U32(bytes, 140) != 1 || m.Type != "Texture2D") throw new InvalidOperationException("Original supported 2D material DDS required");
            if (U32(bytes, 16) != (uint)m.Width || U32(bytes, 12) != (uint)m.Height || Math.Max(1, (int)U32(bytes, 28)) != m.Mipmaps + 1) throw new InvalidOperationException("Original material mip metadata mismatch");
            var t = new MaterialTexture { Width = m.Width, Height = m.Height, Mipmaps = m.Mipmaps, FormatValue = format, CurveValue = m.CurveValue, Data = bytes, DataOffset = 148, LevelWidth = new int[m.Mipmaps + 1], LevelHeight = new int[m.Mipmaps + 1], LevelOffset = new long[m.Mipmaps + 1], LevelSize = new long[m.Mipmaps + 1] };
            double offset = 0;
            for (int i = 0; i <= m.Mipmaps; i++)
            {
                int width = Math.Max(1, m.Width >> i), height = Math.Max(1, m.Height >> i);
                if (format != 11) { width = (width + 3) & ~3; height = (height + 3) & ~3; }
                double size = width * (double)height * (format == 11 ? 4 : format == 14 ? .5 : 1);
                t.LevelWidth[i] = width; t.LevelHeight[i] = height; t.LevelOffset[i] = (long)offset; t.LevelSize[i] = (long)size; offset += size;
            }
            if ((long)offset != bytes.Length - 148) throw new InvalidOperationException("Original material mip payload size mismatch");
            return t;
        }
        static int[] Bc1(byte[] data, int o, int x, int y)
        {
            int Word(int p) => data[p] | data[p + 1] << 8;
            int[] Expand(int w) { int r = (w >> 11) << 3, g = ((w >> 5) & 63) << 2, b = (w & 31) << 3; return new[] { 255, r | r >> 5, g | g >> 6, b | b >> 5 }; }
            int a = Word(o), b2 = Word(o + 2); var p = Expand(a); var q = Expand(b2);
            int[][] colors = a > b2
                ? new[] { p, q, new[] { (2 * p[0] + q[0] + 1) / 3, (2 * p[1] + q[1] + 1) / 3, (2 * p[2] + q[2] + 1) / 3, (2 * p[3] + q[3] + 1) / 3 }, new[] { (2 * q[0] + p[0] + 1) / 3, (2 * q[1] + p[1] + 1) / 3, (2 * q[2] + p[2] + 1) / 3, (2 * q[3] + p[3] + 1) / 3 } }
                : new[] { p, q, new[] { (p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2, (p[3] + q[3]) / 2 }, new[] { 0, 0, 0, 0 } };
            uint bits = (uint)(data[o + 4] | data[o + 5] << 8 | data[o + 6] << 16 | data[o + 7] << 24); return colors[(int)((bits >> ((y * 4 + x) * 2)) & 3)];
        }
        // Returns [a, r, g, b] floats after the authored curve.
        public static float[] Sample(MaterialTexture texture, float[] uv, int mip, bool clamp)
        {
            int level = Math.Min(texture.Mipmaps, Math.Max(0, mip)); int lw = texture.LevelWidth[level], lh = texture.LevelHeight[level];
            int Address(float value, int size) { int i = (int)Math.Floor(Mul(size, value)); return clamp ? Math.Max(0, Math.Min(size - 1, i)) : i - (int)Math.Truncate((double)Mul(Math.Floor(Div(i, size)), size)); }
            int x = Address(uv[0], lw), y = Address(uv[1], lh); var data = texture.Data; long baseOffset = texture.DataOffset + texture.LevelOffset[level];
            if (texture.LevelOffset[level] + texture.LevelSize[level] > data.Length - texture.DataOffset) throw new InvalidOperationException("Original resource does not contain the requested complete mip");
            int[] color;
            if (texture.FormatValue == 11) { int o = (int)(baseOffset + ((long)y * lw + x) * 4); color = new int[] { data[o + 3], data[o + 2], data[o + 1], data[o] }; }
            else { int o = (int)(baseOffset + ((long)(y / 4) * (lw / 4) + x / 4) * (texture.FormatValue == 14 ? 8 : 16)); color = texture.FormatValue == 14 ? Bc1(data, o, x & 3, y & 3) : LightmapSampling.DecodeBc3(data, o, x & 3, y & 3); }
            var c = new float[4]; for (int i = 0; i < 4; i++) c[i] = Div(color[i], 255);
            if (texture.CurveValue == 2) for (int i = 1; i < 4; i++) c[i] = Mul(Math.Abs(c[i]), c[i]);
            else if (texture.CurveValue == 5) for (int i = 1; i < 4; i++) c[i] = F(Math.Pow(c[i], F(2.200000047683716)));
            if (texture.CurveValue == 1) for (int i = 1; i < 4; i++) { float v = c[i]; c[i] = (float)Max(Max(Div(Sub(v, 0), 4.000039100646973), Div(Sub(v, .12499412149190903), 2.0000314712524414)), Max(Div(Sub(v, .25000351667404175), 1.0000157356262207), Div(Sub(v, .49999216198921204), .5000078082084656))); }
            return c;
        }
    }
}
