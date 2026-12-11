// Ports of desktop/web/halo3-shadows.js (the projected-shadow direction helpers 28c6f5..28ca54 the cache uses),
// halo3-object-lighting.js (the 28c2c4 normal-object probe cache lifecycle: 28be18/28bd80 interpolation, 2b6bc8 cube
// selection, the 28b960 change-colour packing) and halo3-actor-lighting.js (298b50 -> 298ff0 -> 298cc4 upload packet).
using System;
using System.Collections.Generic;
using static MCCTheaterViewer.NativeLighting.Nl;

namespace MCCTheaterViewer.NativeLighting
{
    internal static class Shadows
    {
        // 28c6f5-28c77c: the resolved probe direction negated and normalized; length < .01 gives (0,0,-1).
        public static float[] TargetDirection(Probe probe)
        {
            var v = new[] { F(-F(probe.Direction[0])), F(-F(probe.Direction[1])), F(-F(probe.Direction[2])) };
            float length = Length3(v);
            if (length < F(.01)) return new float[] { 0, 0, -1 };
            float inverse = F(1.0 / length); return new[] { Mul(v[0], inverse), Mul(v[1], inverse), Mul(v[2], inverse) };
        }
        // 28c9e4-28ca25: z = -|z|, at most -0.1, no renormalize.
        public static float[] ConstrainCachedDirection(float[] d) => new[] { F(d[0]), F(d[1]), Min(F(-Math.Abs(F(d[2]))), F(-.1)) };
        // 28ca54: rotate toward the new direction and approach its magnitude.
        public static float[] AdvanceDirection(float[] previous, float[] target, float amount)
        {
            var a = new[] { F(previous[0]), F(previous[1]), F(previous[2]) }; var b = new[] { F(target[0]), F(target[1]), F(target[2]) }; float step = F(amount), epsilon = F(.0001);
            float la = Min(10f, Max(epsilon, Length3(a))), lb = Min(10f, Max(epsilon, Length3(b)));
            float ia = F(1.0 / la), ib = F(1.0 / lb);
            var an = new[] { Mul(a[0], ia), Mul(a[1], ia), Mul(a[2], ia) }; var bn = new[] { Mul(b[0], ib), Mul(b[1], ib), Mul(b[2], ib) };
            float dot = Add(Add(Mul(bn[1], an[1]), Mul(bn[0], an[0])), Mul(bn[2], an[2]));
            float ClampDelta(float v) => Min(step, Max(F(-step), v));
            if (Math.Abs(dot) >= F(.9999) || la <= epsilon || lb <= epsilon) return new[] { Add(a[0], ClampDelta(Sub(b[0], a[0]))), Add(a[1], ClampDelta(Sub(b[1], a[1]))), Add(a[2], ClampDelta(Sub(b[2], a[2]))) };
            float angle = Mul(F(Math.Acos(Min(1.0, Max(-1.0, dot)))), step);
            var axis = new[] { Sub(Mul(bn[2], an[1]), Mul(bn[1], an[2])), Sub(Mul(bn[0], an[2]), Mul(bn[2], an[0])), Sub(Mul(bn[1], an[0]), Mul(bn[0], an[1])) };
            float axisLength = Length3(axis); if (axisLength >= epsilon) { float inv = F(1.0 / axisLength); axis = new[] { Mul(axis[0], inv), Mul(axis[1], inv), Mul(axis[2], inv) }; }
            float cosine = F(Math.Cos(angle)), sine = F(Math.Sin(angle));
            float along = Mul(Add(Add(Mul(axis[0], an[0]), Mul(axis[1], an[1])), Mul(axis[2], an[2])), Sub(1, cosine));
            var rotated = new[]
            {
                Sub(Add(Mul(axis[0], along), Mul(an[0], cosine)), Mul(Sub(Mul(axis[2], an[1]), Mul(an[2], axis[1])), sine)),
                Sub(Add(Mul(along, axis[1]), Mul(an[1], cosine)), Mul(Sub(Mul(axis[0], an[2]), Mul(an[0], axis[2])), sine)),
                Sub(Add(Mul(along, axis[2]), Mul(an[2], cosine)), Mul(Sub(Mul(an[0], axis[1]), Mul(axis[0], an[1])), sine))
            };
            float magnitude = Add(la, ClampDelta(Sub(lb, la))); return new[] { Mul(rotated[0], magnitude), Mul(rotated[1], magnitude), Mul(rotated[2], magnitude) };
        }
    }

    internal sealed class EnvironmentState
    {
        public int Bsp = -1, Cluster = -1, Point = -1, Cube = -1, PreviousBsp = -1, PreviousCluster = -1, PreviousPoint = -1, PreviousCube = -1;
        public EnvironmentState Clone() => (EnvironmentState)MemberwiseClone();
    }
    internal sealed class ClusterCubemap { public float[] Position = new float[3]; public int Bitmap; }

    // The JS cache "state" record: 28c2c4's per-object cache fields the viewer reproduces.
    internal sealed class LifecycleState
    {
        public int LastProbeFrame = -1, LastUpdateFrame = -1; public bool CurrentValid, TargetValid, Converged = true;
        public double[] Position = new double[3]; public float Phase;
        public EnvironmentState? Environment; public Probe? Target, Current; public float[]? ShadowTarget, ShadowCurrent;
        public LifecycleState Clone()
        {
            // Target and Current are never mutated after they are assigned (the lifecycle replaces them), so the copy shares them:
            // the JS kept object identity the same way ({...state}), and updateReplayCache compares it.
            var s = (LifecycleState)MemberwiseClone(); s.Position = Copy(Position); s.Environment = Environment?.Clone();
            s.ShadowTarget = ShadowTarget == null ? null : Copy(ShadowTarget); s.ShadowCurrent = ShadowCurrent == null ? null : Copy(ShadowCurrent); return s;
        }
    }
    internal sealed class LifecycleInput
    {
        public int Frame; public double[] Position = new double[3]; public double[] Motion = new double[3]; public double Radius, Importance; public bool AllowStationaryRefresh;
        public bool HasEnvironment; public int LocationBsp = -1, LocationCluster = -1; public Func<int, int, List<ClusterCubemap>?>? Points;
    }
    internal sealed class ProduceResult { public bool Accepted; public Probe? Probe; public bool CanInterpolate; }

    internal static class ObjectLightingCache
    {
        static bool Valid(Probe? p) => p != null && p.Resolved && p.HasScalar && Finite(p.Scalar1ec);

        static void Schedule(LifecycleState state, LifecycleInput input, out bool skipped, out bool query, out bool updateRequested, out bool forceSnap, out bool converged)
        {
            skipped = false; query = false; updateRequested = false; forceSnap = false; converged = state.Converged;
            int age = ToInt32((double)input.Frame - state.LastProbeFrame);
            if (age == 0) { skipped = true; return; }
            int updateAge = ToInt32((double)input.Frame - state.LastUpdateFrame); bool initial = !state.CurrentValid || !state.TargetValid;
            if (age < 0) age = 1;
            float d0 = Sub(input.Position[0], state.Position[0]), d1 = Sub(input.Position[1], state.Position[1]), d2 = Sub(input.Position[2], state.Position[2]);
            float distance = Sqrt(Add(Add(Mul(d1, d1), Mul(d0, d0)), Mul(d2, d2)));
            bool missedUpdate = state.LastUpdateFrame == -1 || updateAge > 1;
            if (initial) { query = true; forceSnap = true; }
            else
            {
                float threshold = Max(F(.05), Mul(Max(Div(.2, Max(F(age), 1f)), F(.05)), input.Radius));
                if (distance > threshold && age > 2) query = true;
                if (!missedUpdate && !input.AllowStationaryRefresh)
                {
                    var v = input.Motion; float speed = Sqrt(Add(Add(Mul(v[0], v[0]), Mul(v[1], v[1])), Mul(v[2], v[2])));
                    if (speed < F(.0001)) { query = false; converged = true; forceSnap = true; }
                }
            }
            updateRequested = query;
            if (!initial && query && state.LastProbeFrame != -1 && updateAge < 2)
            {
                float importance = F(input.Importance); int minimumAge = importance > 400 ? 2 : importance > 200 ? 5 : importance > 100 ? 8 : importance > 50 ? 15 : importance > 10 ? 45 : 60;
                query = age > minimumAge;
            }
            if (updateRequested && missedUpdate) forceSnap = true;
        }

        static void UpdateAmounts(double[] motion, double radius, float phase, out float probe, out float shadow, out float nextPhase)
        {
            float speed = Sqrt(Add(Add(Mul(motion[0], motion[0]), Mul(motion[1], motion[1])), Mul(motion[2], motion[2])));
            float Clamp(float v) => (float)Min(1.0, Max(0.0, v));
            float motionAmount = Clamp(Div(Sub(speed, .15), 29.85)), size = F(radius) > F(.0001) ? F(radius) : 1;
            // Time controls: both scales disabled (neutral viewer switches) -> scale 1.
            float scale = Mul(1, 1);
            float raw = Max(F(.08), Mul(Mul(Clamp(Div(motionAmount, size)), .2), scale));
            probe = Clamp(raw); shadow = Mul(raw, .1); nextPhase = (float)Min(1.0, Add(phase, Mul(raw, .5)));
        }

        static Probe AdvanceProbe(Probe previous, Probe target, float amount, out bool converged)
        {
            float t = F(amount), oneMinus = Sub(1, t);
            float Magnitude(float[] c) { float s = 0; foreach (var v in c) s = Add(s, Mul(v, v)); return Max(F(.00001), Sqrt(s)); }
            var oldLength = new[] { Magnitude(previous.Sh[0]), Magnitude(previous.Sh[1]), Magnitude(previous.Sh[2]) }; var newLength = new[] { Magnitude(target.Sh[0]), Magnitude(target.Sh[1]), Magnitude(target.Sh[2]) };
            float MagnitudeBlend(float a, float b) { float oldLog = F(Math.Log(a)), newLog = F(Math.Log(b)); return F(Math.Exp(Math.Abs(Sub(oldLog, newLog)) < 5 ? Add(Mul(oneMinus, oldLog), Mul(newLog, t)) : Mul(Add(newLog, oldLog), .5))); }
            var lengths = new[] { MagnitudeBlend(oldLength[0], newLength[0]), MagnitudeBlend(oldLength[1], newLength[1]), MagnitudeBlend(oldLength[2], newLength[2]) };
            var result = new Probe { Resolved = true, Route = previous.Route, CanInterpolate = previous.CanInterpolate, Attempted = previous.Attempted, SourceBsp = previous.SourceBsp, SourceInstance = previous.SourceInstance, SourceSurface = previous.SourceSurface };
            for (int i = 0; i < 3; i++) for (int j = 0; j < 9; j++) result.Sh[i][j] = Mul(Add(Mul(Div(target.Sh[i][j], newLength[i]), t), Mul(Div(previous.Sh[i][j], oldLength[i]), oneMinus)), lengths[i]);
            for (int i = 0; i < 3; i++) result.Intensity[i] = Add(Mul(previous.Intensity[i], oneMinus), Mul(target.Intensity[i], t));
            result.Direction = Shadows.AdvanceDirection(previous.Direction, target.Direction, t);
            result.Scalar1ec = Add(Mul(target.Scalar1ec, t), Mul(previous.Scalar1ec, oneMinus));
            float difference = 0;
            for (int j = 0; j < 9; j++) for (int i = 0; i < 3; i++) difference = Add(difference, Math.Abs(Sub(result.Sh[i][j], target.Sh[i][j])));
            for (int i = 0; i < 3; i++) difference = Add(difference, Math.Abs(Sub(result.Intensity[i], target.Intensity[i])));
            for (int i = 0; i < 3; i++) difference = Add(difference, Math.Abs(Sub(result.Direction[i], target.Direction[i])));
            float threshold = Mul(Add(Add(newLength[1], newLength[0]), newLength[2]), .05);
            converged = threshold > difference;
            return result;
        }

        // 2b6bc8: nearest cluster cubemap point with the 0.1 hysteresis inside the same cluster. Returns false when unchanged.
        static bool SelectEnvironmentCube(EnvironmentState env, int locationBsp, int locationCluster, double[] position, Func<int, int, List<ClusterCubemap>?> points, out EnvironmentState next, out float blend)
        {
            next = env; blend = 0;
            if (locationBsp < 0 || locationBsp > 254 || locationCluster < 0 || locationCluster > 255) return false; // null / outside location: unchanged
            var p = new[] { F(position[0]), F(position[1]), F(position[2]) };
            float D2(float[] q) => Add(Add(Mul(Sub(p[1], q[1]), Sub(p[1], q[1])), Mul(Sub(p[0], q[0]), Sub(p[0], q[0]))), Mul(Sub(p[2], q[2]), Sub(p[2], q[2])));
            ClusterCubemap? old = null;
            if (env.Bsp != -1 && env.Point != -1) { var list0 = points(env.Bsp, env.Cluster); if (list0 != null && env.Point < list0.Count) old = list0[env.Point]; }
            var list = points(locationBsp, locationCluster) ?? throw new InvalidOperationException("Native cluster cubemaps missing for BSP " + locationBsp + " cluster " + locationCluster);
            int best = -1; float minimum = F(3.4028234663852886e38);
            for (int i = 0; i < list.Count; i++) { float d = D2(list[i].Position); if (minimum > d) { minimum = d; best = i; } }
            if (best < 0) return false;
            bool change = true;
            if (old != null && env.Bsp == locationBsp && env.Cluster == locationCluster) { float k = Sub(1, F(.1)); change = Mul(D2(old.Position), Mul(k, k)) > minimum; }
            if (!change) return false;
            next = new EnvironmentState { PreviousBsp = env.Bsp, PreviousCluster = env.Cluster, PreviousPoint = env.Point, PreviousCube = env.Cube, Bsp = locationBsp, Cluster = locationCluster, Point = best, Cube = list[best].Bitmap };
            if (old == null) { next.PreviousBsp = next.Bsp; next.PreviousCluster = next.Cluster; next.PreviousPoint = next.Point; next.PreviousCube = next.Cube; blend = 1; }
            return true;
        }

        public static LifecycleState UpdateProbeCache(LifecycleState state, LifecycleInput input, Func<ProduceResult> produce, ref int queriesMade)
        {
            Schedule(state, input, out bool skipped, out bool query, out bool updateRequested, out bool forceSnap, out bool converged);
            var next = state.Clone(); next.LastUpdateFrame = input.Frame;
            if (input.HasEnvironment && next.Environment == null) { next.Environment = new EnvironmentState(); next.Phase = 1; }
            if (skipped) return next;
            next.Converged = converged;
            if (query && input.HasEnvironment && next.Phase >= 1)
            {
                if (SelectEnvironmentCube(next.Environment!, input.LocationBsp, input.LocationCluster, input.Position, input.Points!, out var selected, out float blend)) { next.Environment = selected; next.Phase = blend; }
            }
            if (query)
            {
                next.LastProbeFrame = input.Frame;
                var result = produce(); queriesMade++;
                if (result.Probe != null) next.Target = result.Probe;
                if (result.Accepted)
                {
                    if (!Valid(next.Target)) throw new InvalidOperationException("Accepted native probe packet and interpolation flag required");
                    next.TargetValid = true; next.Position = new double[] { F(input.Position[0]), F(input.Position[1]), F(input.Position[2]) }; next.Converged = false;
                    forceSnap |= !result.CanInterpolate;
                    next.ShadowTarget = Shadows.TargetDirection(next.Target!);
                }
            }
            if ((updateRequested && next.TargetValid) || !next.Converged)
            {
                if (!Valid(next.Target)) throw new InvalidOperationException("Native target cache contents required before probe update");
                if (!next.CurrentValid || forceSnap) { next.Current = next.Target!.Clone(); next.Converged = true; if (next.ShadowTarget != null) next.ShadowCurrent = Copy(next.ShadowTarget); }
                else
                {
                    UpdateAmounts(input.Motion, input.Radius, next.Phase, out float probeAmount, out float shadowAmount, out float phase);
                    var blended = AdvanceProbe(next.Current!, next.Target!, probeAmount, out bool blendConverged);
                    next.Current = blended; next.Converged = blendConverged; next.Phase = phase;
                    if (next.ShadowTarget != null) next.ShadowCurrent = next.ShadowCurrent != null ? Shadows.AdvanceDirection(next.ShadowCurrent, next.ShadowTarget, shadowAmount) : Copy(next.ShadowTarget);
                }
                next.CurrentValid = true;
            }
            else next.Phase = (float)Min(1.0, Add(next.Phase, 1));
            if (next.ShadowCurrent != null) next.ShadowCurrent = Shadows.ConstrainCachedDirection(next.ShadowCurrent);
            return next;
        }

        // 28b960 / 288f7f: a present colour round-trips the 8-bit packing; an absent slot is black.
        static uint PackChangeColor(float[] color)
        {
            int Integer(float x) => TruncSs(Mul(x, 255));
            int r = Integer(color[0]), g = Integer(color[1]), b = Integer(color[2]);
            return unchecked((uint)((((r << 8) | g) << 8 | b) | unchecked((int)0xff000000)));
        }
        static float[] UnpackChangeColor(uint packed) { float scale = F(1.0 / 255); return new[] { Mul((packed >> 16) & 255, scale), Mul((packed >> 8) & 255, scale), Mul(packed & 255, scale) }; }
        public static float[][] ShaderChangeColors(float[]?[] colors)
        {
            var result = new float[4][]; for (int i = 0; i < 4; i++) result[i] = colors[i] == null ? new float[] { 0, 0, 0 } : UnpackChangeColor(PackChangeColor(colors[i]!)); return result;
        }
    }

    internal static class ActorLighting
    {
        public static float LightingScale(float[][] sh, float minimumLighting)
        {
            if (F(minimumLighting) <= 0) return 1;
            float magnitude = 0;
            for (int i = 0; i < 4; i++) magnitude = Add(magnitude, Add(Add(Mul(Math.Abs(F(sh[0][i])), .21265600621700287), Mul(Math.Abs(F(sh[1][i])), .7151579856872559)), Mul(Math.Abs(F(sh[2][i])), .07218559831380844)));
            return Max(1f, F(F(minimumLighting) / Max(magnitude, F(.001))));
        }
        public static float[] Pack(float[][] sh, float scale)
        {
            var result = new float[40]; float sqrt3 = F(Math.Sqrt(3));
            result[0] = sh[0][0]; result[1] = sh[1][0]; result[2] = sh[2][0]; result[3] = 0;
            for (int color = 0; color < 3; color++)
            {
                var c = sh[color]; float quadratic = Mul(sqrt3, c[6]);
                result[4 + color * 4] = c[3]; result[5 + color * 4] = c[1]; result[6 + color * 4] = -c[2]; result[7 + color * 4] = 0;
                result[16 + color * 4] = -c[4]; result[17 + color * 4] = c[5]; result[18 + color * 4] = c[7]; result[19 + color * 4] = 0;
                result[28 + color * 4] = -c[8]; result[29 + color * 4] = c[8]; result[30 + color * 4] = -quadratic; result[31 + color * 4] = quadratic;
            }
            for (int i = 0; i < 40; i++) result[i] = Mul(scale, result[i]);
            return result;
        }
        public static float[] Packet(Probe probe, float minimumLighting, out float scale)
        {
            if (!probe.Resolved) throw new InvalidOperationException("Resolved native probe and normal lighting mode required");
            scale = LightingScale(probe.Sh, minimumLighting); return Pack(probe.Sh, scale);
        }
        // 2b79f2 (the submitted-exposure branch): sqrt(authored / exposure) in float32; <= 0 disables.
        public static float MinimumLighting(float authored, float exposure)
        {
            if (F(authored) <= 0) return -1;
            float e = F(exposure); if (!Finite(e) || e <= 0) throw new InvalidOperationException("Positive resolved native exposure required");
            return F(Math.Sqrt(F(F(authored) / e)));
        }
    }
}
