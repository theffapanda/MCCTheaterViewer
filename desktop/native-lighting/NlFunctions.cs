// Ports of desktop/web/slice/native-particle-functions.js (the retail c_function_definition evaluator 18024FA50,
// periodic 1801712A8 and transition 1801713CC tables, scalar 1802500E4 and colour 1802501D0/1802506E0 outputs, the
// render-method animation 1802892FC/1802894B0), slice/native-object-functions.js (object function evaluation
// 1803463B0/180346118) and slice/native-material-functions.js (animatedMaterialParameter). The periodic and
// transition tables come from the browser (BLOBS), never recomputed here.
using System;
using System.Collections.Generic;
using static MCCTheaterViewer.NativeLighting.Nl;

namespace MCCTheaterViewer.NativeLighting
{
    internal sealed class FunctionTables { public byte[]? Periodic; public byte[]? Transition; }

    internal static class NativeFunctions
    {
        static readonly float PeriodicEntries = F(36.57143020629883), ByteScale = F(1.0 / 255), Epsilon = F(1e-4), TransitionStep = F(1.0 / 255), TransitionBias = F(.1);
        static float Unit(float v) { float m = v > 0 ? v : 0; return 1 > m ? m : 1; }
        static float Blend(float y, float z, float r) => F(y + F(F(z - y) * r));
        static float ReadF(byte[] b, int o) => BitConverter.ToSingle(b, o);

        public static float Periodic(FunctionTables tables, int type, float input)
        {
            if (type == 0) return 1;
            var table = tables.Periodic ?? throw new InvalidOperationException("Native periodic table unavailable");
            if (type < 0 || type > 11) throw new InvalidOperationException("Native periodic type " + type);
            float s = F(F(input) * PeriodicEntries), t = F(s % 1), whole = F(s - t); int i = ToInt32(Math.Truncate((double)F(whole + (whole >= 0 ? .5f : -.5f)))) & 1023, row = type * 1024;
            float a = F(table[row + i] * ByteScale); float b = F(table[row + ((i + 1) & 1023)] * ByteScale);
            if (type == 6 || type == 7) { if (a > .75 && b < .25) b = F(b + 1); float y = F(F(F(1 - t) * a) + F(b * t)); if (y > 1) y = F(y - 1); return y; }
            return F(F(F(1 - t) * a) + F(b * t));
        }
        public static float Transition(FunctionTables tables, int type, float input)
        {
            float x = 0 > input ? 0 : Math.Min(1, input); if (type == 0) return x;
            if (!(type >= 1 && type <= 7)) throw new InvalidOperationException("native transition " + type);
            var table = tables.Transition ?? throw new InvalidOperationException("Native transition table unavailable");
            float s = F(x * 1023), t = s % 1, w = F(s - TransitionBias); int i = (int)Math.Truncate((double)F(w + (w < 0 ? -.5f : .5f))), row = type * 1024;
            float y = F(table[row + i] * TransitionStep);
            if (i != 1023) y = F(F(F(table[row + i + 1] * TransitionStep) * t) + F(F(1 - t) * y));
            return Math.Max(y, 0) < 1 ? (y > 0 ? y : 0) : 1;
        }
        // 0x18024FA50: the opcode body from +0x20; the second (range) curve with flag 1; exclusion 8; clamp 4.
        public static float DefinitionCurve(FunctionTables tables, byte[] b, double input, double range)
        {
            float x = F(input), r = F(range); bool second = (b[1] & 1) != 0; float y = 0;
            float f(int o) => ReadF(b, o);
            float TransitionAt(int o, float xx) => F(F(Transition(tables, b[o], xx) * F(f(o + 8) - f(o + 4))) + f(o + 4));
            float PeriodicAt(int o, float xx) => F(F(Periodic(tables, b[o], F(F(xx * f(o + 4)) + f(o + 8))) * F(f(o + 16) - f(o + 12))) + f(o + 12));
            float Keys(int k, int s, int bas, int c, float xx) { float a0 = Unit(F(F(xx - f(k)) * f(s))), a1 = Unit(F(F(xx - f(k + 4)) * f(s + 4))), a2 = Unit(F(F(xx - f(k + 8)) * f(s + 8))); return F(F(F(F(a0 * f(c)) + f(bas)) + F(a1 * f(c + 4))) + F(a2 * f(c + 8))); }
            float Cubic(int o, float xx) { float x2 = F(xx * xx), x3 = F(x2 * xx); return F(F(F(F(x2 * f(o + 4)) + F(x3 * f(o))) + F(xx * f(o + 8))) + f(o + 12)); }
            float Exponent(float lo, float hi, float e, float xx) { if (F(Math.Abs(e)) < Epsilon || e < 0 && F(Math.Abs(xx)) < Epsilon) return 1; return F(F(F(Math.Pow(xx, e)) * F(hi - lo)) + lo); }
            float SignedPow(float p, float e) => p < 0 ? F(-F(Math.Pow(F(-p), e))) : F(Math.Pow(p, e));
            float Spline(int c, int o, float xx) { float p = SignedPow(F(F(xx - f(o)) / f(o + 4)), f(o + 8)), p2 = F(p * p), p3 = F(p2 * p); return F(F(F(F(p3 * f(c)) + F(p2 * f(c + 4))) + F(p * f(c + 8))) + f(c + 12)); }
            (float y, int end) Parts(int o, float xx)
            {
                int count = BitConverter.ToInt32(b, o); int s = o + 4; float yy = 0; bool found = false;
                for (int i = 0; i < count; i++)
                {
                    int type = b[s];
                    if (!found && f(s + 4) >= xx)
                    {
                        found = true;
                        if (type == 4) yy = F(F(xx * f(s + 8)) + f(s + 12));
                        else if (type == 7) { float x2 = F(xx * xx); yy = F(F(F(F(x2 * xx) * f(s + 8)) + F(x2 * f(s + 12))) + F(xx * f(s + 16))); yy = F(yy + f(s + 20)); }
                        else if (type == 10) { float p = SignedPow(F(F(xx - f(s + 24)) / f(s + 28)), f(s + 32)), p2 = F(p * p); yy = F(F(F(F(p2 * p) * f(s + 8)) + F(p2 * f(s + 12))) + F(p * f(s + 16))); yy = F(yy + f(s + 20)); }
                        else found = false;
                    }
                    s += type == 4 ? 16 : type == 7 ? 24 : 36;
                }
                return (yy, s);
            }
            switch (b[0])
            {
                case 0: y = x; break;
                case 1: y = second ? r : 0; break;
                case 2: y = TransitionAt(0x20, x); if (second) y = Blend(y, TransitionAt(0x2C, x), r); break;
                case 3: y = PeriodicAt(0x20, x); if (second) y = Blend(y, PeriodicAt(0x34, x), r); break;
                case 4: y = F(F(x * f(0x20)) + f(0x24)); if (second) y = Blend(y, F(F(x * f(0x28)) + f(0x2C)), r); break;
                case 5: y = Keys(0x44, 0x54, 0x60, 0x64, x); if (second) y = Blend(y, Keys(0x94, 0xA4, 0xB0, 0xB4, x), r); break;
                case 7: y = Cubic(0x20, x); if (second) y = Blend(y, Cubic(0x30, x), r); break;
                case 8: { var first = Parts(0x20, x); y = first.y; if (second) y = Blend(y, Parts(first.end, x).y, r); break; }
                case 9: y = Exponent(f(0x20), f(0x24), f(0x28), x); if (second) y = Blend(y, Exponent(f(0x2C), f(0x30), f(0x34), x), r); break;
                case 10: y = Spline(0x20, 0x30, x); if (second) y = Blend(y, Spline(0x3C, 0x4C, x), r); break;
            }
            if ((b[1] & 8) != 0 && y > f(0x14)) y = F(F(f(0x18) - f(0x14)) + y);
            if ((b[1] & 4) != 0) { y = y > 0 ? y : 0; if (F(y - 1) >= 0) y = 1; }
            return y;
        }
        // 0x1802500E4: colour definitions return y; scalars map clamp(y) (flag 4) onto [min, max].
        public static float DefinitionScalar(byte[] b, float y)
        {
            if (b[2] != 0) return y; float lo = ReadF(b, 4), hi = ReadF(b, 8); if ((b[1] & 4) != 0) y = Unit(y); return F(F(F(hi - lo) * y) + lo);
        }
        static int ColorRound(float n) => ToInt32(Math.Truncate((double)F(F((n >= 0 ? 1 : -1) * .5f) + n))) & 255;
        static uint MixColor(uint c0, uint c1, float t) { uint o = 0; for (int k = 0; k < 32; k += 8) o |= (uint)ColorRound(F(F(((c0 >> k) & 255) * F(1 - t)) + F(((c1 >> k) & 255) * t))) << k; return o; }
        static readonly int[] ColorOffsets3 = { 4, 8, 16 }, ColorOffsets4 = { 4, 8, 12, 16 };
        static uint ColorSegments(byte[] b, float y, int n, int[] offsets)
        {
            float s = F(Unit(y) * n), fl = F(Math.Floor(s)); int i = ToInt32(Math.Truncate((double)F(fl + (fl >= 0 ? .5f : -.5f)))); float t = F(s - i); if (i >= n) { i = n - 1; t = 1; }
            return MixColor(BitConverter.ToUInt32(b, offsets[i]), BitConverter.ToUInt32(b, offsets[i + 1]), t);
        }
        public static float[] DefinitionColor(byte[] b, float y)
        {
            uint packed;
            if (b[0] == 1 && !((b[1] & 1) != 0 && b[2] > 1)) packed = BitConverter.ToUInt32(b, 4);
            else switch (b[2])
            {
                case 0: { int g = ColorRound(F(Unit(y) * 255)); packed = (uint)(0xFF000000 | (uint)g << 16 | (uint)g << 8 | (uint)g); break; }
                case 1: packed = BitConverter.ToUInt32(b, 4); break;
                case 2: packed = MixColor(BitConverter.ToUInt32(b, 4), BitConverter.ToUInt32(b, 16), Unit(y)); break;
                case 3: packed = ColorSegments(b, y, 2, ColorOffsets3); break;
                case 4: packed = ColorSegments(b, y, 3, ColorOffsets4); break;
                default: packed = 0xFFFFFFFF; break;
            }
            return new[] { F(((packed >> 16) & 255) * ByteScale), F(((packed >> 8) & 255) * ByteScale), F((packed & 255) * ByteScale) };
        }
        public static float RenderMethodTimeInput(byte[] b, double period, double seconds) { float x = F(F(seconds) / F(period)); if (b[0] != 3) x = F(x % 1); return x; }
        // Types: 0 value, 1 colour, 2 scale uniform, 3 scale x, 4 scale y, 5 translation x, 6 translation y, 7 frame, 8 alpha.
        public static void RouteRenderMethodAnimation(double[] target, int type, float[] value)
        {
            switch (type)
            {
                case 0: case 3: target[0] = value[0]; break;
                case 1: target[0] = value[0]; target[1] = value[1]; target[2] = value[2]; break;
                case 2: target[0] = value[0]; target[1] = value[0]; break;
                case 4: target[1] = value[0]; break; case 5: target[2] = value[0]; break; case 6: case 8: target[3] = value[0]; break; case 7: break;
                default: throw new InvalidOperationException("Render method animation type " + type);
            }
        }
        // evaluateTagProperty for a bare curve ({Function:{Data}}: input and range both read inputs[0]; scalar output).
        public static float TagCurve(FunctionTables tables, byte[] b, double input)
        {
            double clamped = Math.Max(0, Math.Min(1, input)); if (double.IsNaN(input)) clamped = double.NaN;
            float y = DefinitionCurve(tables, b, clamped, input); return DefinitionScalar(b, y);
        }
    }

    // One object function definition (the exported Functions block entry).
    internal sealed class ObjectFunctionDefinition
    {
        public int Flags, ImportValue, ExportValue, TurnOffValue, ScaleByValue; public string ImportName = "", ExportName = "", TurnOffName = "", ScaleByName = ""; public float MinimumValue; public byte[] Data = Array.Empty<byte>();
    }
    internal sealed class MaterialAnimationFunction { public int Type; public double Period; public string Input = "", Range = ""; public byte[] Data = Array.Empty<byte>(); }

    internal static class ObjectFunctions
    {
        const int StringOne = 0x24c, StringZero = 0x24d;
        static double Clamp01(double x) => x > 0 ? (x < 1 ? x : 1) : 0;
        static float Lerp(float a, float b, float t) => F(a + F(F(b - a) * t));

        // 18024FA50 periodic branch + 18025003B exclusion / clamp + 1802500E4 scalar mapping.
        static float EvaluatePeriodicDefinition(FunctionTables tables, byte[] b, double x, float range)
        {
            float r(int o) => BitConverter.ToSingle(b, o);
            if (b[0] != 3) throw new InvalidOperationException("Not a periodic function");
            if (b[2] != 0) throw new InvalidOperationException("Periodic colour output unsupported");
            float y = Lerp(r(0x2c), r(0x30), NativeFunctions.Periodic(tables, b[0x20], F(F(F(x) * r(0x24)) + r(0x28))));
            if ((b[1] & 1) != 0) { float y2 = Lerp(r(0x40), r(0x44), NativeFunctions.Periodic(tables, b[0x34], F(F(F(x) * r(0x38)) + r(0x3c)))); y = F(y + F(F(y2 - y) * range)); }
            if ((b[1] & 8) != 0 && y > r(0x14)) y = F(F(r(0x18) - r(0x14)) + y);
            if ((b[1] & 4) != 0) y = (float)Clamp01(y);
            return Lerp(r(4), r(8), (b[1] & 4) != 0 ? (float)Clamp01(y) : y);
        }

        public static double Evaluate(FunctionTables tables, Dictionary<string, ObjectFunctionDefinition>? byExport, string exportName, Dictionary<string, double> imports, double gameSeconds, out bool active)
        {
            var stack = new HashSet<ObjectFunctionDefinition>();
            (double value, bool active) Lookup(int value, string name)
            {
                if (value == 0 || name == "invalid") return (1, true);
                if (value == StringOne) return (1, true);
                if (value == StringZero) return (0, false);
                if (imports.TryGetValue(name, out var v)) { double c = Clamp01(v); return (c, c > 0); }
                if (byExport == null || !byExport.TryGetValue(name, out var fn)) throw new InvalidOperationException("Native object function input " + name + " unavailable");
                return Eval(fn);
            }
            (double value, bool active) Eval(ObjectFunctionDefinition fn)
            {
                if (stack.Contains(fn)) throw new InvalidOperationException("Recursive object function " + fn.ExportName);
                stack.Add(fn);
                try
                {
                    int flags = fn.Flags; var data = fn.Data; if (data.Length == 0) throw new InvalidOperationException("Native function data required"); int type = data[0];
                    if ((flags & 8) != 0) throw new InvalidOperationException("Native random time offset (flag 3) requires the object datum");
                    bool mappingControlsActive = (flags & 2) == 0;
                    var input = Lookup(fn.ImportValue, fn.ImportName);
                    Func<double>? lazy = null; double value = 0; bool isActive = input.active;
                    if (type == 3)
                    {
                        if (!Finite(gameSeconds)) throw new InvalidOperationException("Native game time required");
                        double iv = input.value; lazy = () => F(iv * EvaluatePeriodicDefinition(tables, data, gameSeconds, 1));
                    }
                    else if (!input.active && !mappingControlsActive) value = input.value;
                    else
                    {
                        double x = (flags & 1) != 0 ? F(1 - input.value) : input.value;
                        value = NativeFunctions.TagCurve(tables, data, x);
                        if (mappingControlsActive) isActive = value > 0;
                    }
                    if (fn.ScaleByValue != 0 && fn.ScaleByName != "invalid")
                    {
                        var s = Lookup(fn.ScaleByValue, fn.ScaleByName);
                        if (lazy != null) { var inner = lazy; lazy = () => F(inner() * s.value); } else value = F(value * s.value);
                        isActive = isActive && s.active;
                    }
                    double Resolve() => lazy != null ? lazy() : value;
                    if (isActive && fn.MinimumValue > 0) isActive = Resolve() > fn.MinimumValue;
                    bool on = (flags & 4) != 0 ? true : isActive;
                    if (fn.TurnOffValue != 0 && fn.TurnOffName != "invalid") { if (on) { var t = Lookup(fn.TurnOffValue, fn.TurnOffName); on = t.active && ((flags & 0x20) == 0 || t.value != 0); } }
                    return (on || (flags & 0x10) != 0 ? Clamp01(Resolve()) : 0, on);
                }
                finally { stack.Remove(fn); }
            }
            if (byExport == null || !byExport.TryGetValue(exportName, out var root)) throw new InvalidOperationException("Object function " + exportName + " absent");
            var result = Eval(root); active = result.active; return result.value;
        }

        // render_method_submit 1802892FC/1802894B0: unnamed inputs use game time; named inputs the owner's object functions.
        public static double[] AnimatedMaterialParameter(FunctionTables tables, double[] source, List<MaterialAnimationFunction> functions, double gameSeconds, Func<string, double> objectInput)
        {
            var o = Copy(source);
            foreach (var fn in functions)
            {
                if (fn.Type < 0 || fn.Type > 8 || fn.Type == 7) throw new InvalidOperationException("Unsupported material constant animation type " + fn.Type);
                var bytes = fn.Data; if (bytes.Length < 32) throw new InvalidOperationException("Invalid material animation");
                float[] result;
                if (fn.Input.Length == 0 && fn.Range.Length == 0)
                {
                    float y = NativeFunctions.DefinitionCurve(tables, bytes, NativeFunctions.RenderMethodTimeInput(bytes, fn.Period, gameSeconds), 0);
                    result = fn.Type == 1 ? NativeFunctions.DefinitionColor(bytes, y) : new[] { NativeFunctions.DefinitionScalar(bytes, y) };
                }
                else
                {
                    double x = fn.Input.Length != 0 ? objectInput(fn.Input) : 1, r = fn.Range.Length != 0 ? objectInput(fn.Range) : 1;
                    if (!Finite(x) || !Finite(r)) throw new InvalidOperationException("Material object input unavailable: " + (fn.Input.Length != 0 ? fn.Input : fn.Range));
                    float y = NativeFunctions.DefinitionCurve(tables, bytes, x, r);
                    result = fn.Type == 1 ? NativeFunctions.DefinitionColor(bytes, y) : new[] { NativeFunctions.DefinitionScalar(bytes, y) };
                }
                NativeFunctions.RouteRenderMethodAnimation(o, fn.Type, result);
            }
            return o;
        }
    }
}
