// Host stepping of screen-facing particle layers (effects move, step 1, 12-11): a port of desktop/web/slice/equipment-particles.js
// (births, emission, 60 Hz integration, presented state) and particle-row-layout.js writeSampleRow, plus the compiled GPU property
// path of native-particle-functions.js (evaluateFunction / evaluateProperty / mapRange). The page sends each layer's definition
// once (every number as its float64 bits, so nothing is re-parsed) and per tick only {layer, seed, age, clock, transform} per
// emitter; the rows the browser built before are written here. Tag curves go through NativeFunctions (NlFunctions.cs).
// Arithmetic follows the JS order in doubles; rows are stored as float32 as the browser's Float32Array stores them.
using System;
using System.Collections.Generic;
using System.Text;
using System.Text.Json;

namespace MCCTheaterViewer.NativeLighting
{
    internal sealed class ParticleTagProperty { public byte[] Data = Array.Empty<byte>(); public int Input, Range, Modifier, ModifierInput; }
    internal sealed class ParticleGpuFunction { public double Type, Domain, Min, Max, Flags, ExcludeMin, ExcludeMax; public double[] Innards = Array.Empty<double>(); }

    internal sealed class ParticleBirth
    {
        public long Index, Seed, SystemSeed; public double Born, Life, Rotation, RotationRate, FrameRate; public double[] Direction = null!; public bool Still;
        public double[] Position = null!, Velocity = null!;
        // Pending: only the life is evaluated (what the emission history needs); the rest is built when a row first presents the
        // birth (ParticlePrograms.Complete). PendingDuration: the duration its birth inputs were taken with.
        public bool Pending; public double PendingDuration;
        // The step forces that read neither the particle age nor the system age (inputs 0, 1): constant for the birth (ParticlePrograms.Advance).
        public bool ForcesKnown; public double GravityConstant, FrictionConstant, Accel0, Accel1, Accel2;
        public double[]? Inputs;
        // Integration prefix: completed 60 Hz steps from birth, keyed by the birth transform (null: local coordinates).
        public int PrefixSteps = -1; public double[]? PrefixSignature; public double[] PrefixPosition = null!, PrefixVelocity = null!; public double PrefixSpin, PrefixSpinRate;
    }

    internal sealed class ParticleBirths
    {
        public readonly List<ParticleBirth> List = new(); public double End, MaxLife;
        // Incremental (untimed) emission state; null for a duration-keyed history.
        public bool Incremental; public double[]? A; public double Carry; public long NextIndex; public long Tick; public List<ParticleBirth>? Active;
    }

    internal sealed class ParticleLayer
    {
        public int Id;
        public double[][] GpuProps = Array.Empty<double[]>(); public ParticleGpuFunction[] GpuFunctions = Array.Empty<ParticleGpuFunction>(); public double[][] Colors = Array.Empty<double[]>();
        public ParticleTagProperty? Life, Velocity, Radius, Angle, Direction, Translation, RotationRate, AnimationRate, Count, Rate, MaxCount, Gravity, Friction;
        public readonly List<ParticleTagProperty> AllTagProperties = new();
        public int Shape, AppearanceFlags, AnimationFlags, Style;
        public double[] DirectionStart = new double[2], DirectionEnd = new double[2], TranslationStart = new double[3], TranslationEnd = new double[3];
        public double[][] Frames = Array.Empty<double[]>(); public double[] Bounds = { -1, -1, 2, 2 }; public double UvScroll0, UvScroll1;
        public double Delay, Duration, EmissionEnd = double.NaN, NearRange, NearCutoff; public bool Timed, Looping, Model, FrameBlend, World;
        public bool HasScaleA, HasScaleB; public double ScaleA, ScaleB;
        // Births per (seed, duration[, emission end]) / per seed (incremental), bounded LRU of 32 as the browser keeps.
        public readonly Dictionary<(long, double, double, bool), ParticleBirths> Births = new(); public readonly List<(long, double, double, bool)> BirthOrder = new();
        public bool? SystemAgePhysics, UsesInput1, BirthInput1, AccelConstant, GravityIsConstant, FrictionIsConstant;
        // Effect layers (grenade-effects.js row layers, step 2): kind 2. Phys2 is evaluated by the browser but unused; it still feeds the
        // displacement signature. DepIds: particle-displacement.js inputDependencies (input 0 removed, sorted).
        public int Kind = 1; public ParticleTagProperty? Phys2, SpinFriction; public bool? SpinConstantZero; public int[] DepIds = Array.Empty<int>();
        public bool UvOption, OneShot, Backwards, RandomU, RandomV, Iaa; public double[] Origin = new double[3]; public double StartUv = 1, EndUv = 1;
    }

    // One effect particle's birth facts (grenade-effects.js, constant for its life; sent once): see ParticlePrograms.BirthWords.
    internal sealed class EffectBirth
    {
        public readonly double[] C = new double[ParticlePrograms.BirthWords]; public readonly double[] Inputs = new double[27]; public long LastSeen;
        public int CacheSteps = -1; public readonly double[] CachePosition = new double[3], CacheVelocity = new double[3]; public double[] CacheSignature = Array.Empty<double>();
    }

    internal struct ParticleSample
    {
        public double X, Y, Z, Size, Aspect, R, G, B, Alpha, BlackPoint, Palette, Rotation, FrameBlend; public int FrameIndex; public bool Unrendered, MirrorU, MirrorV;
    }

    internal sealed class ParticlePrograms
    {
        public const int RowFloats = 36;
        readonly FunctionTables tables; readonly Dictionary<int, ParticleLayer> layers = new();
        public ParticlePrograms(FunctionTables tables) { this.tables = tables; }
        public bool Has(int id) => layers.ContainsKey(id);
        public int LayerCount => layers.Count;
        public void Clear() => layers.Clear();

        // ---- definitions -------------------------------------------------------------------------------------------------
        static double Num(JsonElement e)
        {
            if (e.ValueKind == JsonValueKind.String) { var s = e.GetString()!; return BitConverter.Int64BitsToDouble(unchecked((long)Convert.ToUInt64(s, 16))); }
            if (e.ValueKind == JsonValueKind.Number) return e.GetDouble();
            if (e.ValueKind == JsonValueKind.True) return 1; if (e.ValueKind == JsonValueKind.False) return 0;
            return double.NaN;
        }
        static double[] Nums(JsonElement e) { var list = new List<double>(); if (e.ValueKind == JsonValueKind.Array) foreach (var v in e.EnumerateArray()) list.Add(Num(v)); return list.ToArray(); }
        static bool Opt(JsonElement o, string name, out JsonElement v) => o.TryGetProperty(name, out v) && v.ValueKind != JsonValueKind.Null && v.ValueKind != JsonValueKind.Undefined;
        static ParticleTagProperty? Tag(JsonElement o, string name)
        {
            if (!Opt(o, name, out var p) || p.ValueKind != JsonValueKind.Object) return null;
            return new ParticleTagProperty { Data = Convert.FromBase64String(p.GetProperty("data").GetString()!), Input = (int)Num(p.GetProperty("input")), Range = (int)Num(p.GetProperty("range")), Modifier = Opt(p, "modifier", out var m) ? (int)Num(m) : 0, ModifierInput = Opt(p, "modifierInput", out var mi) ? (int)Num(mi) : 0 };
        }
        public void Define(int id, string json)
        {
            using var doc = JsonDocument.Parse(json); var o = doc.RootElement; var l = new ParticleLayer { Id = id };
            if (o.TryGetProperty("kind", out var kind) && kind.ValueKind == JsonValueKind.String && kind.GetString() == "effect") { DefineEffect(l, o); layers[id] = l; return; }
            var gpu = o.GetProperty("gpu");
            var props = new List<double[]>(); foreach (var p in gpu.GetProperty("properties").EnumerateArray()) props.Add(Nums(p)); l.GpuProps = props.ToArray();
            var fns = new List<ParticleGpuFunction>();
            foreach (var f in gpu.GetProperty("functions").EnumerateArray()) { var v = Nums(f); var inn = new double[Math.Max(0, v.Length - 8)]; Array.Copy(v, 8, inn, 0, inn.Length); fns.Add(new ParticleGpuFunction { Type = v[0], Domain = v[1], Min = v[2], Max = v[3], Flags = v[4], ExcludeMin = v[5], ExcludeMax = v[6], Innards = inn }); }
            l.GpuFunctions = fns.ToArray();
            var colors = new List<double[]>(); foreach (var c in gpu.GetProperty("colors").EnumerateArray()) { var v = Nums(c); colors.Add(new[] { v[0], v[1], v[2] }); } l.Colors = colors.ToArray();
            var tp = o.GetProperty("props");
            l.Life = Tag(tp, "life"); l.Velocity = Tag(tp, "velocity"); l.Radius = Tag(tp, "radius"); l.Angle = Tag(tp, "angle"); l.Direction = Tag(tp, "direction"); l.Translation = Tag(tp, "translation");
            l.RotationRate = Tag(tp, "rotationRate"); l.AnimationRate = Tag(tp, "animationRate"); l.Count = Tag(tp, "count"); l.Rate = Tag(tp, "rate"); l.MaxCount = Tag(tp, "maxCount");
            foreach (var p in tp.EnumerateObject()) { var t = Tag(tp, p.Name); if (t != null) l.AllTagProperties.Add(t); }
            if (Opt(o, "params", out var pa)) { l.Gravity = Tag(pa, "0"); l.Friction = Tag(pa, "1"); l.SpinFriction = Tag(pa, "2"); foreach (var p in pa.EnumerateObject()) { var t = Tag(pa, p.Name); if (t != null) l.AllTagProperties.Add(t); } }
            l.Shape = (int)Num(o.GetProperty("shape")); l.AppearanceFlags = (int)Num(o.GetProperty("appearanceFlags")); l.AnimationFlags = (int)Num(o.GetProperty("animationFlags"));
            l.DirectionStart = Nums(o.GetProperty("directionStart")); l.DirectionEnd = Nums(o.GetProperty("directionEnd")); l.TranslationStart = Nums(o.GetProperty("translationStart")); l.TranslationEnd = Nums(o.GetProperty("translationEnd"));
            var frames = new List<double[]>(); foreach (var f in o.GetProperty("frames").EnumerateArray()) frames.Add(Nums(f)); l.Frames = frames.ToArray();
            if (Opt(o, "bounds", out var b)) l.Bounds = Nums(b);
            if (Opt(o, "uvScroll", out var uv)) { var u = Nums(uv); l.UvScroll0 = u.Length > 0 ? u[0] : 0; l.UvScroll1 = u.Length > 1 ? u[1] : 0; }
            l.Delay = Num(o.GetProperty("delay")); l.Duration = Num(o.GetProperty("duration")); l.Timed = Num(o.GetProperty("timed")) != 0; l.Looping = Num(o.GetProperty("looping")) != 0;
            if (Opt(o, "emissionEnd", out var ee)) l.EmissionEnd = Num(ee);
            l.Model = Num(o.GetProperty("model")) != 0; l.FrameBlend = Num(o.GetProperty("frameBlend")) != 0; l.World = Num(o.GetProperty("world")) != 0;
            l.NearRange = Num(o.GetProperty("nearRange")); l.NearCutoff = Num(o.GetProperty("nearCutoff"));
            if (Opt(o, "style", out var st)) l.Style = (int)Num(st);
            if (Opt(o, "scaleA", out var sa)) { l.HasScaleA = true; l.ScaleA = Num(sa); }
            if (Opt(o, "scaleB", out var sb)) { l.HasScaleB = true; l.ScaleB = Num(sb); }
            layers[id] = l;
        }

        void GpuFrom(ParticleLayer l, JsonElement gpu)
        {
            var props = new List<double[]>(); foreach (var p in gpu.GetProperty("properties").EnumerateArray()) props.Add(Nums(p)); l.GpuProps = props.ToArray();
            var fns = new List<ParticleGpuFunction>();
            foreach (var f in gpu.GetProperty("functions").EnumerateArray()) { var v = Nums(f); var inn = new double[Math.Max(0, v.Length - 8)]; Array.Copy(v, 8, inn, 0, inn.Length); fns.Add(new ParticleGpuFunction { Type = v[0], Domain = v[1], Min = v[2], Max = v[3], Flags = v[4], ExcludeMin = v[5], ExcludeMax = v[6], Innards = inn }); }
            l.GpuFunctions = fns.ToArray();
            var colors = new List<double[]>(); foreach (var c in gpu.GetProperty("colors").EnumerateArray()) { var v = Nums(c); colors.Add(new[] { v[0], v[1], v[2] }); } l.Colors = colors.ToArray();
        }
        static void AddTagDeps(ParticleTagProperty? t, SortedSet<int> used) { if (t == null) return; if (t.Data[0] != 1) used.Add(t.Input); if ((t.Data[1] & 1) != 0) used.Add(t.Range); if (t.Modifier != 0) used.Add(t.ModifierInput); }
        void DefineEffect(ParticleLayer l, JsonElement o)
        {
            l.Kind = 2; GpuFrom(l, o.GetProperty("gpu"));
            if (Opt(o, "phys", out var ph)) { l.Gravity = Tag(ph, "0"); l.Friction = Tag(ph, "1"); l.Phys2 = Tag(ph, "2"); }
            var frames = new List<double[]>(); foreach (var f in o.GetProperty("frames").EnumerateArray()) frames.Add(Nums(f)); l.Frames = frames.ToArray();
            l.Bounds = Nums(o.GetProperty("bounds")); var uv = Nums(o.GetProperty("uvScroll")); l.UvScroll0 = uv[0]; l.UvScroll1 = uv[1];
            l.FrameBlend = Num(o.GetProperty("frameBlend")) != 0; l.UvOption = Num(o.GetProperty("uvOption")) != 0; l.StartUv = Num(o.GetProperty("startUv")); l.EndUv = Num(o.GetProperty("endUv"));
            l.OneShot = Num(o.GetProperty("oneShot")) != 0; l.Backwards = Num(o.GetProperty("backwards")) != 0; l.RandomU = Num(o.GetProperty("randomU")) != 0; l.RandomV = Num(o.GetProperty("randomV")) != 0; l.Iaa = Num(o.GetProperty("iaa")) != 0;
            l.NearRange = Num(o.GetProperty("nearRange")); l.NearCutoff = Num(o.GetProperty("nearCutoff")); if (Opt(o, "origin", out var og)) l.Origin = Nums(og);
            var used = new SortedSet<int>(); AddTagDeps(l.Gravity, used); AddTagDeps(l.Friction, used); AddTagDeps(l.Phys2, used);
            if (l.GpuProps.Length > 11) { var p = l.GpuProps[11]; uint p1 = U32(p[1]), p2 = U32(p[2]), p3 = U32(p[3]); if ((p1 & 2097152) == 0) { used.Add((int)((p3 >> 17) & 31)); if ((p1 & 31) != 0) used.Add((int)((p1 >> 5) & 31)); if ((p2 & 3) != 0) used.Add((int)((p2 >> 2) & 31)); } }
            used.Remove(0); l.DepIds = new List<int>(used).ToArray();
        }

        // ---- JS number semantics -----------------------------------------------------------------------------------------
        static int I32(double v) { if (double.IsNaN(v) || double.IsInfinity(v)) return 0; return unchecked((int)(long)Math.Truncate(v)); }
        static uint U32(double v) => unchecked((uint)I32(v));
        static double Clamp(double x) { if (double.IsNaN(x)) return x; if (x <= 0) return 0; return x > 1 ? 1 : x; }
        static double Lerp(double a, double b, double t) => a + (b - a) * t;
        static double Frac(double x) => x - Math.Floor(x);
        static double JsRound(double x) { if (double.IsNaN(x) || double.IsInfinity(x)) return x; double r = Math.Floor(x); return x - r >= .5 ? r + 1 : r; }
        static bool NegZero(double v) => v == 0 && BitConverter.DoubleToInt64Bits(v) != 0;
        static double JsMin(double a, double b) { if (double.IsNaN(a) || double.IsNaN(b)) return double.NaN; if (a == 0 && b == 0) return NegZero(a) || NegZero(b) ? -0.0 : 0.0; return a < b ? a : b; }
        static double JsMax(double a, double b) { if (double.IsNaN(a) || double.IsNaN(b)) return double.NaN; if (a == 0 && b == 0) return NegZero(a) && NegZero(b) ? -0.0 : 0.0; return a > b ? a : b; }
        static bool Finite(double v) => !double.IsNaN(v) && !double.IsInfinity(v);
        // V8 Math.hypot (builtins math.tq): scale by the largest magnitude, Kahan-compensated sum.
        static double Hypot3(double a, double b, double c)
        {
            a = Math.Abs(a); b = Math.Abs(b); c = Math.Abs(c);
            if (double.IsInfinity(a) || double.IsInfinity(b) || double.IsInfinity(c)) return double.PositiveInfinity;
            if (double.IsNaN(a) || double.IsNaN(b) || double.IsNaN(c)) return double.NaN;
            double max = Math.Max(a, Math.Max(b, c)); if (max == 0) return 0;
            double sum = 0, compensation = 0;
            foreach (var v in new[] { a, b, c }) { double n = v / max, summand = n * n - compensation, preliminary = sum + summand; compensation = (preliminary - sum) - summand; sum = preliminary; }
            return Math.Sqrt(sum) * max;
        }
        static double Random(long seed, int n)
        {
            uint x = unchecked((uint)(seed + unchecked((n + 1) * 362437)));
            x ^= x >> 16; x = unchecked(x * 0x45d9f3bu); x ^= x >> 16; return x / 4294967296.0;
        }
        static readonly int[] SystemSlots = { 3, 8, 9, 25, 26 };
        static double[] Inputs(ParticleLayer l, long seed, double age, double systemAge, double birth, long systemSeed)
        {
            var a = new double[27]; for (int n = 0; n < 27; n++) a[n] = Random(seed, n); foreach (int n in SystemSlots) a[n] = Random(systemSeed, n);
            a[0] = age; a[1] = systemAge; a[10] = birth; a[11] = 1; a[12] = 0; a[13] = a[14] = a[15] = 0;
            if (l.HasScaleA) { if (!Finite(l.ScaleA)) throw new InvalidOperationException("Finite native effect scale required"); a[13] = l.ScaleA; }
            if (l.HasScaleB) { if (!Finite(l.ScaleB)) throw new InvalidOperationException("Finite native effect scale required"); a[14] = l.ScaleB; }
            return a;
        }
        static double At(double[] a, int i) => i >= 0 && i < a.Length ? a[i] : 0;

        // ---- evaluators --------------------------------------------------------------------------------------------------
        double Tag(ParticleTagProperty p, double[] a)
        {
            double input = At(a, p.Input), range = At(a, p.Range);
            float y = NativeFunctions.DefinitionCurve(tables, p.Data, Clamp(input), range);
            double value = NativeFunctions.DefinitionScalar(p.Data, y), by = At(a, p.ModifierInput);
            if (p.Modifier == 1) value += by; else if (p.Modifier == 2) value *= by; else if (p.Modifier != 0) throw new InvalidOperationException("native tag modifier " + p.Modifier);
            return value;
        }
        static double Single(ParticleGpuFunction f, double x)
        {
            var a = f.Innards; double A(int i) => i < a.Length ? a[i] : double.NaN;
            switch (I32(f.Type))
            {
                case 0: return x;
                case 1: return A(0);
                case 4: return A(0) * x + A(1);
                case 7: case 10: return ((A(0) * x + A(1)) * x + A(2)) * x + A(3);
                case 9: return Lerp(A(4), A(5), Math.Pow(x, A(6)));
                case 2:
                {
                    double y, k2 = A(0); int ki = k2 == Math.Floor(k2) && k2 >= 0 && k2 <= 7 ? (int)k2 : -1; switch (ki)
                    {
                        case 0: y = x; break; case 1: y = Math.Sqrt(x); break; case 2: y = Math.Sqrt(Math.Sqrt(x)); break; case 3: y = x * x; break; case 4: y = x * x * x * x; break;
                        case 5: y = Math.Cos(2 * Math.PI * (x + 1)); break; case 6: y = 1; break; case 7: y = 0; break;
                        default: throw new InvalidOperationException("native transition " + A(0));
                    }
                    return Lerp(A(4), A(5), y);
                }
                case 3:
                {
                    double t = Frac(x * A(4) + A(5)), y, k = A(0);
                    if (k == 0) y = 1; else if (k == 1) y = 0; else if (k == 2 || k == 3) y = .5 * (Math.Cos(2 * Math.PI * t) + 1); else if (k == 4 || k == 5) y = t < .5 ? 2 * t : 2 - 2 * t; else if (k == 6 || k == 7 || k == 11) y = t; else if (k >= 8 && k <= 10) y = GpuNoise(k, t); else throw new InvalidOperationException("unverified native periodic " + k);
                    return Lerp(A(6), A(7), y);
                }
                default: throw new InvalidOperationException("native compiled function " + f.Type);
            }
        }
        // evaluate_periodic_internal types 8 noise, 9 jitter, 10 wander: native-particle-functions.js gpuNoise.
        static double GpuNoise(double type, double t)
        {
            if (type == 8) return Frac((float)((float)Math.Pow(2, t) * 10000d));
            double w = 2 * Math.PI * t, half = type == 10 ? .5 : 1, first = type == 10 ? Math.Cos(w) * Math.Sin(w / 2) : Math.Cos(w / 4) * Math.Sin(w / 2);
            return .5 * (first + half * Math.Cos(w / 7) * Math.Cos(4 * w) + half * Math.Sin(w / 4) * Math.Cos(7 * w)) + 1;
        }
        static double EvaluateFunction(ParticleLayer l, int index, double input)
        {
            double x = Clamp(input); if (index < 0 || index >= l.GpuFunctions.Length) throw new InvalidOperationException("native function index " + index);
            var bas = l.GpuFunctions[index]; var f = bas;
            for (int i = 0; i < 4; i++) { int j = index + i; if (j < l.GpuFunctions.Length && x <= l.GpuFunctions[j].Domain) { f = l.GpuFunctions[j]; break; } }
            double output = Single(f, x); int flags = I32(bas.Flags);
            if ((flags & 8) != 0 && output > bas.ExcludeMin) output += bas.ExcludeMax - bas.ExcludeMin;
            if ((flags & 4) != 0) output = Clamp(output); return output;
        }
        static double EvaluateProperty(ParticleLayer l, int index, double[] inputs)
        {
            if (index < 0 || index >= l.GpuProps.Length) throw new InvalidOperationException("native property " + index);
            var p = l.GpuProps[index]; uint p1 = U32(p[1]), p2 = U32(p[2]), p3 = U32(p[3]);
            if ((p1 & 2097152) != 0) return p[0];
            int green = (int)((p2 >> 17) & 31), red = (int)(p1 & 31); double input = At(inputs, (int)((p3 >> 17) & 31)), range = At(inputs, (int)((p1 >> 5) & 31));
            double y = red != 0 ? Lerp(EvaluateFunction(l, green, input), EvaluateFunction(l, red, input), range) : EvaluateFunction(l, green, input);
            if (green >= l.GpuFunctions.Length) throw new InvalidOperationException("native function index " + green);
            var f = l.GpuFunctions[green]; double outv = Lerp(f.Min, f.Max, y); int modifier = (int)(p2 & 3); double value = At(inputs, (int)((p2 >> 2) & 31));
            if (modifier == 1) outv += value; else if (modifier == 2) outv *= value; else if (modifier != 0) throw new InvalidOperationException("native modifier " + modifier);
            return outv;
        }
        static void MapRange(ParticleLayer l, int index, double scalar, bool vector, double[] output)
        {
            var p = l.GpuProps[index]; int p3 = I32(p[3]), lo = p3 & 7, hi = (int)((uint)p3 >> 3) & 7;
            if (lo == hi) { var c = l.Colors[lo]; output[0] = c[0]; output[1] = c[1]; output[2] = c[2]; return; }
            double entry = scalar * (hi - lo) * .99999; int interval = (int)Math.Floor(Clamp(scalar) * (hi - lo) * .99999); double t = entry - interval;
            var a = l.Colors[lo + interval]; var b = l.Colors[lo + interval + 1];
            if (!vector) { for (int j = 0; j < 3; j++) output[j] = Lerp(a[j], b[j], t); return; }
            double ma = Hypot3(a[0], a[1], a[2]), mb = Hypot3(b[0], b[1], b[2]);
            if (ma == 0 || mb == 0) { for (int j = 0; j < 3; j++) output[j] = Lerp(a[j], b[j], t); return; }
            double dot = 0; dot = dot + a[0] * b[0]; dot = dot + a[1] * b[1]; dot = dot + a[2] * b[2];
            double cos = JsMax(-.99999, JsMin(.99999, dot / (ma * mb))), angle = Math.Acos(cos), sin = Math.Sqrt(1 - cos * cos);
            for (int j = 0; j < 3; j++) output[j] = (Math.Sin((1 - t) * angle) * a[j] + Math.Sin(t * angle) * b[j]) / sin;
        }

        // ---- births ------------------------------------------------------------------------------------------------------
        static double EmissionWindow(ParticleLayer l) => Finite(l.EmissionEnd) ? Math.Max(0, Math.Min(l.EmissionEnd, l.Timed ? l.Duration : double.PositiveInfinity)) : double.PositiveInfinity;
        bool UsesInput1(ParticleLayer l)
        {
            if (l.UsesInput1 is bool known) return known; bool used = false;
            foreach (var t in l.AllTagProperties) { if (t.Data[0] != 1 && t.Input == 1) used = true; if ((t.Data[1] & 1) != 0 && t.Range == 1) used = true; if (t.Modifier != 0 && t.ModifierInput == 1) used = true; }
            foreach (var v in l.GpuProps) { uint v1 = U32(v[1]), v2 = U32(v[2]), v3 = U32(v[3]); if ((v1 & 2097152) != 0) continue; if (((v3 >> 17) & 31) == 1) used = true; if ((v1 & 31) != 0 && ((v1 >> 5) & 31) == 1) used = true; if ((v2 & 3) != 0 && ((v2 >> 2) & 31) == 1) used = true; }
            l.UsesInput1 = used; return used;
        }
        // Whether a birth itself depends on the emitter's age. A layer whose curves read that age only while a particle lives (its
        // colour, size, force) has the same births at every tick, so its history can go on growing instead of being made again:
        // an untimed layer's duration is its running age, a new key every tick, and each rebuild stepped every particle from its
        // birth (8-12 ms a picture and 50-80 ms collections on Assembly, 12-13). The spin friction steps with the age last
        // presented, so a layer that reads the age there keeps the rebuild.
        bool BirthUsesInput1(ParticleLayer l)
        {
            if (l.BirthInput1 is bool known) return known; bool used = false;
            foreach (var t in new[] { l.Life, l.Velocity, l.Radius, l.Angle, l.Direction, l.Translation, l.RotationRate, l.AnimationRate, l.Count, l.Rate, l.MaxCount, l.SpinFriction })
            { if (t == null) continue; if (t.Data[0] != 1 && t.Input == 1 || (t.Data[1] & 1) != 0 && t.Range == 1 || t.Modifier != 0 && t.ModifierInput == 1) used = true; }
            l.BirthInput1 = used; return used;
        }
        bool PhysicsUsesSystemAge(ParticleLayer l)
        {
            if (l.SystemAgePhysics is bool known) return known; bool used = false;
            if (l.GpuProps.Length > 11) { var g = l.GpuProps[11]; uint g1 = U32(g[1]), g2 = U32(g[2]), g3 = U32(g[3]); used = (g1 & 2097152) == 0 && (((g3 >> 17) & 31) == 1 || (g1 & 31) != 0 && ((g1 >> 5) & 31) == 1 || (g2 & 3) != 0 && ((g2 >> 2) & 31) == 1); }
            foreach (var t in new[] { l.Gravity, l.Friction }) { if (t == null) continue; if (t.Data[0] != 1 && t.Input == 1 || (t.Data[1] & 1) != 0 && t.Range == 1 || t.Modifier != 0 && t.ModifierInput == 1) used = true; }
            l.SystemAgePhysics = used; return used;
        }
        // Whether a curve reads neither input 0 (particle age) nor input 1 (system age): the tests of UsesInput1, for both inputs.
        static bool AgeFree(ParticleTagProperty? t) => t == null || !(t.Data[0] != 1 && (t.Input == 0 || t.Input == 1) || (t.Data[1] & 1) != 0 && (t.Range == 0 || t.Range == 1) || t.Modifier != 0 && (t.ModifierInput == 0 || t.ModifierInput == 1));
        static bool AgeFree(ParticleLayer l, int property)
        {
            if (property >= l.GpuProps.Length) return false; var g = l.GpuProps[property]; uint g1 = U32(g[1]), g2 = U32(g[2]), g3 = U32(g[3]); if ((g1 & 2097152) != 0) return true;
            uint input = (g3 >> 17) & 31, range = (g1 >> 5) & 31, by = (g2 >> 2) & 31;
            return !(input <= 1 || (g1 & 31) != 0 && range <= 1 || (g2 & 3) != 0 && by <= 1);
        }
        bool ConstantZero(ParticleTagProperty t) => t.Data[0] == 1 && (t.Data[1] & 1) == 0 && t.Modifier == 0 && Tag(t, new double[27]) == 0;
        static double SystemAgeAt(ParticleLayer l, double t) { double d = l.Timed ? l.Duration : JsMax(l.Duration, t); return d > 0 ? JsMin(1, t / d) : 0; }
        // equipment-particles.js emitterSpawn (halo3.dll 0x180267C5C): the emission shape's offset per unit of radius and direction, x = forward,
        // the angle in degrees. 0 sprayer, 1 disc, 2 globe, 3 implode, 4 tube, 5 halo, 9 line; 6-8 a cone.
        const double Degrees = Math.PI / 180;
        static void Globe(double a, double b, double[] o) { double z = 2 * a - 1, r = Math.Sqrt(Math.Max(0, 1 - z * z)), t = b * Math.PI * 2; o[0] = z; o[1] = r * Math.Cos(t); o[2] = r * Math.Sin(t); }
        static void EmitterSpawn(int shape, double degrees, long seed, double[] offset, double[] direction)
        {
            double u = Random(seed, 28), turn = Random(seed, 29) * Math.PI * 2, c = Math.Cos(turn), s = Math.Sin(turn);
            if (shape == 1) { offset[0] = direction[0] = 0; offset[1] = direction[1] = c; offset[2] = direction[2] = s; return; }
            if (shape == 2 || shape == 3) { Globe(u, Random(seed, 29), offset); for (int j = 0; j < 3; j++) direction[j] = shape == 3 ? -offset[j] : offset[j]; return; }
            double angle = degrees * Degrees * (shape == 4 ? 1 : u), sine = Math.Sin(angle); direction[0] = Math.Cos(angle); direction[1] = sine * c; direction[2] = sine * s;
            if (shape == 0) { offset[0] = offset[1] = offset[2] = 0; }
            else if (shape == 4) { offset[0] = 0; offset[1] = c; offset[2] = s; }
            else if (shape == 5) Globe(Random(seed, 33), Random(seed, 34), offset);
            else if (shape == 9) { offset[0] = 0; offset[1] = 2 * Random(seed, 33) - 1; offset[2] = 0; }
            else for (int j = 0; j < 3; j++) offset[j] = direction[j];
        }
        // equipment-particles.js PARTICLE_WORLD_GRAVITY (halo3.dll 0x1801E4348: 40857AF5h, wu/s^2).
        const double WorldGravity = 4.171259880065918;
        // Particle input 12: the fraction of the second the film tick lies in (0x180221C33; equipment-particles.js particleGameTime).
        static double GameTime(double clock) { double t = Math.Floor(clock) % 60; return (t < 0 ? t + 60 : t) / 60; }
        // Work counters of the current packet (renderer-stalls "particles" entries).
        // MCC_PARTICLE_EAGER=1: every birth built at once and every force evaluated per step, as before 12-14 (for an A/B of the row check).
        static readonly bool Eager = Environment.GetEnvironmentVariable("MCC_PARTICLE_EAGER") == "1";
        public long StatTicks, StatBirths, StatPrefix, StatRows, StatCompleted, StatBirthClock, StatPrefixClock;
        ParticleBirth? BirthState(ParticleLayer l, long index, double born, double duration, long seed, long systemSeed)
        {
            StatBirths++;
            var a = Inputs(l, seed, 0, duration > 0 ? born / duration : 0, l.Delay + born, systemSeed); double life = Tag(l.Life!, a);
            if (!(life > 0 && Finite(life))) return null;
            // A seek builds the history of every tick up to the target, and nearly all of those births are dead by then (12-14: 8756
            // built for 1181 rows): the emission history needs the life alone.
            var birth = new ParticleBirth { Index = index, Born = born, Life = life, Seed = seed, SystemSeed = systemSeed, Pending = true, PendingDuration = duration };
            if (Eager) Complete(l, birth);
            return birth;
        }
        void Complete(ParticleLayer l, ParticleBirth b)
        {
            long seed = b.Seed; double born = b.Born, duration = b.PendingDuration; StatCompleted++;
            var a = Inputs(l, seed, 0, duration > 0 ? born / duration : 0, l.Delay + born, b.SystemSeed);
            double speed = Tag(l.Velocity!, a), radius = Tag(l.Radius!, a), angle = Tag(l.Angle!, a);
            var offset = new double[3]; var d = new double[3]; EmitterSpawn(l.Shape, angle, seed, offset, d);
            double dt = Tag(l.Direction!, a), yaw = l.DirectionStart[0] + (l.DirectionEnd[0] - l.DirectionStart[0]) * dt, pitch = l.DirectionStart[1] + (l.DirectionEnd[1] - l.DirectionStart[1]) * dt;
            double cp = Math.Cos(pitch), sp = Math.Sin(pitch), cy = Math.Cos(yaw), sy = Math.Sin(yaw);
            void Turn(double[] v) { double x = v[0] * cp - v[2] * sp, e0 = x * cy - v[1] * sy, e1 = x * sy + v[1] * cy, e2 = v[0] * sp + v[2] * cp; v[0] = e0; v[1] = e1; v[2] = e2; }
            Turn(d); Turn(offset);
            double tt = Tag(l.Translation!, a);
            b.Position = new double[3]; b.Velocity = new double[3]; b.Direction = new double[3]; b.PrefixPosition = new double[3]; b.PrefixVelocity = new double[3];
            for (int j = 0; j < 3; j++) { double o = l.TranslationStart[j] + (l.TranslationEnd[j] - l.TranslationStart[j]) * tt; b.Position[j] = o + offset[j] * radius; b.Velocity[j] = d[j] * speed; b.Direction[j] = d[j]; }
            b.Still = speed == 0;
            b.Rotation = (l.AppearanceFlags & 4) != 0 ? Random(seed, 30) : 0; b.RotationRate = Tag(l.RotationRate!, a); b.FrameRate = Tag(l.AnimationRate!, a);
            b.Pending = false;
        }
        static long SeedAt(long seed, long index) => seed + unchecked((int)((index + 1) * 69069));
        void Remember(ParticleLayer l, (long, double, double, bool) key, ParticleBirths births)
        {
            l.BirthOrder.Remove(key); l.BirthOrder.Add(key); l.Births[key] = births;
            if (l.BirthOrder.Count > 32) { l.Births.Remove(l.BirthOrder[0]); l.BirthOrder.RemoveAt(0); }
        }
        ParticleBirths UntimedBirths(ParticleLayer l, long seed, double duration)
        {
            var key = (seed, 0.0, 0.0, true); bool loop = l.Looping;
            try
            {
                if (!l.Births.TryGetValue(key, out var births))
                {
                    births = new ParticleBirths { Incremental = true }; var a = Inputs(l, seed, 0, 0, 0, seed); double count = JsRound(Tag(l.Count!, a));
                    for (long i = 0; i < count; i++) { var b = BirthState(l, i, 0, duration, SeedAt(seed, i), seed); if (b != null) births.List.Add(b); }
                    births.A = a; births.Carry = 0; births.NextIndex = (long)count; births.Tick = 0; births.Active = l.MaxCount != null ? new List<ParticleBirth>(births.List) : null;
                    births.End = 0; births.MaxLife = 0; foreach (var b in births.List) { births.End = Math.Max(births.End, b.Born + b.Life); births.MaxLife = Math.Max(births.MaxLife, b.Life); }
                }
                var A = births.A!;
                for (long tick = births.Tick + 1; tick <= Math.Ceiling(duration * 60); tick++)
                {
                    double born = tick / 60.0; if (born > duration + 1e-7) break; StatTicks++;
                    A[1] = loop ? 0 : born / duration; A[10] = born;
                    births.Carry += Math.Max(0, Tag(l.Rate!, A)) / 60;
                    while (births.Carry >= 1 - 1e-8)
                    {
                        births.Carry -= 1; double maximum = l.MaxCount != null ? Math.Floor(Tag(l.MaxCount, A)) : 0;
                        if (maximum > 0) { var act = births.Active!; int live = 0; for (int k = 0; k < act.Count; k++) { var ab = act[k]; if (born - ab.Born < ab.Life) act[live++] = ab; } act.RemoveRange(live, act.Count - live); if (live >= maximum) continue; }
                        var b = BirthState(l, births.NextIndex, born, loop ? double.PositiveInfinity : duration, SeedAt(seed, births.NextIndex), seed); births.NextIndex++;
                        if (b != null) { births.List.Add(b); births.Active?.Add(b); births.End = Math.Max(births.End, b.Born + b.Life); if (b.Life > births.MaxLife) births.MaxLife = b.Life; }
                        if (births.NextIndex > 65536) throw new InvalidOperationException("Native equipment particle count exceeds supported resource budget");
                    }
                    births.Tick = tick;
                }
                Remember(l, key, births); return births;
            }
            catch { l.Births.Remove(key); l.BirthOrder.Remove(key); throw; }
        }
        ParticleBirths Births(ParticleLayer l, long seed, double duration)
        {
            if (!l.Timed && Finite(duration) && duration >= 0 && (l.Looping || !UsesInput1(l) || !BirthUsesInput1(l))) return UntimedBirths(l, seed, Math.Min(duration, EmissionWindow(l)));
            double emitEnd = Math.Min(duration, EmissionWindow(l)); var key = (seed, duration, emitEnd < duration ? emitEnd : double.NaN, false);
            if (l.Births.TryGetValue(key, out var births)) { Remember(l, key, births); return births; }
            if (HostStalls.On) HostStalls.Count("births rebuilt layer " + l.Id + " timed " + l.Timed + " looping " + l.Looping + " birthInput1 " + BirthUsesInput1(l), 0);
            births = new ParticleBirths(); var a = Inputs(l, seed, 0, 0, 0, seed); double count = JsRound(Tag(l.Count!, a));
            for (long i = 0; i < count; i++) { var b = BirthState(l, i, 0, duration, SeedAt(seed, i), seed); if (b != null) births.List.Add(b); }
            double carry = 0; long index = (long)count; var active = l.MaxCount != null ? new List<ParticleBirth>(births.List) : null;
            for (long tick = 1; tick <= Math.Ceiling(emitEnd * 60); tick++)
            {
                double born = tick / 60.0; if (born > emitEnd + 1e-7) break;
                a[1] = born / duration; a[10] = born;
                carry += Math.Max(0, Tag(l.Rate!, a)) / 60;
                while (carry >= 1 - 1e-8)
                {
                    carry -= 1; double maximum = l.MaxCount != null ? Math.Floor(Tag(l.MaxCount, a)) : 0;
                    if (maximum > 0) { int live = 0; for (int k = 0; k < active!.Count; k++) { var ab = active[k]; if (born - ab.Born < ab.Life) active[live++] = ab; } active!.RemoveRange(live, active.Count - live); if (live >= maximum) continue; }
                    var b = BirthState(l, index, born, duration, SeedAt(seed, index), seed); index++; if (b != null) { births.List.Add(b); active?.Add(b); }
                    if (index > 65536) throw new InvalidOperationException("Native equipment particle count exceeds supported resource budget");
                }
            }
            births.End = 0; foreach (var b in births.List) births.End = Math.Max(births.End, b.Born + b.Life);
            Remember(l, key, births); return births;
        }

        // ---- presented state ---------------------------------------------------------------------------------------------
        readonly double[] accel = new double[3], tint = new double[3], color = new double[3], values = new double[13];
        static void Point(double[] e, double x, double y, double z, double[] o) { double w = 1 / (e[3] * x + e[7] * y + e[11] * z + e[15]); o[0] = (e[0] * x + e[4] * y + e[8] * z + e[12]) * w; o[1] = (e[1] * x + e[5] * y + e[9] * z + e[13]) * w; o[2] = (e[2] * x + e[6] * y + e[10] * z + e[14]) * w; }
        static void Vector(double[] e, double x, double y, double z, double[] o) { o[0] = e[0] * x + e[4] * y + e[8] * z; o[1] = e[1] * x + e[5] * y + e[9] * z; o[2] = e[2] * x + e[6] * y + e[10] * z; }
        void Advance(ParticleLayer l, ParticleBirth birth, double[] a, bool ageDependent, double[]? world, double[] position, double[] velocity, int tick, double dt)
        {
            a[0] = JsMin(1, (tick / 60.0 + dt) / birth.Life); if (ageDependent) a[1] = SystemAgeAt(l, birth.Born + tick / 60.0 + dt);
            // A seek steps every live particle from its birth (12-14: 58,000 steps for 1,183 rows, 15 ms on the window thread). The
            // three forces are evaluated per step only when their curves read an age; otherwise once per birth, the same values.
            bool accelConstant = !Eager && (l.AccelConstant ??= AgeFree(l, 11)), gravityConstant = !Eager && (l.GravityIsConstant ??= AgeFree(l.Gravity)), frictionConstant = !Eager && (l.FrictionIsConstant ??= AgeFree(l.Friction));
            if (!birth.ForcesKnown)
            {
                if (accelConstant) { MapRange(l, 11, EvaluateProperty(l, 11, a), true, accel); birth.Accel0 = accel[0]; birth.Accel1 = accel[1]; birth.Accel2 = accel[2]; }
                if (gravityConstant && l.Gravity != null) birth.GravityConstant = Tag(l.Gravity, a);
                if (frictionConstant && l.Friction != null) birth.FrictionConstant = Tag(l.Friction, a);
                birth.ForcesKnown = true;
            }
            if (accelConstant) { accel[0] = birth.Accel0; accel[1] = birth.Accel1; accel[2] = birth.Accel2; } else MapRange(l, 11, EvaluateProperty(l, 11, a), true, accel);
            // Added as it is, in world space too (equipment-particles.js; H3EK particle_update_hlsl).
            for (int j = 0; j < 3; j++) { position[j] += velocity[j] * dt; velocity[j] += accel[j] * dt; }
            double gravity = l.Gravity != null ? gravityConstant ? birth.GravityConstant : Tag(l.Gravity, a) : 0, friction = l.Friction != null ? frictionConstant ? birth.FrictionConstant : Tag(l.Friction, a) : 0;
            velocity[2] -= WorldGravity * gravity * dt; double damping = 1 - Clamp(friction * dt); for (int j = 0; j < 3; j++) velocity[j] *= damping;
        }
        static bool SameSignature(double[]? a, double[]? b)
        {
            if (a == null || b == null) return a == b;
            if (a.Length != b.Length) return false;
            for (int i = 0; i < a.Length; i++) { long x = BitConverter.DoubleToInt64Bits(a[i]), y = BitConverter.DoubleToInt64Bits(b[i]); if (x != y && !(double.IsNaN(a[i]) && double.IsNaN(b[i]))) return false; }
            return true;
        }
        readonly double[] pos = new double[3], vel = new double[3];
        void StateAt(ParticleLayer l, ParticleBirth birth, double seconds, double systemAge, double[]? world, ref ParticleSample s)
        {
            int steps = (int)Math.Floor(seconds * 60 + 1e-8); double remaining = Math.Max(0, seconds - steps / 60.0);
            bool same = birth.PrefixSteps >= 0 && birth.PrefixSteps <= steps && SameSignature(world, birth.PrefixSignature);
            if (!same)
            {
                birth.PrefixSteps = 0; birth.PrefixSpin = 0; birth.PrefixSpinRate = birth.RotationRate; birth.PrefixSignature = world == null ? null : (double[])world.Clone();
                if (world != null) { Point(world, birth.Position[0], birth.Position[1], birth.Position[2], birth.PrefixPosition); Vector(world, birth.Velocity[0], birth.Velocity[1], birth.Velocity[2], birth.PrefixVelocity); }
                else { Array.Copy(birth.Position, birth.PrefixPosition, 3); Array.Copy(birth.Velocity, birth.PrefixVelocity, 3); }
            }
            var a = birth.Inputs ??= Inputs(l, birth.Seed, 0, systemAge, l.Delay + birth.Born, birth.SystemSeed);
            bool ageDependent = PhysicsUsesSystemAge(l);
            // Rotational friction (physics parameter 2): the angle is stepped with the position, else rate x age is exact.
            bool stepSpin = l.SpinFriction != null && !(l.SpinConstantZero ??= ConstantZero(l.SpinFriction));
            StatRows++; StatPrefix += Math.Max(0, steps - birth.PrefixSteps);
            long prefixAt = birth.PrefixSteps < steps ? System.Diagnostics.Stopwatch.GetTimestamp() : 0;
            while (birth.PrefixSteps < steps) { Advance(l, birth, a, ageDependent, world, birth.PrefixPosition, birth.PrefixVelocity, birth.PrefixSteps, 1 / 60.0); if (stepSpin) { birth.PrefixSpin += birth.PrefixSpinRate * (1 / 60.0); birth.PrefixSpinRate *= 1 - Clamp(Tag(l.SpinFriction!, a) * (1 / 60.0)); } birth.PrefixSteps++; }
            if (prefixAt != 0) StatPrefixClock += System.Diagnostics.Stopwatch.GetTimestamp() - prefixAt;
            double turned = stepSpin ? birth.PrefixSpin + birth.PrefixSpinRate * remaining : birth.RotationRate * seconds;
            Array.Copy(birth.PrefixPosition, pos, 3); Array.Copy(birth.PrefixVelocity, vel, 3); if (remaining != 0) Advance(l, birth, a, ageDependent, world, pos, vel, steps, remaining);
            a[0] = seconds / birth.Life; a[1] = systemAge; for (int i = 0; i < 13; i++) values[i] = EvaluateProperty(l, i, a);
            MapRange(l, 0, values[0], false, tint); MapRange(l, 3, values[3], false, color); double intensity = values[4];
            double frame = Frac(values[8]) + Frac(birth.FrameRate * seconds); int count = l.Frames.Length; double variant = ((l.AnimationFlags & 1) != 0 ? count - 1 : count) * frame;
            double fi = count == 1 ? 0 : Math.Floor(((variant % count) + count) % count); int frameIndex = Finite(fi) && fi >= 0 && fi < count ? (int)fi : -1;
            double stateAlpha = JsRound(Clamp(values[1] * values[5]) * 255) / 255;
            s.X = pos[0]; s.Y = pos[1]; s.Z = pos[2]; s.Size = values[2] * values[6]; s.Aspect = values[10];
            s.R = JsRound(Clamp(tint[0] * color[0]) * 255) / 255 * intensity; s.G = JsRound(Clamp(tint[1] * color[1]) * 255) / 255 * intensity; s.B = JsRound(Clamp(tint[2] * color[2]) * 255) / 255 * intensity;
            s.Alpha = stateAlpha * ((l.AppearanceFlags & 64) != 0 ? intensity : 1);
            s.Unrendered = stateAlpha == 0 || !l.Model && (l.AppearanceFlags & 64) != 0 && intensity == 0;
            s.BlackPoint = values[9]; s.Palette = values[12]; s.Rotation = (Frac(values[7]) + birth.Rotation + turned) * Math.PI * 2;
            s.FrameIndex = frameIndex; s.FrameBlend = variant - Math.Floor(variant);
            s.MirrorU = (l.AppearanceFlags & 1) != 0 && Random(birth.Seed, 31) < .5; s.MirrorV = (l.AppearanceFlags & 2) != 0 && Random(birth.Seed, 32) < .5;
        }

        // ---- effect layers (step 2) ----------------------------------------------------------------------------------------
        // Birth words: 0 life, 1 animation rate, 2 emitter size factor, 3 2^tint.w, 4-6 tint rgb, 7-9 origin, 10-12 rotated layer origin,
        // 13 local system, 14 has basis, 15-23 basis rows, 24-26 direction (rotated unless local), 27 native spawn, 28-30 spawn position,
        // 31-33 spawn velocity, 34 radius, 35 speed, 36-62 birth frame inputs (10, 11, 15 set), 63 unused.
        public const int BirthWords = 66; // 64 and 65: the quad's starting turn and turns per second
        readonly Dictionary<uint, EffectBirth> effectBirths = new(); long effectPacket;
        public int BirthCount => effectBirths.Count;
        public bool HasBirth(uint uid) => effectBirths.ContainsKey(uid);
        public void DefineBirth(uint uid, double[] words) { var b = new EffectBirth { LastSeen = effectPacket }; Array.Copy(words, b.C, BirthWords); Array.Copy(words, 36, b.Inputs, 0, 27); effectBirths[uid] = b; }
        // Once per packet: births the page has not named for 900 packets are dropped (it resends one it still lists: birthsMissing).
        public void BeginPacket() { effectPacket++; if (effectPacket % 300 == 0) { var dead = new List<uint>(); foreach (var kv in effectBirths) if (effectPacket - kv.Value.LastSeen > 900) dead.Add(kv.Key); foreach (var k in dead) effectBirths.Remove(k); } }
        readonly double[] effInputs = new double[27], effA = new double[3], effB = new double[3], effPos = new double[3], effVel = new double[3], effMove = new double[3], effLocal = new double[16], effWorld = new double[16];
        static double RotFrame(double[] f, double[] v, int j) { double sum = 0; sum = sum + v[0] * f[5 + j]; sum = sum + v[1] * f[8 + j]; sum = sum + v[2] * f[11 + j]; return sum; }
        static double Rot(double[] c, double[] v, int j) { double sum = 0; sum = sum + v[0] * c[15 + j]; sum = sum + v[1] * c[18 + j]; sum = sum + v[2] * c[21 + j]; return sum; }
        void EffectAdvance(ParticleLayer l, double life, double[] inputs, double[] position, double[] velocity, int step, double dt)
        {
            inputs[0] = JsMin(1, (step / 60.0 + dt) / life);
            double gravity = l.Gravity != null ? Tag(l.Gravity, inputs) : 0, drag = l.Friction != null ? Tag(l.Friction, inputs) : 0;
            for (int j = 0; j < 3; j++) position[j] += velocity[j] * dt;
            MapRange(l, 11, EvaluateProperty(l, 11, inputs), true, accel); for (int j = 0; j < 3; j++) velocity[j] += accel[j] * dt;
            velocity[2] -= WorldGravity * gravity * dt; double damping = 1 - Clamp(drag * dt); for (int j = 0; j < 3; j++) velocity[j] *= damping;
        }
        // particle-displacement.js particleDisplacement for a native-GPU layer with its frame inputs; leaves inputs[0] as the browser does.
        void EffectDisplacement(ParticleLayer l, EffectBirth b, double age, double[] inputs, double[] outp)
        {
            var c = b.C; double life = c[0]; bool start = c[27] != 0;
            int steps = (int)Math.Floor(age * 60); double remaining = age - steps / 60.0;
            bool same = b.CacheSteps >= 0 && b.CacheSteps <= steps && b.CacheSignature.Length == l.DepIds.Length;
            if (same) for (int i = 0; i < l.DepIds.Length; i++) { double v = At(inputs, l.DepIds[i]), w = b.CacheSignature[i]; if (BitConverter.DoubleToInt64Bits(v) != BitConverter.DoubleToInt64Bits(w) && !(double.IsNaN(v) && double.IsNaN(w))) { same = false; break; } }
            if (!same)
            {
                b.CacheSteps = 0; if (b.CacheSignature.Length != l.DepIds.Length) b.CacheSignature = new double[l.DepIds.Length]; for (int i = 0; i < l.DepIds.Length; i++) b.CacheSignature[i] = At(inputs, l.DepIds[i]);
                for (int j = 0; j < 3; j++) { b.CachePosition[j] = start ? c[28 + j] : c[24 + j] * c[34]; b.CacheVelocity[j] = (start ? c[31 + j] : c[24 + j] * c[35]) + 0; }
            }
            while (b.CacheSteps < steps) { EffectAdvance(l, life, inputs, b.CachePosition, b.CacheVelocity, b.CacheSteps, 1 / 60.0); b.CacheSteps++; }
            Array.Copy(b.CachePosition, outp, 3); Array.Copy(b.CacheVelocity, effVel, 3);
            if (remaining > 0) EffectAdvance(l, life, inputs, outp, effVel, steps, remaining); else if (steps > 0) inputs[0] = JsMin(1, ((steps - 1) / 60.0 + 1 / 60.0) / life);
        }
        // three.js Matrix4.multiplyMatrices(a, b) into o.
        static void Multiply(double[] ae, double[] be, double[] te)
        {
            double a11 = ae[0], a12 = ae[4], a13 = ae[8], a14 = ae[12], a21 = ae[1], a22 = ae[5], a23 = ae[9], a24 = ae[13], a31 = ae[2], a32 = ae[6], a33 = ae[10], a34 = ae[14], a41 = ae[3], a42 = ae[7], a43 = ae[11], a44 = ae[15];
            double b11 = be[0], b12 = be[4], b13 = be[8], b14 = be[12], b21 = be[1], b22 = be[5], b23 = be[9], b24 = be[13], b31 = be[2], b32 = be[6], b33 = be[10], b34 = be[14], b41 = be[3], b42 = be[7], b43 = be[11], b44 = be[15];
            te[0] = a11 * b11 + a12 * b21 + a13 * b31 + a14 * b41; te[4] = a11 * b12 + a12 * b22 + a13 * b32 + a14 * b42; te[8] = a11 * b13 + a12 * b23 + a13 * b33 + a14 * b43; te[12] = a11 * b14 + a12 * b24 + a13 * b34 + a14 * b44;
            te[1] = a21 * b11 + a22 * b21 + a23 * b31 + a24 * b41; te[5] = a21 * b12 + a22 * b22 + a23 * b32 + a24 * b42; te[9] = a21 * b13 + a22 * b23 + a23 * b33 + a24 * b43; te[13] = a21 * b14 + a22 * b24 + a23 * b34 + a24 * b44;
            te[2] = a31 * b11 + a32 * b21 + a33 * b31 + a34 * b41; te[6] = a31 * b12 + a32 * b22 + a33 * b32 + a34 * b42; te[10] = a31 * b13 + a32 * b23 + a33 * b33 + a34 * b43; te[14] = a31 * b14 + a32 * b24 + a33 * b34 + a34 * b44;
            te[3] = a41 * b11 + a42 * b21 + a43 * b31 + a44 * b41; te[7] = a41 * b12 + a42 * b22 + a43 * b32 + a44 * b42; te[11] = a41 * b13 + a42 * b23 + a43 * b33 + a44 * b43; te[15] = a41 * b14 + a42 * b24 + a43 * b34 + a44 * b44;
        }
        // One effect particle (grenade-effects.js update, a row layer with native GPU properties): its row at `age` seconds. False: the
        // browser would not draw it (alpha 0). Unknown uid: throws KeyNotFoundException (the caller reports it missing).
        public int EmitEffect(int layerId, uint uid, double age, double clock, double inputs1, double[] group, double[] localFrame, bool foreground, ref float[] rows, int count)
        {
            if (!layers.TryGetValue(layerId, out var l) || l.Kind != 2) throw new KeyNotFoundException("effect layer " + layerId);
            var b = effectBirths[uid]; b.LastSeen = effectPacket; var c = b.C; double life = c[0];
            var inputs = effInputs; Array.Copy(b.Inputs, inputs, 27); double t = age / life; inputs[0] = t; inputs[1] = inputs1; inputs[12] = GameTime(clock);
            double V(int j) => EvaluateProperty(l, j, inputs);
            MapRange(l, 0, V(0), false, effA); MapRange(l, 3, V(3), false, effB);
            double p1 = V(2) * V(6), p2 = Math.Floor(Clamp(effA[0] * effB[0]) * 255) / 255, p3 = Math.Floor(Clamp(effA[1] * effB[1]) * 255) / 255, p4 = Math.Floor(Clamp(effA[2] * effB[2]) * 255) / 255;
            double p5 = Math.Floor(Clamp(V(1) * V(5)) * 255) / 255, p6 = V(4), p7 = V(10), p8 = V(8);
            p1 *= c[2];
            EffectDisplacement(l, b, age, inputs, effPos);
            // Local systems: this tick's origin and basis (localFrame: has frame, has basis, origin, basis rows); offset = rotate(layer origin).
            double px, py, pz;
            if (c[13] != 0)
            {
                if (localFrame[0] == 0) return count; bool fb = localFrame[1] != 0; var lo = l.Origin;
                for (int j = 0; j < 3; j++) { effMove[j] = fb ? RotFrame(localFrame, effPos, j) : effPos[j]; effA[j] = fb ? RotFrame(localFrame, lo, j) : lo[j]; }
                px = localFrame[2] + effA[0] + effMove[0]; py = localFrame[3] + effA[1] + effMove[1]; pz = localFrame[4] + effA[2] + effMove[2];
            }
            else { px = c[7] + c[10] + effPos[0]; py = c[8] + c[11] + effPos[1]; pz = c[9] + c[12] + effPos[2]; }
            var bo = l.Bounds; double sx = JsMax(0, p1) * bo[2] * JsMax(.01, p7), sy = JsMax(0, p1) * bo[3];
            double gain = p6 * c[3], r = p2 * gain * c[4], g = p3 * gain * c[5], bl = p4 * gain * c[6];
            double opacity = JsMax(0, JsMin(1, p5 * (l.Iaa ? p6 : 1)));
            if (opacity == 0) return count;
            var frames = l.Frames; int len = frames.Length; double frameNumber = (p8 + c[1] * age) * (l.OneShot ? len - 1 : len);
            if (l.Backwards) { double back = Math.Floor(256 * inputs[6]) % 2; if (!double.IsNaN(back) && back != 0) frameNumber = len - frameNumber; }
            double fi = ((Math.Floor(frameNumber) % len) + len) % len; if (!(fi >= 0 && fi < len)) throw new InvalidOperationException("effect frame " + frameNumber);
            var frame = frames[(int)fi]; var next = frames[((int)fi + 1) % len];
            double blend = l.FrameBlend ? frameNumber - Math.Floor(frameNumber) : 0;
            double uv0 = l.UvOption ? 1 / (l.StartUv + (l.EndUv - l.StartUv) * (1 + blend) / 2) : 1, uv1 = l.UvOption ? 1 / (l.StartUv + (l.EndUv - l.StartUv) * blend / 2) : 1;
            double mu = l.RandomU ? Math.Floor(256 * inputs[4]) % 2 : 0, mv = l.RandomV ? Math.Floor(256 * inputs[5]) % 2 : 0;
            double blackPoint = V(9), palette = V(12), rotation = 2 * Math.PI * (V(7) + c[64] + c[65] * age);
            // Sprite matrix: compose(position, identity quaternion, (sx, sy, 1)), then group x it.
            double x = 0, y = 0, z = 0, w = 1, x2 = x + x, y2 = y + y, z2 = z + z, xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2;
            var m = effLocal; m[0] = (1 - (yy + zz)) * sx; m[1] = (xy + wz) * sx; m[2] = (xz - wy) * sx; m[3] = 0; m[4] = (xy - wz) * sy; m[5] = (1 - (xx + zz)) * sy; m[6] = (yz + wx) * sy; m[7] = 0;
            m[8] = (xz + wy) * 1; m[9] = (yz - wx) * 1; m[10] = (1 - (xx + yy)) * 1; m[11] = 0; m[12] = px; m[13] = py; m[14] = pz; m[15] = 1;
            Multiply(group, m, effWorld); var e = effWorld;
            if (rows.Length < (count + 1) * RowFloats) Array.Resize(ref rows, Math.Max((count + 1) * RowFloats, rows.Length * 2));
            int o = count * RowFloats;
            rows[o] = foreground ? 0 : (float)(l.NearRange > 0 ? 1 / l.NearRange : 0); rows[o + 1] = foreground ? 0 : (float)(Finite(l.NearCutoff) && l.NearCutoff != 0 ? l.NearCutoff : 0); rows[o + 2] = 0;
            rows[o + 3] = (float)e[0]; rows[o + 4] = (float)e[1]; rows[o + 5] = (float)e[2]; rows[o + 6] = (float)rotation; rows[o + 7] = (float)e[4]; rows[o + 8] = (float)e[5]; rows[o + 9] = (float)e[6];
            rows[o + 10] = (float)(-bo[0] / bo[2]); rows[o + 11] = (float)(-bo[1] / bo[3]);
            rows[o + 12] = (float)r; rows[o + 13] = (float)g; rows[o + 14] = (float)bl; rows[o + 15] = (float)opacity;
            for (int j = 0; j < 4; j++) { rows[o + 16 + j] = (float)frame[j]; rows[o + 20 + j] = (float)next[j]; }
            rows[o + 24] = (float)uv0; rows[o + 25] = (float)uv1; rows[o + 26] = (float)mu; rows[o + 27] = (float)mv;
            rows[o + 28] = (float)(l.UvScroll0 * clock / 60); rows[o + 29] = (float)(l.UvScroll1 * clock / 60);
            rows[o + 30] = (float)palette; rows[o + 31] = (float)blackPoint; rows[o + 32] = (float)blend;
            rows[o + 33] = (float)e[12]; rows[o + 34] = (float)e[13]; rows[o + 35] = (float)e[14];
            return count + 1;
        }

        // ---- one emitter's rows -------------------------------------------------------------------------------------------
        // Appends the rows of `layer` at `age` (seconds since the effect began) to rows[count*36..]; returns the new count.
        // transform: the layer's world matrix (column-major, three.js elements): for a world-space layer the birth transform
        // (the page sends only layers whose owner never moves), else root x basis applied to each presented position.
        ParticleSample sample;
        readonly double[] wp = new double[3];
        public int Emit(int layerId, double age, uint seed, double[] transform, double startTick, double endTick, double clock, bool foreground, double share, ref float[] rows, int count)
        {
            if (!layers.TryGetValue(layerId, out var l)) throw new KeyNotFoundException("particle layer " + layerId);
            double elapsed = age - l.Delay; if (elapsed < 0 || share <= 0) return count;
            double duration = l.Timed ? l.Duration : JsMax(l.Duration, elapsed); long birthsAt = System.Diagnostics.Stopwatch.GetTimestamp(); var births = Births(l, seed, duration); StatBirthClock += System.Diagnostics.Stopwatch.GetTimestamp() - birthsAt;
            if (elapsed >= births.End) return count;
            double systemAge = l.Looping ? 0 : duration > 0 ? JsMin(1, elapsed / duration) : 0;
            var world = l.World ? transform : null; var list = births.List;
            if (births.Incremental && births.MaxLife >= 0)
            {
                double from = elapsed - births.MaxLife; int lo = 0, hi = list.Count; while (lo < hi) { int mid = (lo + hi) >> 1; if (list[mid].Born < from) lo = mid + 1; else hi = mid; }
                double last = Math.Min(elapsed, EmissionWindow(l) + 1e-7);
                for (int i = lo; i < list.Count; i++) { var b = list[i]; if (b.Born > last) break; if (elapsed - b.Born < b.Life && Kept(b, share)) count = Row(l, b, elapsed, systemAge, world, transform, startTick, endTick, clock, foreground, ref rows, count); }
                return count;
            }
            for (int i = 0; i < list.Count; i++) { var b = list[i]; if (elapsed >= b.Born && elapsed - b.Born < b.Life && Kept(b, share)) count = Row(l, b, elapsed, systemAge, world, transform, startTick, endTick, clock, foreground, ref rows, count); }
            return count;
        }
        // equipment-particles.js kept: the share of a full-rate history that the location LOD leaves.
        static bool Kept(ParticleBirth b, double share) => share >= 1 || Frac(b.Index * .6180339887498949) < share;
        readonly double[] axis = new double[3], still = new double[3];
        int Row(ParticleLayer l, ParticleBirth b, double elapsed, double systemAge, double[]? world, double[] transform, double startTick, double endTick, double clock, bool foreground, ref float[] rows, int count)
        {
            // equipment-scene.js transformAt: a world-space birth after its owner ended has no transform (NaN position, not drawn).
            if (world != null && startTick + 60 * (l.Delay + b.Born) >= endTick) return count;
            if (b.Pending) Complete(l, b);
            StateAt(l, b, elapsed - b.Born, systemAge, world, ref sample); ref var p = ref sample;
            if (p.Unrendered || !Finite(p.X) || !Finite(p.Y) || !Finite(p.Z)) return count;
            double x = p.X, y = p.Y, z = p.Z; if (world == null) { Point(transform, x, y, z, wp); x = wp[0]; y = wp[1]; z = wp[2]; }
            if (rows.Length < (count + 1) * RowFloats) Array.Resize(ref rows, Math.Max((count + 1) * RowFloats, rows.Length * 2));
            int o = count * RowFloats; var bo = l.Bounds; var frames = l.Frames;
            double[] frame = p.FrameIndex >= 0 && p.FrameIndex < frames.Length ? frames[p.FrameIndex] : new double[] { 0, 0, 1, 1 };
            double[] next = p.FrameIndex >= 0 && p.FrameIndex < frames.Length ? frames[(p.FrameIndex + 1) % frames.Length] : frame;
            rows[o] = foreground ? 0 : (float)(l.NearRange > 0 ? 1 / l.NearRange : 0); rows[o + 1] = foreground ? 0 : (float)(Finite(l.NearCutoff) && l.NearCutoff != 0 ? l.NearCutoff : 0); rows[o + 2] = 0;
            double wide = p.Size * bo[2] * p.Aspect; rows[o + 3] = (float)wide; rows[o + 4] = 0; rows[o + 5] = 0;
            // particle-row-layout.js billboardAxis: 2 along / 3 across the velocity (an initial speed of 0 keeps 0.001 along the emission
            // direction), 4 world vertical, 6 the emitter's up axis. The plane itself is built per view (spritePlane).
            if (l.Style == 2 || l.Style == 3 || l.Style == 4 || l.Style == 6)
            {
                if (l.Style == 4) { axis[0] = 0; axis[1] = 0; axis[2] = 1; }
                else if (l.Style == 6) Vector(transform, 0, 0, 1, axis);
                else
                {
                    axis[0] = vel[0]; axis[1] = vel[1]; axis[2] = vel[2];
                    if (b.Still) { if (world != null) Vector(world, b.Direction[0], b.Direction[1], b.Direction[2], still); else Array.Copy(b.Direction, still, 3); for (int j = 0; j < 3; j++) axis[j] = axis[j] + .001 * still[j]; }
                    if (world == null) Vector(transform, axis[0], axis[1], axis[2], axis);
                }
                double al = Hypot3(axis[0], axis[1], axis[2]);
                if (al > 0 && Finite(al)) { rows[o + 3] = (float)(axis[0] / al * wide); rows[o + 4] = (float)(axis[1] / al * wide); rows[o + 5] = (float)(axis[2] / al * wide); }
            }
            rows[o + 6] = (float)(p.Rotation + ((l.AppearanceFlags & 32) != 0 ? Math.PI / 2 : 0)); rows[o + 7] = 0; rows[o + 8] = (float)(p.Size * bo[3]); rows[o + 9] = 0;
            rows[o + 10] = (float)(-bo[0] / bo[2]); rows[o + 11] = (float)(-bo[1] / bo[3]);
            rows[o + 12] = (float)p.R; rows[o + 13] = (float)p.G; rows[o + 14] = (float)p.B; rows[o + 15] = (float)Math.Max(0, p.Alpha);
            for (int j = 0; j < 4; j++) { rows[o + 16 + j] = (float)frame[j]; rows[o + 20 + j] = (float)next[j]; }
            rows[o + 24] = 1; rows[o + 25] = 1; rows[o + 26] = p.MirrorU ? 1 : 0; rows[o + 27] = p.MirrorV ? 1 : 0;
            rows[o + 28] = (float)(l.UvScroll0 * clock / 60); rows[o + 29] = (float)(l.UvScroll1 * clock / 60);
            rows[o + 30] = (float)p.Palette; rows[o + 31] = (float)p.BlackPoint; rows[o + 32] = l.FrameBlend && (l.AnimationFlags & 4) == 0 ? (float)p.FrameBlend : 0;
            rows[o + 33] = (float)x; rows[o + 34] = (float)y; rows[o + 35] = (float)z;
            return count + 1;
        }
    }
}
