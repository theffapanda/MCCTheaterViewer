// SPDX-License-Identifier: GPL-3.0-or-later
// Halo 3 MCC weapon magazine + first-person reload graph data (packet A).
// Writes weapon-state.json beside scene.json and returns its manifest entry.
// Every value is read from the shipped MCC cache map; the lookup that consumes
// it is ported in desktop/web/slice/native-weapon-magazine-state.js.
//
// Native readers (retail halo3.dll):
//  * weapon def +0x424 magazines (stride 0x80): +0 flags (bit 0 read by
//    0x18036606C), +4 rounds recharged, +0xA rounds loaded max, +0x14 rounds
//    reloaded, +0x18 chamber time (0x18036A394 state 6), +0x40 reloading
//    effect (0x180365EE4), +0x60 chambering effect (0x180366270).
//  * weapon def +0x3E6 weapon type (== 1 selects the reload_enter/continue
//    stages in 0x180365EE4); +0x3FC first person block (stride 0x20), entry
//    +0x1C = animation graph datum (0x1803A6180, index 0 Spartan, 1 Elite).
//  * graph +0x50 animations (stride 0x88; frame count anim+0x10, frame events
//    anim+0x2C, 4-byte {type, frame}), +0x5C modes, +0x80 inheritance list,
//    +0x8C weapon list; weapon type +0x4 actions / +0x10 overlays (8-byte
//    {label, graph index, animation}).
using System.IO;
using System.Text.Json;
using TagTool.Cache;
using TagTool.Tags.Definitions;

internal static class WeaponStateAssets
{
    public static object? Export(string map, string output, string sourceMapHash, List<string> warnings)
    {
        var cache = GameCache.Open(map);
        if (cache.Platform != CachePlatform.MCC || cache.Version != CacheVersion.Halo3Retail)
            throw new InvalidDataException("Halo 3 MCC weapon state assets required.");
        using var stream = cache.OpenCacheRead();
        string S(TagTool.Common.StringId id) => cache.StringTable.GetString(id);
        object? Ref(CachedTag? t) => t == null ? null : new { tagIndex = t.Index, group = t.Group.Tag.ToString(), name = t.Name };
        var graphs = new Dictionary<string, object>();
        var pending = new Queue<CachedTag>();

        // `id` fields are the raw string ids the native route lookups compare (0x18022EE18 /
        // 0x180231C78 / 0x18026F250), next to their resolved labels.
        object Entry(ModelAnimationGraph.Mode.WeaponClassBlock.WeaponTypeBlock.Entry e) => new { id = e.Label.Value, label = S(e.Label), graphIndex = e.GraphIndex, animation = e.Animation };
        // Graph sound/effect reference tables (0x1802328B8 event dispatch): Flags gate playback.
        object TagReference(ModelAnimationGraph.AnimationTagReference r) => new { Reference = new { Index = r.Reference?.Index ?? -1, Name = r.Reference?.Name, Group = r.Reference?.Group.Tag.ToString() }, flags = Convert.ToInt32(r.Flags) };
        void Graph(CachedTag tag)
        {
            if (graphs.ContainsKey(tag.Index.ToString())) return;
            var g = cache.Deserialize<ModelAnimationGraph>(stream, tag);
            var modes = (g.Modes ?? new()).Select(m => new
            {
                id = m.Name.Value, label = S(m.Name),
                classes = (m.WeaponClass ?? new()).Select(c => new
                {
                    id = c.Label.Value, label = S(c.Label),
                    types = (c.WeaponType ?? new()).Select(t => new
                    {
                        id = t.Label.Value, label = S(t.Label),
                        actions = (t.Set?.Actions ?? new()).Select(Entry).ToArray(),
                        overlays = (t.Set?.Overlays ?? new()).Select(Entry).ToArray(),
                        // State transitions (searched by 0x180230A10 when request bits 8/9 are clear)
                        // and death/damage directions (pings, deaths), with raw string ids.
                        transitions = (t.Set?.Transitions ?? new()).Select(x => new
                        {
                            id = x.FullName.Value, label = S(x.FullName), state = x.StateName.Value, stateLabel = S(x.StateName), indexA = x.IndexA, indexB = x.IndexB,
                            destinations = (x.Destinations ?? new()).Select(d => new
                            {
                                id = d.FullName.Value, label = S(d.FullName), mode = d.ModeName.Value, modeLabel = S(d.ModeName), state = d.StateName.Value, stateLabel = S(d.StateName),
                                frameEventLink = Convert.ToInt32(d.FrameEventLink), indexA = d.IndexA, indexB = d.IndexB, graphIndex = d.GraphIndex, animation = d.Animation
                            }).ToArray()
                        }).ToArray(),
                        deathAndDamage = (t.Set?.DeathAndDamage ?? new()).Select(x => new
                        {
                            id = x.Label.Value, label = S(x.Label),
                            directions = (x.Directions ?? new()).Select(dir => (dir.Regions ?? new()).Select(r => new { graphIndex = r.GraphIndex, animation = r.Animation }).ToArray()).ToArray()
                        }).ToArray()
                    }).ToArray()
                }).ToArray()
            }).ToArray();
            var animations = (g.Animations ?? new()).Select((a, i) =>
            {
                var d = a.AnimationData ?? a.AnimationDataBlock?.FirstOrDefault();
                return (object)new
                {
                    index = i, id = a.Name.Value, name = S(a.Name), frameCount = d?.FrameCount ?? -1,
                    // Variant family (0x1802324F4): cumulative weight, parent and next sibling.
                    weight = a.Weight, parentAnimation = d?.ParentAnimation ?? -1, nextAnimation = d?.NextAnimation ?? -1,
                    // Loop frame: a looping channel that passes its last frame restarts here (26B294).
                    loopFrameIndex = (int)a.LoopFrameIndex,
                    // Animation +0x0A playback flags, tested by the task start 0x18038F6E7 (bit 0)
                    // and the overlay transition gate (bit 1).
                    playbackFlags = Convert.ToInt32(a.PlaybackFlags),
                    frameEvents = (d?.FrameEvents ?? new()).Select(f => new { type = (int)f.Type, typeName = f.Type.ToString(), frame = f.Frame }).ToArray(),
                    // Field names match slice/native-frame-events.js (TagTool block names).
                    SoundEvents = (d?.SoundEvents ?? new()).Select(s => new { Sound = s.Sound, Frame = s.Frame, MarkerName = s.MarkerName.Value, marker = S(s.MarkerName) }).ToArray(),
                    EffectEvents = (d?.EffectEvents ?? new()).Select(s => new { Effect = s.Effect, Frame = s.Frame, MarkerName = s.MarkerName.Value, marker = S(s.MarkerName), damageReporting = Convert.ToInt32(s.DamageEffectReportingType) }).ToArray(),
                    DialogueEvents = (d?.DialogueEvents ?? new()).Select(s => new { EventType = Convert.ToInt32(s.EventType), Frame = s.Frame }).ToArray()
                };
            }).ToArray();
            var inheritance = (g.InheritanceList ?? new()).Select(x => Ref(x.InheritedGraph)).ToArray();
            var body = new Dictionary<string, object?>
            {
                ["tagIndex"] = tag.Index, ["tag"] = tag.Name, ["parentAnimationGraph"] = Ref(g.ParentAnimationGraph), ["inheritance"] = inheritance,
                // 0x18022D6F0 compares this skeleton count with the render model's node count at bind.
                ["skeletonNodeCount"] = g.SkeletonNodes?.Count ?? 0,
                ["weaponList"] = (g.WeaponList ?? new()).Select(w => new { weaponName = S(w.WeaponName), weaponClass = S(w.WeaponClass), weaponNameId = w.WeaponName.Value, weaponClassId = w.WeaponClass.Value }).ToArray(),
                ["modes"] = modes, ["animations"] = animations,
                ["soundReferences"] = (g.SoundReferences ?? new()).Select(TagReference).ToArray(),
                ["effectReferences"] = (g.EffectReferences ?? new()).Select(TagReference).ToArray()
            };
            body["sha256"] = NativeFilmDefinitionAssets.Sha256(body);
            graphs[tag.Index.ToString()] = body;
            foreach (var x in g.InheritanceList ?? new()) if (x.InheritedGraph != null) pending.Enqueue(x.InheritedGraph);
        }

        // Weapon heat (consumed by desktop/web/slice/native-weapon-heat-state.js). Native readers,
        // retail halo3.dll weapon update 0x18035FC47-0x18035FEE9 and fire 0x180366858:
        //  def +0x1C4 HeatRecoveryThreshold, +0x1C8 OverheatedThreshold, +0x1D4 HeatLossPerSecond,
        //  +0x1DC OverheatedHeatLossPerSecond, +0x390 AgeHeatRecoveryPenalty, +0x1E0 Overheated effect
        //  (datum +0x1EC), +0x1F0 OverheatedDamageEffect (datum +0x1FC); barrel (+0x43C, stride 0x134)
        //  +0xE4 HeatGeneratedPerRound (0x180367283). The remaining fields are exported raw for the
        //  untraced detonation / illumination / barrel-rate paths (TagTool Halo3Retail MCC offsets).
        object Heat(Weapon w) => new
        {
            recoveryThreshold = w.HeatRecoveryThreshold, overheatedThreshold = w.OverheatedThreshold,
            detonationThreshold = w.HeatDetonationThreshold, detonationFraction = w.HeatDetonationFraction,
            lossPerSecond = w.HeatLossPerSecond, illumination = w.HeatIllumination,
            overheatedLossPerSecond = w.OverheatedHeatLossPerSecond, ageHeatRecoveryPenalty = w.AgeHeatRecoveryPenalty,
            overheatedEffect = Ref(w.Overheated), overheatedDamageEffect = Ref(w.OverheatedDamageEffect),
            detonationEffect = Ref(w.Detonation),
            barrels = (w.Barrels ?? new()).Select((b, i) => new
            {
                index = i, heatGeneratedPerRound = b.HeatGeneratedPerRound,
                illuminationRecoveryTime = b.IlluminationRecoveryTime, illuminationRecoveryRate = b.IlluminationRecoveryRate,
                predictionType = b.PredictionType.ToString(), predictionTypeValue = Convert.ToInt32(b.PredictionType),
                roundsPerSecond = new[] { b.Firing.RoundsPerSecond.Lower, b.Firing.RoundsPerSecond.Upper },
                accelerationTime = b.Firing.AccelerationTime, decelerationTime = b.Firing.DecelerationTime,
                rateOfFireAccelerationTime = b.RateOfFireAccelerationTime, rateOfFireDecelerationTime = b.RateOfFireDecelerationTime
            }).ToArray()
        };
        // Melee damage parameters (TagTool MeleeDamageParametersStruct): every damage effect the
        // weapon's melee can apply, by field name. desktop/web/weapon-actions.js ties a recorded
        // damage_aftermath to the equipped weapon's melee through these references.
        Dictionary<string, object?> Melee(Weapon w) => w.MeleeDamageParameters == null ? new() :
            typeof(MeleeDamageParametersStruct).GetFields().Where(f => f.FieldType == typeof(CachedTag))
                .Select(f => (f.Name, Tag: f.GetValue(w.MeleeDamageParameters) as CachedTag)).Where(x => x.Tag != null)
                .ToDictionary(x => x.Name, x => Ref(x.Tag));
        // Damage each barrel's projectile applies (TagTool Projectile): a recorded damage_aftermath with
        // one of these definitions identifies a unit hit by the recorder's own shot (no weapon_fire record).
        object? ProjectileDamage(CachedTag? t)
        {
            if (t == null) return null;
            var p = cache.Deserialize<Projectile>(stream, t);
            return new { projectile = Ref(t), impactDamage = Ref(p.ImpactDamage), detonationDamage = Ref(p.DetonationDamage) };
        }
        // Firing definitions (triggers, barrels) read at the raw offsets halo3.dll uses; see WeaponFireAssets.cs.
        Dictionary<int, object> fireDefinitions;
        try { fireDefinitions = WeaponFireAssets.Read(map, warnings); } catch (Exception e) { warnings.Add("WeaponFire unavailable: " + e.Message); fireDefinitions = new(); }
        // Unit definition flags for the projectile origin ("fires from camera"); see WeaponFireAssets.cs.
        Dictionary<int, object> unitFire;
        try { unitFire = WeaponFireAssets.ReadUnits(map, warnings); } catch (Exception e) { warnings.Add("UnitFire unavailable: " + e.Message); unitFire = new(); }
        var weapons = new Dictionary<string, object>();
        foreach (var tag in cache.TagCache.NonNull().Where(t => t.Group.Tag.ToString() == "weap"))
        {
            try
            {
                var w = cache.Deserialize<Weapon>(stream, tag);
                var firstPerson = (w.FirstPerson ?? new()).Select(f => new { model = Ref(f.FirstPersonModel), animations = Ref(f.FirstPersonAnimations) }).ToArray();
                foreach (var f in w.FirstPerson ?? new()) if (f.FirstPersonAnimations != null) pending.Enqueue(f.FirstPersonAnimations);
                weapons[tag.Index.ToString()] = new
                {
                    tagIndex = tag.Index, tag = tag.Name, weaponType = w.WeaponType.ToString(), weaponTypeValue = Convert.ToInt32(w.WeaponType),
                    magazines = (w.Magazines ?? new()).Select((m, i) => new
                    {
                        index = i, flags = Convert.ToInt64(m.Flags), roundsRecharged = m.RoundsRecharged, roundsTotalInitial = m.RoundsTotalInitial,
                        roundsTotalMaximum = m.RoundsTotalMaximum, roundsLoadedMaximum = m.RoundsLoadedMaximum, roundsInventoryMaximum = m.RoundsInventoryMaximum,
                        reloadTime = m.ReloadTime, roundsReloaded = m.RoundsReloaded, chamberTime = m.ChamberTime,
                        reloadingEffect = Ref(m.ReloadingEffect), chamberingEffect = Ref(m.ChamberingEffect)
                    }).ToArray(),
                    firstPerson,
                    heat = Heat(w),
                    melee = Melee(w),
                    fire = fireDefinitions.GetValueOrDefault(tag.Index),
                    projectileDamage = (w.Barrels ?? new()).Select(b => ProjectileDamage(b.Projectile)).ToArray(),
                    zoom = NativeFilmDefinitionAssets.WeaponZoom(w, Ref),
                    objectGraph = NativeFilmDefinitionAssets.ObjectGraph(cache, stream, w.Model, Ref, pending.Enqueue),
                    // def +0x3DC / +0x3E0: the unit graph weapon class and type (WeaponFireAssets
                    // reads the same raw dwords as fire.graphWeaponClass / graphWeaponName).
                    graphClass = new { id = w.WeaponClass.Value, label = S(w.WeaponClass) },
                    graphType = new { id = w.WeaponName.Value, label = S(w.WeaponName) }
                };
            }
            catch (Exception e) { warnings.Add("WeaponState: " + tag.Name + ": " + e.Message); }
        }
        // Unit animation graphs join the same graph table (and its inheritance closure).
        Dictionary<string, object> filmUnits;
        try { filmUnits = NativeFilmDefinitionAssets.Units(cache, stream, Ref, pending.Enqueue, warnings); } catch (Exception e) { warnings.Add("NativeFilm units unavailable: " + e.Message); filmUnits = new(); }
        object? filmGlobals;
        try { filmGlobals = NativeFilmDefinitionAssets.Globals(cache, stream, Ref, warnings); } catch (Exception e) { warnings.Add("NativeFilm globals unavailable: " + e.Message); filmGlobals = null; }
        while (pending.Count > 0)
        {
            var t = pending.Dequeue();
            try { Graph(t); } catch (Exception e) { warnings.Add("WeaponState graph " + t.Name + ": " + e.Message); graphs[t.Index.ToString()] = new { tagIndex = t.Index, tag = t.Name, error = e.Message }; }
        }
        // Object definition flags (object def +0x2, ObjectDefinitionFlags) for every
        // object tag. objects_update 0x18034067C: creation 0x1803423E2..0x180342411
        // appends objects whose definition has bit 6 set to the early-mover list
        // (consumed by desktop/web/slice/native-object-update-order.js). TagTool fills
        // only the MCC view (FlagsMCC); the Halo 3 view reads 0 for every tag.
        var objectFlags = new Dictionary<string, long>();
        static object? Member(object? o, string name) => o?.GetType().GetField(name)?.GetValue(o) ?? o?.GetType().GetProperty(name)?.GetValue(o);
        bool IsObject(CachedTag t) => new[] { t.Group.Tag, t.Group.ParentTag, t.Group.GrandParentTag }.Any(g => g.ToString() == "obje");
        foreach (var tag in cache.TagCache.NonNull().Where(IsObject))
        {
            try
            {
                var flags = Member(cache.Deserialize(stream, tag), "ObjectFlags");
                var value = Member(flags, "FlagsMCC") ?? (flags is Enum ? flags : null);
                if (value != null) objectFlags[tag.Index.ToString()] = Convert.ToInt64(value);
                else warnings.Add("WeaponState object flags unavailable: " + tag.Name);
            }
            catch (Exception e) { warnings.Add("WeaponState object flags " + tag.Name + ": " + e.Message); }
        }
        // Engine string ids the native lookup substitutes (0x18022EE18 / 0x180231C78 / 0x1802C1B58 / 0x1802C2000;
        // 0xD4/0xD5 = default barrel 0/1 marker, 0x180364790).
        var strings = new Dictionary<string, string>();
        foreach (uint v in new uint[] { 0x89, 0x8C, 0xD2, 0xD4, 0xD5, 0xEC, 0x1F4, 0x0C, 0x6A, 0x6B, 0x256, 0x257, 0x258, 0x259 })
            strings["0x" + v.ToString("X")] = S(new TagTool.Common.StringId(v));
        var result = new
        {
            schema = "mcc-weapon-state-assets/v1", sourceMapHash, strings, weapons, graphs, objectFlags,
            units = unitFire.ToDictionary(x => x.Key.ToString(), x => x.Value),
            nativeFilm = new { schema = "mcc-native-film-definitions/v1", units = filmUnits, globals = filmGlobals },
            limitations = "Cache-map data only. Tick rate, gates (barrel/weapon state, inventory), and dual-wield/player representation come from the runtime and film."
        };
        File.WriteAllText(Path.Combine(output, "weapon-state.json"), JsonSerializer.Serialize(result));
        return new { schema = "mcc-weapon-state-assets/v1", url = "weapon-state.json", weapons = weapons.Count, graphs = graphs.Count, objectFlags = objectFlags.Count };
    }
}
