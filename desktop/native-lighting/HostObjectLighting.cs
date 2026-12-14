// Host-owned object lighting (docs/native-renderer.md): the per-tick driver that replaces the browser's
// NativeObjectLighting.update() in native-only mode. Inputs per presented tick: the view (ViewInput) and the lighting
// roots in registry order (RootInput, from the packet's ROOTS section); per bound material the static facts the
// per-material loop read (MaterialLighting, MATLIGHT section). Outputs per draw: whether the root has a probe, the
// minimum-lighting-scaled packet SH and the dominant light; per (material, root) a patched copy of the material record.
using System;
using System.Collections.Generic;
using static MCCTheaterViewer.NativeLighting.Nl;

namespace MCCTheaterViewer.NativeLighting
{
    internal sealed class ViewInput
    {
        public double Clock; public int? SeekEpoch; public double[] Eye = new double[3]; public double TanFactor; public bool Ortho; public double Projection5; public int Height;
        public int ZoneSetIndex = -1; public float Exposure; public bool EldoLike;
    }
    internal sealed class RootInput
    {
        public int Index, Rank; public LightingSubject Subject = new(); public int Kind; public bool Vehicle; public bool HasVitality; public double Vitality;
        public float[]?[]? ChangeColors; public int FunctionTagId = -1; public List<KeyValuePair<string, double>> Imports = new(); public SceneryIdentity? Identity;
    }
    internal sealed class AnimationTarget
    {
        public string Name = ""; public int Word; public int Count = 1; public int Component = -1; public bool FlipY; public double[] Source = new double[4]; public List<MaterialAnimationFunction> Functions = new();
    }
    internal sealed class MaterialLighting
    {
        public int MaterialId; public bool ChangeColors, Emission, DynamicEnvironment, PerPixelEnvironment; public float StaticIllumIntensity; public byte[]? EmissionCurve; public float[] MaterialColor = { 1, 1, 1 };
        public List<AnimationTarget> Animations = new();
    }

    // The viewed unit's history after a seek (preview.js nativeLightingHistory): per tick {tick, position xyz, yaw, motion xyz}
    // from its life start (at most HistoryCap ticks back) to a little past the seek tick. halo3.dll draws the viewed unit every
    // frame (first-person model, own shadow 2A0504), so its object render state (cache +0x20 / +0x250 shadow direction, the probe
    // blend) advanced once per tick since the cache was made; the viewer's seek reset snapped it to the target instead
    // (11-29 Standoff 500/570: own shadow long and far, engine current still easing 0.008 per update from a steeper direction).
    internal sealed class LightingHistory
    {
        public string Subject = "", Tag = ""; public int Epoch; public double[] Rows = Array.Empty<double>(); public const int Stride = 8;
        public double FirstTick => Rows.Length >= Stride ? Rows[0] : double.NaN;
        public double LastTick => Rows.Length >= Stride ? Rows[Rows.Length - Stride] : double.NaN;
        public bool Covers(int tick) => Rows.Length >= Stride && FirstTick <= tick && tick <= LastTick;
    }

    internal sealed class HostObjectLighting
    {
        LightingHistory? history;
        public int HistoryTicks, HistoryFullTicks, HistoryReplays; public double HistoryMs; public string? HistorySubject; public int HistoryEpoch = -1;
        public readonly List<string> HistoryLog = new();
        void LogHistory(string line) { if (HistoryLog.Count >= 24) HistoryLog.RemoveAt(0); HistoryLog.Add(line); }
        public void SetHistory(LightingHistory h) { history = h; LogHistory("set e" + h.Epoch + " " + h.FirstTick + "-" + h.LastTick + " @" + view.Clock + " e" + view.SeekEpoch); }
        public const int DrawFlagProbe = 32, MaterialFlag2Environment = 64;
        readonly SceneLightingResources r; readonly PlaybackProbes probes;
        readonly Dictionary<string, ProbeCacheEntry> cache = new(); readonly Dictionary<string, LightingInputs> subjectInputs = new();
        readonly List<RootState> roots = new(); readonly HashSet<string> active = new(); readonly Dictionary<string, ProbeCacheEntry?> tickSubjects = new();
        readonly Dictionary<long, float[]> overrides = new(); readonly List<float[]> overridePool = new(); int overridesUsed;
        readonly Dictionary<string, int> coverage = new(); public readonly List<string> Errors = new();
        ViewInput view = new(); int tick; double gameSeconds; public int Frames, Subjects, Players, Objects, LitDraws, Queries, Culled, Interpolating;
        public double LastTickMs;

        sealed class LightingInputs { public bool Valid; public string Tag = ""; public double Scale; public double[] Values = new double[15]; public double[]? GeometryPosition; public double GeometryRadius; public int GeometryType; public Location? Location; public int CubeIndex = -1; public bool HasCube; }
        sealed class RootState
        {
            public RootInput Input = null!; public ProbeCacheEntry? Cached; public Dictionary<string, (double value, Exception? error)>? FnInputs; public ObjectDefinition? Owner; public bool OwnerResolved;
            public bool ShieldResolved; public double ShieldChannel; public Exception? ShieldError;
        }

        public HostObjectLighting(SceneLightingResources resources) { r = resources; probes = new PlaybackProbes(resources); }
        public PlaybackProbes Probes => probes;

        void Cover(string feature, string reason) { string key = feature + ": " + reason; coverage[key] = coverage.TryGetValue(key, out var n) ? n + 1 : 1; }

        public void BeginTick(ViewInput v)
        {
            view = v; tick = ToInt32(Math.Floor(v.Clock)); gameSeconds = tick / 60.0;
            roots.Clear(); active.Clear(); tickSubjects.Clear(); overrides.Clear(); overridesUsed = 0; coverage.Clear(); Culled = 0;
            Subjects = Players = Objects = LitDraws = Queries = Interpolating = 0; Frames++;
        }

        // halo3-playback-probes LightingInputCache.update: the authored pose by value (Object.is: -0 distinct, NaN equal).
        static bool SameBits(double a, double b) => BitConverter.DoubleToInt64Bits(a) == BitConverter.DoubleToInt64Bits(b) || double.IsNaN(a) && double.IsNaN(b);
        static bool UpdateInputs(LightingInputs inputs, LightingSubject s)
        {
            var values = PoseKey.Of(s).Values; bool changed = !inputs.Valid || inputs.Tag != s.Tag || !SameBits(inputs.Scale, s.Scale);
            if (!changed) for (int i = 0; i < 15; i++) if (!SameBits(inputs.Values[i], values[i])) { changed = true; break; }
            if (!changed) return false;
            inputs.Valid = true; inputs.Tag = s.Tag; inputs.Scale = s.Scale; Array.Copy(values, inputs.Values, 15); return true;
        }

        // One root in registry order (the JS visitRoot after its material collection: the first root of a subject advances the cache).
        public void VisitRoot(RootInput input)
        {
            var state = new RootState { Input = input }; roots.Add(state);
            var subject = input.Subject; bool first = active.Add(subject.Id);
            if (input.Identity != null) probes.Identify(subject.Id, input.Identity);
            cache.TryGetValue(subject.Id, out var cached);
            if (first)
            {
                try
                {
                    if (!subjectInputs.TryGetValue(subject.Id, out var inputs)) subjectInputs[subject.Id] = inputs = new LightingInputs();
                    bool changed = UpdateInputs(inputs, subject);
                    if (changed) { inputs.GeometryPosition = null; inputs.Location = null; }
                    if (inputs.GeometryPosition == null) { probes.Geometry(subject, out var gp, out double gr, out int gt); inputs.GeometryPosition = gp; inputs.GeometryRadius = gr; inputs.GeometryType = gt; }
                    var geometry = inputs.GeometryPosition; double radius = inputs.GeometryRadius; var eye = view.Eye;
                    double distance = Hypot(geometry[0] - eye[0], geometry[1] - eye[1], geometry[2] - eye[2]);
                    double importance = view.Ortho ? radius * view.Height * Math.Abs(view.Projection5) / 2 : radius * view.Height / (view.TanFactor * Math.Max(distance, radius));
                    var previous = cached;
                    if (changed || inputs.Location == null || inputs.Location.Outside)
                    {
                        int mask = 0; foreach (var b in r.SpatialBsps) mask |= 1 << b.Index;
                        var location = Spatial.Locate(r.SpatialBsps, subject.Position, mask, previous?.ReflectionLocation);
                        inputs.Location = location; inputs.HasCube = false; inputs.CubeIndex = -1;
                        if (!location.Outside) foreach (var c in r.ReflectionClusters) if (c.Cluster == location.Cluster && (c.Bsp == int.MinValue || c.Bsp == location.Bsp)) { inputs.HasCube = true; inputs.CubeIndex = c.Cube; break; }
                    }
                    var environmentLocation = inputs.Location.Outside ? null : inputs.Location;
                    bool replayed = false;
                    var h = history;
                    // Replay whenever the chain has a hole the rows cover: a seek (new epoch or backwards: from the first row), or
                    // presented ticks that jumped inside the epoch (from the last cached tick: the epoch's first packets can carry a
                    // transitional clock before the seek target, and a slow frame can skip ticks the engine still drew).
                    int nowFrame = ToInt32(Math.Floor(view.Clock));
                    if (h != null && h.Subject == subject.Id && (previous == null || previous.Frame != nowFrame - 1 || previous.SeekEpoch != view.SeekEpoch || !previous.FromHistory))
                        LogHistory("visit @" + nowFrame + " e" + view.SeekEpoch + " h e" + h.Epoch + " " + h.FirstTick + "-" + h.LastTick + " prev " + (previous == null ? "null" : previous.Frame + " e" + previous.SeekEpoch + (previous.FromHistory ? " H" : "") + (previous.Error != null ? " err" : "")) + " tag " + (h.Tag == subject.Tag));
                    if (h != null && view.SeekEpoch.HasValue && h.Epoch == view.SeekEpoch.Value && h.Subject == subject.Id && h.Tag == subject.Tag && h.Covers(nowFrame - 1))
                    {
                        // A chain not built from these rows (reset at the seek, or played live before the rows arrived: the page
                        // builds them one frame after the seek tick) replays in full; a history-built chain only fills its hole.
                        bool sameEpoch = previous != null && previous.Error == null && previous.SeekEpoch == view.SeekEpoch && previous.Frame <= nowFrame && previous.FromHistory;
                        ProbeCacheEntry? from = sameEpoch && previous!.Frame >= h.FirstTick ? previous : null;
                        if (!sameEpoch || previous!.Frame < nowFrame - 1)
                        {
                            var replay = ReplayHistory(h, subject, importance, view.Clock, view.SeekEpoch, from);
                            if (replay != null) { previous = replay; replayed = true; }
                        }
                    }
                    cached = (replayed ? null : ReuseUnchanged(previous, changed, view.Clock, importance, view.SeekEpoch))
                        ?? probes.UpdateReplayCache(previous != null && previous.Error != null ? null : previous, subject, view.Clock, importance, view.SeekEpoch, environmentLocation, geometry, radius, inputs.GeometryType);
                    cached.FromHistory = replayed || (previous != null && previous.FromHistory && previous.SeekEpoch == view.SeekEpoch && cached.Frame <= previous.Frame + 1);
                    cached.ObjectType = inputs.GeometryType;
                    if (previous == null || !ReferenceEquals(cached.Probe, previous.Probe) || previous.Packet == null) { cached.Packet = null; cached.PacketMinimumLighting = -1; cached.PacketProbe = null; }
                    else { cached.Packet = previous.Packet; cached.PacketMinimumLighting = previous.PacketMinimumLighting; cached.PacketProbe = previous.PacketProbe; cached.PacketScale = previous.PacketScale; }
                    cached.ReflectionLocation = inputs.Location;
                    var env = cached.State?.Environment;
                    if (env != null)
                    {
                        cached.EnvironmentSelection = env; cached.ReflectionBlend = cached.State!.Phase;
                        cached.ReflectionCube = CubeOf(env.Cube, out cached.ReflectionCubeFallback); cached.ReflectionCube1 = CubeOf(env.PreviousCube, out cached.ReflectionCube1Fallback);
                    }
                    else { cached.EnvironmentSelection = null; cached.ReflectionBlend = 1; cached.ReflectionCube = inputs.HasCube ? inputs.CubeIndex : -1; cached.ReflectionCube1 = -1; cached.ReflectionCubeFallback = cached.ReflectionCube1Fallback = false; }
                    Queries += cached.QueriesMade;
                }
                catch (Exception e) { cached = new ProbeCacheEntry { Error = e.Message }; if (Errors.Count < 4) Errors.Add(subject.Id + ": " + e.Message); }
                cache[subject.Id] = cached;
                Subjects++; if (input.Kind == 1) Players++; else Objects++;
                if (cached.Error != null) Cover("object-probe", cached.Error);
                if (cached.State != null && !cached.State.Converged) Interpolating++;
                // The minimum-lighting-scaled packet (syncMinimumLighting at submission): the submitted exposure, the zone set.
                if (cached.Probe != null && cached.Error == null) EnsurePacket(cached);
            }
            state.Cached = cached;
        }

        // The scene cube index for a dynamic selection (288304: index -1 or an unpickable outside-scenario bitmap binds the default cube).
        int CubeOf(int index, out bool fallback)
        {
            fallback = index < 0 || (r.PickableCubes != null && !r.PickableCubes.Contains(index) && r.UnexportableOutsideCubes.Contains(index));
            // -1 = the default dynamic cube (shadersdefault_bitmapsitmapsdefault_dynamic_cube_map), which the host map scene holds
            // under key -1 (NativeRenderer reflections.defaultDynamicCube); an object never draws without a cube.
            return fallback ? -1 : index;
        }

        // The cache rebuilt tick by tick from the history's first row (cache made: snap to the target there) to the tick before the
        // presented one, each step the same UpdateReplayCache a played tick runs (same seek epoch, so no reset between rows). The
        // subject's pose per row: the film position, the yaw basis (forward, left, up), the recorded motion (preview.js subject).
        ProbeCacheEntry? ReplayHistory(LightingHistory h, LightingSubject live, double importance, double clock, int? seekEpoch, ProbeCacheEntry? from)
        {
            var started = System.Diagnostics.Stopwatch.StartNew(); int frame = ToInt32(Math.Floor(clock)), steps = 0;
            ProbeCacheEntry? prev = from; int mask = 0; foreach (var b in r.SpatialBsps) mask |= 1 << b.Index;
            var rows = h.Rows; int stride = LightingHistory.Stride;
            for (int at = 0; at + stride <= rows.Length; at += stride)
            {
                double tick = rows[at]; if (!Finite(tick) || tick >= frame) break;
                if (from != null && tick <= from.Frame) continue;
                double yaw = rows[at + 4], c = Math.Cos(yaw), s = Math.Sin(yaw);
                var subject = new LightingSubject { Id = live.Id, Tag = live.Tag, Scale = live.Scale, Position = new[] { rows[at + 1], rows[at + 2], rows[at + 3] }, Up = new double[] { 0, 0, 1 },
                    Basis = new[] { c, s, 0, -s, c, 0, 0, 0, 1 }, Motion = new[] { rows[at + 5], rows[at + 6], rows[at + 7] } };
                if (!Finite(subject.Position[0]) || !Finite(subject.Position[1]) || !Finite(subject.Position[2])) continue;
                probes.Geometry(subject, out var geometry, out double radius, out int type);
                var location = Spatial.Locate(r.SpatialBsps, subject.Position, mask, prev?.ReflectionLocation);
                // A tick with no lighting source and no record yet has nothing to carry: skip it, so one such tick cannot fail the
                // whole replay (the chain starts at the first tick that resolves).
                ProbeCacheEntry stepped;
                try { stepped = probes.UpdateReplayCache(prev, subject, tick, importance, seekEpoch, location.Outside ? null : location, geometry, radius, type); }
                catch (PlaybackProbes.NoLightingSourceException) { continue; }
                prev = stepped; prev.ReflectionLocation = location; steps++;
            }
            HistoryTicks = steps; HistoryMs = started.Elapsed.TotalMilliseconds; HistorySubject = live.Id; HistoryEpoch = h.Epoch; HistoryReplays++;
            if (steps > 0 && from == null) HistoryFullTicks = steps;
            return steps > 0 ? prev : null;
        }

        static ProbeCacheEntry? ReuseUnchanged(ProbeCacheEntry? previous, bool changed, double clock, double importance, int? seekEpoch)
        {
            if (previous == null || previous.Error != null || changed || !Finite(clock) || !Finite(importance) || clock < previous.Clock) return null;
            int frame = ToInt32(Math.Floor(clock));
            if (seekEpoch.HasValue ? previous.SeekEpoch != seekEpoch : frame - previous.Frame > 1) return null;
            if (!previous.PartialPacket && !previous.Specialized && frame != previous.Frame) return null;
            var same = previous.ShallowCopy(); same.Clock = clock; same.Frame = frame; same.SeekEpoch = seekEpoch; same.QueriesMade = 0; same.Reset = false; return same;
        }

        void EnsurePacket(ProbeCacheEntry cached)
        {
            var probe = cached.Probe!; float minimum = -1;
            var table = r.MinimumLuminance; cached.MinimumStatus = "unresolved"; cached.MinimumReason = null;
            if (!table.Valid) cached.MinimumReason = "authored minimum-luminance table unavailable";
            else
            {
                double? authored = null; string? reason = null;
                if (view.ZoneSetIndex >= 0 || view.ZoneSetIndex == -2) authored = AuthoredMinimum(table, view.ZoneSetIndex == -2 ? -1 : view.ZoneSetIndex, cached.ObjectType);
                else
                {
                    authored = AuthoredMinimum(table, -1, cached.ObjectType);
                    for (int i = 0; i < table.ZoneSetMountain.Count; i++) if (AuthoredMinimum(table, i, cached.ObjectType) != authored) { reason = "active zone set required: authored minima differ"; break; }
                }
                if (reason != null) cached.MinimumReason = reason;
                else if (authored!.Value <= 0) cached.MinimumStatus = "authored-disabled";
                else if (!Finite(view.Exposure) || view.Exposure <= 0) cached.MinimumReason = "positive submitted view exposure required";
                else { minimum = ActorLighting.MinimumLighting((float)authored.Value, view.Exposure); cached.MinimumStatus = "applied"; }
            }
            if (cached.Packet == null || !ReferenceEquals(cached.PacketProbe, probe) || cached.PacketMinimumLighting != minimum)
            {
                cached.Packet = ActorLighting.Packet(probe, minimum, out float scale); cached.PacketScale = scale; cached.PacketProbe = probe; cached.PacketMinimumLighting = minimum;
            }
        }
        // lighting-minimum.js authoredMinimumLuminance: the zone set's mountain (or the default) indexed by object type.
        static double AuthoredMinimum(MinimumLuminanceTable table, int zoneSetIndex, int objectType)
        {
            var values = table.DefaultMinimum;
            if (zoneSetIndex >= 0 && zoneSetIndex < table.ZoneSetMountain.Count) { int m = table.ZoneSetMountain[zoneSetIndex]; if (m >= 0 && m < table.Mountains.Count && table.Mountains[m] != null) values = table.Mountains[m]; }
            if (values == null || objectType < 0 || objectType >= values.Length) return -1;
            float v = F(values[objectType]); if (!Finite(v)) throw new InvalidOperationException("Non-finite native min luminance");
            return v > 0 ? v : -1;
        }

        // ---- per-draw products ----
        public bool DrawLighting(int rootIndex, out float[]? packet, out float[]? direction, out float[]? intensity)
        {
            packet = null; direction = null; intensity = null;
            if (rootIndex < 0 || rootIndex >= roots.Count) return false;
            var cached = roots[rootIndex].Cached; if (cached == null || cached.Error != null || cached.Probe == null || cached.Packet == null) return false;
            packet = cached.Packet; direction = cached.Probe.Direction; intensity = cached.Probe.Intensity; LitDraws++; return true;
        }

        // The root's object-function inputs (imports first, then the owner's exports), memoized per tick with their errors.
        double FunctionInput(RootState root, string name)
        {
            root.FnInputs ??= new Dictionary<string, (double, Exception?)>();
            if (!root.FnInputs.TryGetValue(name, out var v))
            {
                try
                {
                    double value; var imports = root.Input.Imports; bool found = false; double importValue = 0;
                    foreach (var kv in imports) if (kv.Key == name) { found = true; importValue = kv.Value; }
                    if (found) value = Math.Max(0, Math.Min(1, importValue));
                    else
                    {
                        if (!root.OwnerResolved) { root.OwnerResolved = true; if (root.Input.FunctionTagId >= 0 && r.ObjectsById.TryGetValue(root.Input.FunctionTagId, out var byId)) root.Owner = byId; else if (r.ObjectsByTag.TryGetValue(root.Input.Subject.Tag, out var byTag)) root.Owner = byTag; }
                        var map = new Dictionary<string, double>(); foreach (var kv in imports) map[kv.Key] = kv.Value;
                        value = ObjectFunctions.Evaluate(r.Tables, root.Owner?.Functions, name, map, gameSeconds, out _);
                    }
                    v = (value, null);
                }
                catch (Exception e) { v = (0, e); }
                root.FnInputs[name] = v;
            }
            if (v.Item2 != null) throw v.Item2;
            return v.Item1;
        }

        public float[] MaterialOverride(int rootIndex, float[] record, MaterialLighting m)
        {
            long key = ((long)m.MaterialId << 32) | (uint)rootIndex;
            if (overrides.TryGetValue(key, out var known)) return known;
            float[] o; if (overridesUsed < overridePool.Count) { o = overridePool[overridesUsed]; if (o.Length != record.Length) o = overridePool[overridesUsed] = new float[record.Length]; } else { o = new float[record.Length]; overridePool.Add(o); }
            overridesUsed++; Array.Copy(record, o, record.Length); overrides[key] = o;
            if (rootIndex < 0 || rootIndex >= roots.Count) return o;
            var root = roots[rootIndex]; var input = root.Input; var subject = input.Subject; var cached = root.Cached;
            r.ObjectsByTag.TryGetValue(subject.Tag, out var definition);
            if (m.ChangeColors)
            {
                int count = definition?.ChangeColorCount ?? -1; float[]?[]? changeColors = input.ChangeColors;
                if (changeColors == null && input.Vehicle && definition != null) { changeColors = definition.AuthoredChangeColors; foreach (var reason in definition.AuthoredUnresolved) Cover("change-color", "Change color " + reason + "; white"); }
                var slots = new float[]?[4];
                for (int i = 0; i < 4; i++) slots[i] = changeColors != null && i < changeColors.Length && changeColors[i] != null ? changeColors[i] : (count != -1 && i >= count ? null : i == 0 ? m.MaterialColor : new float[] { 1, 1, 1 });
                var constants = ObjectLightingCache.ShaderChangeColors(slots);
                for (int i = 0; i < 4; i++) { o[28 + i * 4] = constants[i][0]; o[29 + i * 4] = constants[i][1]; o[30 + i * 4] = constants[i][2]; }
            }
            if (m.Emission)
            {
                o[123] = m.StaticIllumIntensity;
                if (m.EmissionCurve != null && input.HasVitality && definition?.Functions != null && definition.Functions.ContainsKey("shield_intensity"))
                {
                    try
                    {
                        if (!root.ShieldResolved)
                        {
                            root.ShieldResolved = true;
                            try { var imports = new Dictionary<string, double> { ["shield_vitality"] = input.Vitality, ["shield_depleted"] = input.Vitality == 0 ? 1 : 0 }; root.ShieldChannel = ObjectFunctions.Evaluate(r.Tables, definition.Functions, "shield_intensity", imports, gameSeconds, out _); }
                            catch (Exception e) { root.ShieldError = e; }
                        }
                        if (root.ShieldError != null) throw root.ShieldError;
                        o[123] = NativeFunctions.TagCurve(r.Tables, m.EmissionCurve, root.ShieldChannel);
                    }
                    catch (Exception e) { Cover("armor-light-function", e.Message); }
                }
                else if (m.EmissionCurve != null) Cover("armor-light-vitality", "Recorded armor light vitality unavailable; authored static intensity");
                foreach (var anim in m.Animations)
                {
                    double[]? result = null;
                    try { result = ObjectFunctions.AnimatedMaterialParameter(r.Tables, anim.Source, anim.Functions, gameSeconds, name => FunctionInput(root, name)); }
                    catch (Exception e) { result ??= Copy(anim.Source); Cover("material-animation", anim.Name + ": " + e.Message); }
                    if (anim.FlipY) { result[1] = -result[1]; result[3] = 1 - result[3]; }
                    if (anim.Component >= 0) o[anim.Word + anim.Component] = (float)result[0];
                    else for (int k = 0; k < anim.Count; k++) o[anim.Word + k] = (float)result[k];
                    if (anim.Name == "self_illum_color") o[118] = (float)result[3];
                }
            }
            if (!m.PerPixelEnvironment && m.DynamicEnvironment)
            {
                int flags2 = (int)o[163];
                float blend = cached?.ReflectionBlend ?? 1; int c0 = cached?.ReflectionCube ?? -1, c1 = cached?.ReflectionCube1 ?? -1; bool need0 = blend > 0, need1 = blend < 1;
                // 288304: a missing or unusable cube binds the default dynamic cube (-1 here, the scene's key -1); the environment term is never dropped.
                if (cached != null && cached.Error == null) { o[112] = c0; o[113] = need1 ? c1 : c0; o[111] = blend; flags2 |= MaterialFlag2Environment; }
                else { flags2 &= ~MaterialFlag2Environment; if (cached != null && cached.Error == null) Cover("reflection", cached.EnvironmentSelection != null ? "Native cube pair not exported or not held by the host" : "No supported cube at the subject's cluster"); }
                o[163] = flags2;
            }
            return o;
        }

        // Diagnostics / the exactness harness: a subject's cache entry after VisitRoot.
        public ProbeCacheEntry? Entry(string subjectId) => cache.TryGetValue(subjectId, out var e) ? e : null;
        // Host-owned projected shadows (NlShadows.cs): the cache facts the 2a05f4 selection reads for a visited root: cache+0x250 shadowCurrent
        // while the current packet is valid, the current probe's +0x1EC scalar, and the subject's query geometry (centre, radius, type).
        public bool ShadowRootState(int rootIndex, out float[]? shadowCurrent, out float? scalar1ec, out double[]? position, out double radius, out int type)
        {
            shadowCurrent = null; scalar1ec = null; position = null; radius = 0; type = 0;
            if (rootIndex < 0 || rootIndex >= roots.Count) return false;
            var state = roots[rootIndex]; var c = state.Cached;
            if (c != null && c.Error == null && c.State != null) { if (c.State.CurrentValid && c.State.ShadowCurrent != null) shadowCurrent = c.State.ShadowCurrent; if (c.Probe != null && c.Probe.HasScalar && Finite(c.Probe.Scalar1ec)) scalar1ec = c.Probe.Scalar1ec; }
            if (!subjectInputs.TryGetValue(state.Input.Subject.Id, out var inputs) || inputs.GeometryPosition == null) return false;
            position = inputs.GeometryPosition; radius = inputs.GeometryRadius; type = inputs.GeometryType; return true;
        }
        public void EndTick()
        {
            var stale = new List<string>(); foreach (var id in cache.Keys) if (!active.Contains(id)) stale.Add(id);
            foreach (var id in stale) { cache.Remove(id); subjectInputs.Remove(id); }
        }

        public object Snapshot()
        {
            var issues = new List<object>(); foreach (var kv in coverage) { if (issues.Count >= 24) break; issues.Add(new { issue = kv.Key, count = kv.Value }); }
            return new { frames = Frames, roots = roots.Count, subjects = Subjects, players = Players, objects = Objects, litDraws = LitDraws, queries = Queries, interpolating = Interpolating, cacheHits = probes.CacheHits, cacheMisses = probes.CacheMisses, cacheEvictions = probes.CacheEvictions, errors = Errors.ToArray(), issues = issues.ToArray(), lastTickMs = LastTickMs, loadMs = r.LoadMs, filesRead = r.FilesRead, preloadedFiles = r.PreloadedFiles, preloadedMB = r.PreloadedBytes / 1048576, map = r.MapSha256 };
        }
    }
}
