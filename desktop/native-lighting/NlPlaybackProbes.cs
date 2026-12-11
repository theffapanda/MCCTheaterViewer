// Port of desktop/web/halo3-playback-probes.js: the per-subject queries (geometry, the static probe cache around
// sample(), the scenery identity routes 3ae77c / 3426dc / 34b994, fixed probes) and updateReplayCache, the thin replay
// binding to the recovered 28c2c4 lifecycle (film ticks own the frame age; redraws do not advance history).
using System;
using System.Collections.Generic;
using static MCCTheaterViewer.NativeLighting.Nl;

namespace MCCTheaterViewer.NativeLighting
{
    internal sealed class LightingSubject
    {
        public string Id = "", Tag = ""; public double[] Position = new double[3], Up = new double[3], Basis = new double[9]; public double Scale = 1; public double[]? Motion;
        public double Basis3(int i, int j) => Basis[i * 3 + j];
    }
    internal sealed class SceneryIdentity { public string Tag = ""; public uint UniqueId; public int ObjectType, Source, OriginBsp; public bool HasModelFlags; public int ModelFlags; public int LightAirprobe; }
    internal sealed class SceneryRoute { public string Route = ""; public string Reason = ""; public int Bsp = -1, Index = -1; public HalfProbe? Probe; }

    // The JS cache record for one subject (updateReplayCache's return plus update()'s additions).
    internal sealed class ProbeCacheEntry
    {
        public string Identity = ""; public PoseKey Signature; public double Clock; public int Frame; public int? SeekEpoch; public double[] SubjectPosition = new double[3];
        public LifecycleState? State; public Probe? Probe; public int QueriesMade; public bool Reset, Specialized, PartialPacket, FromHistory; public string? SceneryRoute; public string? Error;
        public int ObjectType; public float[]? Packet; public float PacketMinimumLighting = -1; public Probe? PacketProbe; public float PacketScale = 1;
        public Location? ReflectionLocation; public EnvironmentState? EnvironmentSelection; public float ReflectionBlend = 1; public int ReflectionCube = -1, ReflectionCube1 = -1; public bool ReflectionCubeFallback, ReflectionCube1Fallback;
        public string MinimumStatus = ""; public string? MinimumReason;
        public ProbeCacheEntry ShallowCopy() => (ProbeCacheEntry)MemberwiseClone();
    }
    // The pose signature compared for equality (JS string of tag | position | up | basis | scale: value equality, -0 == 0, NaN == NaN).
    internal struct PoseKey : IEquatable<PoseKey>
    {
        public string Tag; public double[] Values; // 16 values: position 3, up 3, basis 9, scale
        public static PoseKey Of(LightingSubject s) { var v = new double[16]; Array.Copy(s.Position, 0, v, 0, 3); Array.Copy(s.Up, 0, v, 3, 3); Array.Copy(s.Basis, 0, v, 6, 9); v[15] = s.Scale; return new PoseKey { Tag = s.Tag, Values = v }; }
        public bool Equals(PoseKey o) { if (Tag != o.Tag || Values == null || o.Values == null) return false; for (int i = 0; i < 16; i++) { double a = Values[i], b = o.Values[i]; if (!(a == b || double.IsNaN(a) && double.IsNaN(b))) return false; } return true; }
        public override bool Equals(object? obj) => obj is PoseKey k && Equals(k);
        public override int GetHashCode() { int h = Tag?.GetHashCode() ?? 0; if (Values != null) for (int i = 0; i < 16; i++) { double v = Values[i] == 0 ? 0 : Values[i]; h = h * 31 + (double.IsNaN(v) ? 7 : v.GetHashCode()); } return h; }
    }
    // The static probe cache key (JSON.stringify of the exact numbers: -0 distinct, non-finite bypasses).
    internal struct ProbeCacheKey : IEquatable<ProbeCacheKey>
    {
        public string Tag; public long[] Bits;
        public static bool TryOf(LightingSubject s, out ProbeCacheKey key)
        {
            key = default; var bits = new long[16]; var v = PoseKey.Of(s).Values;
            for (int i = 0; i < 16; i++) { if (!Finite(v[i])) return false; bits[i] = BitConverter.DoubleToInt64Bits(v[i]); }
            key = new ProbeCacheKey { Tag = s.Tag, Bits = bits }; return true;
        }
        public bool Equals(ProbeCacheKey o) { if (Tag != o.Tag) return false; for (int i = 0; i < 16; i++) if (Bits[i] != o.Bits[i]) return false; return true; }
        public override bool Equals(object? obj) => obj is ProbeCacheKey k && Equals(k);
        public override int GetHashCode() { int h = Tag.GetHashCode(); for (int i = 0; i < 16; i++) h = h * 31 + Bits[i].GetHashCode(); return h; }
    }

    internal sealed class PlaybackProbes
    {
        readonly SceneLightingResources r; readonly int activeMask;
        readonly Dictionary<string, SceneryIdentity> identities = new(); readonly Dictionary<SceneryIdentity, SceneryRoute> routes = new();
        // StaticProbeCache: 512 entries, least recently used evicted.
        readonly Dictionary<ProbeCacheKey, LinkedListNode<KeyValuePair<ProbeCacheKey, Probe>>> cacheIndex = new(); readonly LinkedList<KeyValuePair<ProbeCacheKey, Probe>> cacheOrder = new();
        public int CacheHits, CacheMisses, CacheBypasses, CacheEvictions; const int CacheLimit = 512;
        public PlaybackProbes(SceneLightingResources resources) { r = resources; activeMask = resources.Query.ActiveMask; }
        public SceneLightingResources Resources => r;

        public void Identify(string subjectId, SceneryIdentity? identity) { if (identity != null) identities[subjectId] = identity; else identities.Remove(subjectId); }
        public bool HasIdentity(string subjectId, out SceneryIdentity? identity) => identities.TryGetValue(subjectId, out identity);

        public ObjectDefinition Object(LightingSubject subject) => r.ObjectsByTag.TryGetValue(subject.Tag, out var o) ? o : throw new InvalidOperationException("Object definition absent from selected map: " + subject.Tag);

        public void Geometry(LightingSubject subject, out double[] position, out double radius, out int type)
        {
            var d = Object(subject); radius = d.BoundingRadius * subject.Scale;
            if (!Finite(radius) || radius <= 0) throw new InvalidOperationException("Authored positive object radius required");
            double s = subject.Scale, X = d.OffsetX, Y = d.OffsetY, Z = d.OffsetZ; var p = subject.Position;
            position = new[]
            {
                p[0] + s * (subject.Basis3(0, 0) * X + subject.Basis3(1, 0) * Y + subject.Basis3(2, 0) * Z),
                p[1] + s * (subject.Basis3(0, 1) * X + subject.Basis3(1, 1) * Y + subject.Basis3(2, 1) * Z),
                p[2] + s * (subject.Basis3(0, 2) * X + subject.Basis3(1, 2) * Y + subject.Basis3(2, 2) * Z)
            };
            type = d.ObjectType;
        }

        // sample(): the object probe rays through the static scene query, then the airprobe fallback.
        Probe SampleUncached(LightingSubject subject)
        {
            Geometry(subject, out var position, out double radius, out int type);
            var rays = ObjectProbeQuery.Rays(position, subject.Up, radius, type);
            bool rejected = false; int attempted = 0;
            foreach (var ray in rays)
            {
                var hit = r.Query.SampleStaticLighting(ray.Origin, ray.Direction, F(1.5), false); attempted++;
                int status;
                // 2289e4 / 22bd70 (228c00..228c27, 22c75a): no hit is 2; any hit whose surface sample fails is 3 (rejected).
                if (!hit.Query.Hit) status = 2;
                else if (hit.Lighting == null || !hit.Lighting.Resolved) status = 3;
                else
                {
                    var probe = hit.Lighting; probe.CanInterpolate = true; probe.Attempted = attempted; probe.SourceBsp = hit.Query.Bsp; probe.SourceInstance = hit.Query.Instance; probe.SourceSurface = hit.Query.Surface;
                    return probe;
                }
                if (status < 0 || status > 5) throw new InvalidOperationException("Native 22bd70 trace status required");
                rejected |= status == 3;
            }
            var air = Probes.AirprobeFallback(r.Airprobes, position, activeMask);
            if (air != null) { air.CanInterpolate = false; air.Attempted = attempted; air.Status = rejected ? 3 : 2; return air; }
            var sky = SkyFallback(position);
            if (sky != null) { sky.Attempted = attempted; sky.Status = rejected ? 3 : 2; return sky; }
            throw new NoLightingSourceException(rejected ? 3 : 2);
        }
        // 3af450, the last source of 3ae77c: the sky the object's cluster sees (2316dc) lights it with the sky render model's SH, the
        // dominant light and the 1ec scalar regenerated from it (22b560). An object outside every BSP (location BSP -1) takes the
        // global sky object's render-model SH instead (299450) with the scalar fixed at 10 (3af6ba). Which sky is the global one on
        // a scenario with several is not ported: only a single-sky scenario resolves there.
        Probe? SkyFallback(double[] position)
        {
            if (r.SkySh.Count == 0) return null;
            var location = Spatial.Locate(r.SpatialBsps, position, activeMask, null);
            if (location.Outside)
            {
                if (r.SkySh.Count != 1 || r.SkySh[0] == null) return null;
                var global = Probes.ExpandFullSh(r.SkySh[0]!); global.Scalar1ec = 10; global.Route = "sky-default"; global.CanInterpolate = false; return global;
            }
            if (!r.SkyClusters.TryGetValue(location.Bsp, out var clusters) || location.Cluster < 0 || location.Cluster >= clusters.Length) return null;
            int index = clusters[location.Cluster]; if (index < 0 || index >= r.SkySh.Count) return null;
            var sh = r.SkySh[index]; if (sh == null) return null;
            var probe = Probes.ExpandFullSh(sh); probe.Route = "sky-fallback"; probe.CanInterpolate = false; return probe;
        }
        // No surface sample and no air probe at the subject. 3ae77c then keeps the record it has (a rejected sample, status 3, with a
        // valid current: 3aebc5..3aec1b) or asks 3af450 for the cluster sky's render-model SH, which the prepared scene does not carry.
        internal sealed class NoLightingSourceException : InvalidOperationException
        {
            public readonly int Status;
            public NoLightingSourceException(int status) : base("No supported authored surface or air lighting at object") { Status = status; }
        }
        public Probe Sample(LightingSubject subject)
        {
            if (!ProbeCacheKey.TryOf(subject, out var key)) { CacheBypasses++; return SampleUncached(subject); }
            if (cacheIndex.TryGetValue(key, out var node)) { cacheOrder.Remove(node); cacheOrder.AddLast(node); CacheHits++; return node.Value.Value.Clone(); }
            CacheMisses++; var value = SampleUncached(subject);
            var added = cacheOrder.AddLast(new KeyValuePair<ProbeCacheKey, Probe>(key, value.Clone())); cacheIndex[key] = added;
            if (cacheOrder.Count > CacheLimit) { var first = cacheOrder.First!; cacheOrder.RemoveFirst(); cacheIndex.Remove(first.Value.Key); CacheEvictions++; }
            return value;
        }

        public SceneryRoute? Route(LightingSubject subject)
        {
            if (!identities.TryGetValue(subject.Id, out var a) || a.Tag != subject.Tag) return null;
            if (!routes.TryGetValue(a, out var route)) routes[a] = route = ResolveSceneryRoute(a);
            return route;
        }
        SceneryRoute ResolveSceneryRoute(SceneryIdentity a)
        {
            if (!a.HasModelFlags) return new SceneryRoute { Route = "unsupported", Reason = "Model hlmt +0xE8 flags unread" };
            if ((a.ModelFlags & 0x28) != 0) return new SceneryRoute { Route = "unsupported", Reason = "Model flag route 3af450/3af3f0 not ported" };
            if (a.LightAirprobe != 0) return new SceneryRoute { Route = "unsupported", Reason = "Placement light airprobe override (+0x154) not ported" };
            if (r.Entries.Count != 1) return new SceneryRoute { Route = "unsupported", Reason = "Object BSP (+0x1A) unknown with several BSPs" };
            var entry = r.Entries[0]; int index = -1;
            if (a.ObjectType == 6) for (int i = 0; i < entry.SceneryLightProbes.Length; i++)
            {
                var o = entry.SceneryLightProbes[i];
                if (o.UniqueId == a.UniqueId && o.ObjectType == a.ObjectType && o.Source == a.Source && (a.Source != 0 || o.OriginBsp == a.OriginBsp)) { index = i; break; }
            }
            return index < 0 ? new SceneryRoute { Route = "dynamic" } : new SceneryRoute { Route = "fixed-probe", Bsp = entry.Index, Index = index, Probe = entry.SceneryLightProbes[index].Probe };
        }
        public Probe? FixedProbe(LightingSubject subject)
        {
            var route = Route(subject); if (route == null || route.Route != "fixed-probe" || route.Probe == null) return null;
            var p = Probes.DecodeFixedProbe(route.Probe.DirectionHalf, route.Probe.IntensityHalf, route.Probe.ShHalf); p.CanInterpolate = false; return p;
        }
        public List<ClusterCubemap>? EnvironmentPoints(int bsp, int cluster)
        {
            foreach (var e in r.Entries) if (e.Index == bsp) return cluster >= 0 && cluster < e.ClusterCubemaps.Length ? e.ClusterCubemaps[cluster] : null;
            return null;
        }

        public ProbeCacheEntry UpdateReplayCache(ProbeCacheEntry? previous, LightingSubject subject, double clock, double importance, int? seekEpoch, Location? environmentLocation, double[] geometryPosition, double geometryRadius, int geometryType)
        {
            if (!Finite(clock) || !Finite(importance)) throw new InvalidOperationException("Replay lighting clock and projected importance required");
            int frame = ToInt32(Math.Floor(clock)); var signature = PoseKey.Of(subject); string identity = subject.Tag + "|" + subject.Scale.ToString("R");
            r.Materials.GameTick = frame;
            var scenery = Route(subject);
            bool seekKnown = seekEpoch.HasValue;
            bool reset = previous == null || previous.Identity != identity || clock < previous.Clock || (seekKnown ? previous.SeekEpoch != seekEpoch : frame - previous.Frame > 1) || (clock == previous.Clock && !signature.Equals(previous.Signature)) || (previous.SceneryRoute ?? null) != (scenery?.Route ?? null);
            if (!reset && signature.Equals(previous!.Signature) && (previous.PartialPacket || previous.Specialized)) { var same = previous.ShallowCopy(); same.Clock = clock; same.Frame = frame; same.SeekEpoch = seekEpoch; same.QueriesMade = 0; same.Reset = false; return same; }
            if (!reset && frame == previous!.Frame) { var same = previous.ShallowCopy(); same.Clock = clock; same.Signature = signature; same.SeekEpoch = seekEpoch; same.QueriesMade = 0; same.Reset = false; return same; }
            var position = geometryPosition; double radius = geometryRadius; int type = geometryType;
            bool specialized = type == 6 && !(scenery != null && scenery.Route != "unsupported"), baked = type == 6 && scenery?.Route == "fixed-probe";
            double[] motion;
            if (subject.Motion != null && subject.Motion.Length == 3 && Finite(subject.Motion[0]) && Finite(subject.Motion[1]) && Finite(subject.Motion[2])) motion = subject.Motion;
            else if (!reset) { motion = new double[3]; for (int i = 0; i < 3; i++) motion[i] = F((subject.Position[i] - previous!.SubjectPosition[i]) * 60 / (frame - previous.Frame)); }
            else motion = new double[3];
            var state = reset || previous!.State == null ? new LifecycleState { Position = Copy(position), Phase = 0 } : previous.State!;
            int queriesMade = 0; Probe? source = previous?.Probe; bool partialPacket = false;
            LifecycleState? next = null;
            if (!specialized)
            {
                // The JS passes an environment object whenever a location was resolved (null for outside): the cache tracks the environment
                // from the first tick (28c2c4 record defaults, phase 1) even when the subject is outside every BSP.
                var input = new LifecycleInput { Frame = frame, Position = position, Motion = motion, Radius = radius, Importance = importance, AllowStationaryRefresh = false, HasEnvironment = true, Points = EnvironmentPoints };
                if (environmentLocation != null) { input.LocationBsp = environmentLocation.Bsp; input.LocationCluster = environmentLocation.Cluster; }
                next = ObjectLightingCache.UpdateProbeCache(state, input, () =>
                {
                    // 3ae77c (3aebc5..3aec1b): a rejected surface sample (3aec3c status 3) with a valid current record skips the air
                    // probes and the fallback and returns unaccepted: the cache keeps its target and current.
                    // Neither source answered (3aec3c failed, 3af3f0 found no probe): unaccepted, as 3ae77c returns when 3af450 fails too.
                    // The cache keeps its target and current; a subject with no record yet still reports the error below.
                    Probe sampled;
                    try { sampled = baked ? FixedProbe(subject) ?? throw new InvalidOperationException("Native fixed probe required") : Sample(subject); }
                    catch (NoLightingSourceException) { if (!state.CurrentValid && !state.TargetValid) throw; return new ProduceResult { Accepted = false }; }
                    if (!baked && (sampled.Route == "airprobe-fallback" || sampled.Route == "sky-fallback" || sampled.Route == "sky-default") && sampled.Status == 3 && state.CurrentValid) return new ProduceResult { Accepted = false };
                    source = sampled;
                    if (!source.HasScalar || !Finite(source.Scalar1ec)) { partialPacket = true; return new ProduceResult { Accepted = false }; }
                    return new ProduceResult { Accepted = true, CanInterpolate = source.CanInterpolate, Probe = source };
                }, ref queriesMade);
            }
            if (specialized) { source = Sample(subject); queriesMade++; }
            Probe? probe;
            if (next != null && !partialPacket)
            {
                // {...source, ...next.current}: the current record (the snapped target, then its blends) carries every probe field,
                // so the result is the current record; the source only matters when there is no current yet.
                if (ReferenceEquals(source, previous?.Probe) && ReferenceEquals(next.Current, previous?.State?.Current)) probe = previous!.Probe;
                else probe = next.Current ?? source;
            }
            else probe = source;
            if (probe == null && !specialized) throw new NoLightingSourceException(2);
            return new ProbeCacheEntry { Identity = identity, Signature = signature, Clock = clock, Frame = frame, SeekEpoch = seekEpoch, SubjectPosition = Copy(subject.Position), State = partialPacket ? null : next, Probe = probe, QueriesMade = queriesMade, Reset = reset, Specialized = specialized, PartialPacket = partialPacket, SceneryRoute = scenery?.Route };
        }
    }
}
