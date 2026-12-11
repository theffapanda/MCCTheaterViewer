// Host-owned object lighting (docs/native-renderer.md "Host-owned object lighting", 11-22): the float32 helpers the
// JavaScript ports used (Math.fround around every operation). Every helper takes doubles so a caller can pass the
// float64 inputs the JS kept (subject poses, JSON numbers) and gets the same single rounding the JS applied:
// mul(a,b) = fround(fround(a) * fround(b)). The explicit casts force the per-operation rounding the C# spec otherwise
// leaves to the JIT (RyuJIT x64 uses scalar SSE singles, so they are no-ops in practice).
using System;
using System.Runtime.InteropServices;

namespace MCCTheaterViewer.NativeLighting
{
    internal static class Nl
    {
        public static float F(double v) => (float)v;
        public static float Mul(double a, double b) { float x = (float)a, y = (float)b; return (float)(x * y); }
        public static float Add(double a, double b) { float x = (float)a, y = (float)b; return (float)(x + y); }
        public static float Sub(double a, double b) { float x = (float)a, y = (float)b; return (float)(x - y); }
        public static float Div(double a, double b) { float x = (float)a, y = (float)b; return (float)(x / y); }
        public static float Sqrt(double v) => (float)Math.Sqrt(v);
        // JS Math.max/min: NaN wins; otherwise the larger (0 vs -0 by sign).
        public static double Max(double a, double b) => double.IsNaN(a) || double.IsNaN(b) ? double.NaN : (a > b ? a : (b > a ? b : (a == 0 && b == 0 ? (1 / a > 0 || 1 / b > 0 ? 0.0 : -0.0) : a)));
        public static double Min(double a, double b) => double.IsNaN(a) || double.IsNaN(b) ? double.NaN : (a < b ? a : (b < a ? b : (a == 0 && b == 0 ? (1 / a < 0 || 1 / b < 0 ? -0.0 : 0.0) : a)));
        public static float Max(float a, float b) => (float)Max((double)a, (double)b);
        public static float Min(float a, float b) => (float)Min((double)a, (double)b);
        // ((a1*b1)+(a0*b0))+(a2*b2): the native dot order the JS ports keep.
        public static float Dot3(float[] a, float[] b) => Add(Add(Mul(a[1], b[1]), Mul(a[0], b[0])), Mul(a[2], b[2]));
        public static float Length3(float[] v) => Sqrt(Add(Add(Mul(v[0], v[0]), Mul(v[1], v[1])), Mul(v[2], v[2])));
        // JS Math.hypot (V8 builtins/math.tq MathHypot): scale by the largest magnitude, Kahan-compensated sum of squares.
        public static double Hypot(double a, double b, double c)
        {
            double max = 0; bool nan = false;
            foreach (var v in new[] { a, b, c }) { double x = Math.Abs(v); if (double.IsNaN(x)) nan = true; else if (x > max) max = x; }
            if (double.IsPositiveInfinity(max)) return double.PositiveInfinity;
            if (nan) return double.NaN;
            if (max == 0) return 0;
            double sum = 0, compensation = 0;
            foreach (var v in new[] { a, b, c }) { double n = Math.Abs(v) / max; double summand = n * n - compensation; double preliminary = sum + summand; compensation = (preliminary - sum) - summand; sum = preliminary; }
            return Math.Sqrt(sum) * max;
        }
        // JS ToInt32 of a double (|0): modulo 2^32 with truncation; NaN / Infinity -> 0.
        public static int ToInt32(double v)
        {
            if (double.IsNaN(v) || double.IsInfinity(v)) return 0;
            double t = Math.Truncate(v); double m = t % 4294967296.0; if (m < 0) m += 4294967296.0;
            return unchecked((int)(uint)m);
        }
        // CVTTSS2SI: truncation; out of the signed 32-bit range gives INT_MIN.
        public static int TruncSs(float v) => v >= 2147483648f || v < -2147483648f || float.IsNaN(v) ? int.MinValue : (int)Math.Truncate((double)v);
        public static int FloatBits(float f) { var u = new FloatInt { F = f }; return u.I; }
        public static float FromBits(int i) { var u = new FloatInt { I = i }; return u.F; }
        [StructLayout(LayoutKind.Explicit)] private struct FloatInt { [FieldOffset(0)] public float F; [FieldOffset(0)] public int I; }
        public static float[] Floats3(double x, double y, double z) => new[] { (float)x, (float)y, (float)z };
        public static float[] Copy(float[] a) { var r = new float[a.Length]; Array.Copy(a, r, a.Length); return r; }
        public static double[] Copy(double[] a) { var r = new double[a.Length]; Array.Copy(a, r, a.Length); return r; }
        public static bool Finite(double v) => !double.IsNaN(v) && !double.IsInfinity(v);
        public static float Half(int bits)
        {
            // halo3-probes.js half(): exact in double (and in float).
            int sign = (bits & 32768) != 0 ? -1 : 1, exponent = (bits >> 10) & 31, mantissa = bits & 1023;
            if (exponent == 31) return mantissa != 0 ? float.NaN : (sign > 0 ? float.PositiveInfinity : float.NegativeInfinity);
            return (float)(sign * (exponent != 0 ? Math.Pow(2, exponent - 15) * (1 + mantissa / 1024.0) : mantissa * Math.Pow(2, -24)));
        }
    }
}
