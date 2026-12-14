using System;

namespace MCCTheaterViewer.NativeLighting
{
    // Effects move step 3 (12-11): shot contrail ribbons built on the host. Port of slice/native-shot-effects.js (the per-command vertex
    // loop) with slice/native-contrail-geometry.js (contrailBasis, contrailSection, contrailUv) and three's Vector3 arithmetic, in the
    // browser's float64 order, so the 20-float vertices (native-view-objects.js fillEffectVertices) match the browser's bit for bit.
    // The browser keeps everything per contrail (properties, ray, clipping, segment count) and sends one record (f64, native-view-objects.js
    // CONTRAIL_WORDS): 0-2 origin, 3-5 unit direction, 6 distance, 7 path offset, 8-10 eye, 11 size, 12 cos, 13 sin, 14-16 colour x
    // intensity, 17 alpha, 18 edge alpha, 19 time (s), 20 segments, 21 strips, 22 shape (0 other, 1 aligned ribbon, 2 cross, 3 ngon),
    // 23 ngon sides, 24-25 tiling, 26-27 scroll, 28 origin faded, 29 origin fade cutoff, 30 origin fade range (max'd), 31 0, then for an
    // ngon (sides + 1) x {shift x, shift y, uv offset} (the browser's Math.cos / Math.sin, never re-derived here).
    public static class NlContrails
    {
        public const int Words = 32;

        static double Clamp01(double x) => JsMax(0, JsMin(1, x));
        static bool NegZero(double v) => v == 0 && BitConverter.DoubleToInt64Bits(v) != 0;
        static double JsMin(double a, double b) { if (double.IsNaN(a) || double.IsNaN(b)) return double.NaN; if (a == 0 && b == 0) return NegZero(a) || NegZero(b) ? -0.0 : 0.0; return a < b ? a : b; }
        static double JsMax(double a, double b) { if (double.IsNaN(a) || double.IsNaN(b)) return double.NaN; if (a == 0 && b == 0) return NegZero(a) && NegZero(b) ? -0.0 : 0.0; return a > b ? a : b; }

        // Vertex count the record describes (strips x segments x 6), -1 when malformed.
        public static int VertexCount(double[] p, int words)
        {
            if (words < Words) return -1;
            double segments = p[20], strips = p[21];
            if (!(segments >= 1 && segments <= 1 << 20 && strips >= 1 && strips <= 256) || segments != Math.Floor(segments) || strips != Math.Floor(strips)) return -1;
            if (p[22] == 3 && (p[23] < 3 || p[23] != Math.Floor(p[23]) || words < Words + ((int)p[23] + 1) * 3)) return -1;
            long n = (long)segments * (long)strips * 6; return n > 1 << 24 ? -1 : (int)n;
        }

        // three: crossVectors, normalize (divideScalar(length() || 1) = multiplyScalar(1 / s)).
        static void Cross(double ax, double ay, double az, double bx, double by, double bz, out double x, out double y, out double z) { x = ay * bz - az * by; y = az * bx - ax * bz; z = ax * by - ay * bx; }
        static void Normalize(ref double x, ref double y, ref double z) { double l = Math.Sqrt(x * x + y * y + z * z); double s = 1 / (l == 0 || double.IsNaN(l) ? 1 : l); x *= s; y *= s; z *= s; }

        // Expand one record into out (count x 20 floats from 0).
        public static void Expand(double[] p, int count, float[] o)
        {
            double ox = p[0], oy = p[1], oz = p[2], dx = p[3], dy = p[4], dz = p[5], distance = p[6], pathOffset = p[7], ex = p[8], ey = p[9], ez = p[10];
            double size = p[11], cos = p[12], sin = p[13], red = p[14], green = p[15], blue = p[16], alpha = p[17], edgeAlpha = p[18], time = p[19];
            int segments = (int)p[20], strips = (int)p[21], shape = (int)p[22], sides = (int)p[23];
            double tx = p[24], ty = p[25], sx = p[26], sy = p[27]; bool faded = p[28] != 0; double cutoff = p[29], range = p[30];
            bool ribbon = shape == 1;
            // Per (along, offset) point: position, centre, ribbon k.
            var pts = new double[4 * 8];
            int v = 0;
            for (int strip = 0; strip < strips; strip++)
                for (int i = 0; i < segments; i++)
                {
                    double a = distance * i / segments, b = distance * (i + 1) / segments;
                    for (int q = 0; q < 2; q++)
                    {
                        double along = q == 0 ? a : b;
                        double cx = ox + dx * along, cy = oy + dy * along, cz = oz + dz * along;
                        // contrailBasis
                        double f0, f1, f2, s0, s1, s2;
                        if (ribbon) Cross(cx - ex, cy - ey, cz - ez, dx, dy, dz, out f0, out f1, out f2);
                        else Cross(dx, dy, dz, 0, 0, 1, out f0, out f1, out f2);
                        if (!ribbon && f0 * f0 + f1 * f1 + f2 * f2 == 0) { f0 = 0; f1 = 1; f2 = 0; s0 = 1; s1 = 0; s2 = 0; }
                        else { Normalize(ref f0, ref f1, ref f2); Cross(f0, f1, f2, dx, dy, dz, out s0, out s1, out s2); Normalize(ref s0, ref s1, ref s2); }
                        // rotated[0] = a0*cos + a1*sin, rotated[1] = a0*(-sin) + a1*cos (clone().multiplyScalar then addScaledVector)
                        double r0x = f0 * cos, r0y = f1 * cos, r0z = f2 * cos; r0x += s0 * sin; r0y += s1 * sin; r0z += s2 * sin;
                        double ns = -sin; double r1x = f0 * ns, r1y = f1 * ns, r1z = f2 * ns; r1x += s0 * cos; r1y += s1 * cos; r1z += s2 * cos;
                        for (int off = 0; off < 2; off++)
                        {
                            double h0, h1; Section(p, shape, sides, strip, off, out h0, out h1, out _);
                            double px = cx, py = cy, pz = cz; double k0 = h0 * size, k1 = h1 * size;
                            px += r0x * k0; py += r0y * k0; pz += r0z * k0; px += r1x * k1; py += r1y * k1; pz += r1z * k1;
                            int at = (q * 2 + off) * 8;
                            pts[at] = px; pts[at + 1] = py; pts[at + 2] = pz; pts[at + 3] = cx; pts[at + 4] = cy; pts[at + 5] = cz;
                            pts[at + 6] = (h0 * cos - h1 * sin) * size; pts[at + 7] = (h0 * sin + h1 * cos) * size;
                        }
                    }
                    for (int t = 0; t < 6; t++)
                    {
                        int index = t == 0 ? 0 : t == 1 ? 1 : t == 2 ? 2 : t == 3 ? 2 : t == 4 ? 1 : 3;
                        double along = index < 2 ? a : b, length = along + pathOffset;
                        double fade = faded ? Clamp01((length - cutoff) / range) : 1;
                        Section(p, shape, sides, strip, index % 2, out _, out _, out double uvOffset);
                        double u = length * tx + sx * time, w = (uvOffset - .5) * ty + .5 + sy * time;
                        int at = index * 8, r = v * 20;
                        o[r] = (float)pts[at]; o[r + 1] = (float)pts[at + 1]; o[r + 2] = (float)pts[at + 2];
                        o[r + 3] = (float)red; o[r + 4] = (float)green; o[r + 5] = (float)blue; o[r + 6] = (float)Clamp01(alpha * fade * edgeAlpha);
                        o[r + 7] = (float)u; o[r + 8] = (float)w; o[r + 9] = 0; o[r + 10] = 0; o[r + 11] = 1;
                        o[r + 12] = (float)pts[at + 3]; o[r + 13] = (float)pts[at + 4]; o[r + 14] = (float)pts[at + 5];
                        o[r + 15] = (float)dx; o[r + 16] = (float)dy; o[r + 17] = (float)dz;
                        o[r + 18] = (float)pts[at + 6]; o[r + 19] = (float)pts[at + 7];
                        if (++v >= count) return;
                    }
                }
        }

        // contrailSection: ngon from the browser's table; cross strip 1 [0, offset - .5]; otherwise [offset - .5, 0]; uv offset = offset.
        static void Section(double[] p, int shape, int sides, int strip, int offset, out double h0, out double h1, out double uv)
        {
            if (shape == 3) { int k = Words + (strip + offset) * 3; h0 = p[k]; h1 = p[k + 1]; uv = p[k + 2]; return; }
            if (shape == 2 && strip == 1) { h0 = 0; h1 = offset - .5; } else { h0 = offset - .5; h1 = 0; }
            uv = offset;
        }
    }
}
