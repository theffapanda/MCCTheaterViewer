// SPDX-License-Identifier: GPL-3.0-or-later
// Halo 3 MCC world devices for replay (packet A). Writes devices.json beside
// scene.json and returns its manifest entry. Every value is read from the
// shipped MCC cache map (not H3EK source tags); nothing here is derived.
//
// Consumers: slice/native-film-accessors.js deviceState()/devicePlacements().
// The film's device creation carries scenarioPlacement (base creation
// 0x562e4) and the object tag index; the scenario block it indexes is chosen
// by the definition's object type (machine -> Machines, control -> Controls,
// terminal -> Terminals). That routing is exported here as data and checked
// against films by desktop/tools/test-A-device-assets.cjs, not assumed.
using System.IO;
using System.Text.Json;
using TagTool.Cache;
using TagTool.Tags.Definitions;

internal static class DeviceAssets
{
    private static long F(object? flags) => flags == null ? 0 : Convert.ToInt64(flags);
    private static long? ObjectFlagsValue(GameObject d)
    {
        object? flags = d.ObjectFlags;
        if (flags == null) return null;
        // TagTool ObjectDefinitionFlags keeps per-engine views; MCC Halo 3 caches
        // populate FlagsMCC (verified: cyberdyne jump_fan = 2, as the H3EK tag).
        var mcc = flags.GetType().GetField("FlagsMCC")?.GetValue(flags);
        return mcc == null ? null : Convert.ToInt64(mcc);
    }
    private static float[] P(TagTool.Common.RealPoint3d p) => new[] { p.X, p.Y, p.Z };
    private static float[] R(TagTool.Common.RealEulerAngles3d r) => new[] { r.Yaw.Radians, r.Pitch.Radians, r.Roll.Radians };

    public static object? Export(string map, string output, string sourceMapHash, List<string> warnings)
    {
        var cache = GameCache.Open(map);
        if (cache.Platform != CachePlatform.MCC || cache.Version != CacheVersion.Halo3Retail)
            throw new InvalidDataException("Halo 3 MCC device assets required.");
        using var stream = cache.OpenCacheRead();
        var tags = cache.TagCache.NonNull().ToArray();
        var scenario = cache.Deserialize<Scenario>(stream, tags.Single(t => t.Group.Tag.ToString() == "scnr"));
        var geometryCache=Reclaimer.Blam.Common.CacheFactory.ReadCacheFile(map);
        var machineTransforms=MachineAssets.Placements(geometryCache);
        string S(TagTool.Common.StringId id) => cache.StringTable.GetString(id);

        // scenario device_groups: name, initial value (the group's starting
        // entry+4 value read by 0x180394078), flags.
        var groups = (scenario.DeviceGroups ?? new()).Select((g, i) => new { index = i, name = g.Name, initialValue = g.InitialValue, flags = F(g.Flags) }).ToArray();

        object Placement(int index, TagTool.Tags.Definitions.Scenario.ScenarioPaletteEntry? palette, short paletteIndex, short powerGroup, short positionGroup, long deviceFlags, long typeFlags,
            TagTool.Common.RealPoint3d position, TagTool.Common.RealEulerAngles3d rotation, float scale, TagTool.Common.StringId variant, short nameIndex, string? objectType) => new
        {
            index, paletteIndex, tagIndex = palette?.Object?.Index ?? -1, tag = palette?.Object?.Name, powerGroup, positionGroup,
            deviceFlags, typeFlags, position = P(position), rotationRadians = R(rotation), scale, variant = S(variant), nameIndex, objectType,
            worldMatrix=objectType=="Machine"?machineTransforms.GetValueOrDefault(index):null
        };
        var machines = (scenario.Machines ?? new()).Select((m, i) => Placement(i, m.PaletteIndex >= 0 && m.PaletteIndex < (scenario.MachinePalette?.Count ?? 0) ? scenario.MachinePalette![m.PaletteIndex] : null, m.PaletteIndex,
            m.PowerGroup, m.PositionGroup, F(m.DeviceFlags), F(m.MachineFlags), m.Position, m.Rotation, m.Scale, m.Variant, m.NameIndex, m.ObjectType?.Halo3Retail.ToString())).ToArray();
        var controls = (scenario.Controls ?? new()).Select((m, i) => Placement(i, m.PaletteIndex >= 0 && m.PaletteIndex < (scenario.ControlPalette?.Count ?? 0) ? scenario.ControlPalette![m.PaletteIndex] : null, m.PaletteIndex,
            m.PowerGroup, m.PositionGroup, F(m.DeviceFlags), F(m.ControlFlags), m.Position, m.Rotation, m.Scale, m.Variant, m.NameIndex, m.ObjectType?.Halo3Retail.ToString())).ToArray();
        var terminals = (scenario.Terminals ?? new()).Select((m, i) => Placement(i, m.PaletteIndex >= 0 && m.PaletteIndex < (scenario.TerminalPalette?.Count ?? 0) ? scenario.TerminalPalette![m.PaletteIndex] : null, m.PaletteIndex,
            m.PowerGroup, m.PositionGroup, m.DeviceFlags, m.MachineFlags, m.Position, m.Rotation, m.Scale, m.Variant, m.NameIndex, m.ObjectType?.Halo3Retail.ToString())).ToArray();

        // Per device definition: device timing fields, machine/control fields,
        // and the model's animation graph with animation names/frame counts.
        // Sparse installed animation data and render node bindings preserve the
        // same default permutations used by the scene geometry exporter.
        var definitions = new Dictionary<string, object>();
        foreach (var tag in tags.Where(t => t.Group.Tag.ToString() is "mach" or "ctrl" or "term"))
        {
            try
            {
                var d = (Device)cache.Deserialize(stream, tag);
                object? machine = null, control = null;
                if (d is DeviceMachine m) machine = new { type = m.Type.ToString(), typeValue = (int)m.Type, flags = F(m.Flags), doorOpenTime = m.DoorOpenTime, occlusionBounds = new[] { m.OcclusionBounds.Lower, m.OcclusionBounds.Upper }, collisionResponse = m.CollisionResponse.ToString(), elevatorNode = m.ElevatorNode, pathfindingPolicy = m.PathfindingPolicy.ToString() };
                if (d is DeviceControl c) control = new { type = c.Type.ToString(), triggersWhen = c.TriggersWhen.ToString(), callValue = c.CallValue, actionString = S(c.ActionString) };
                string? modelName = d.Model?.Name, renderModel = null, graphName = null, parentGraph = null; object[] animations = Array.Empty<object>(); string[] modes = Array.Empty<string>();
                if (d.Model != null)
                {
                    var model = cache.Deserialize<Model>(stream, d.Model);
                    renderModel = model.RenderModel?.Name;
                    if (model.Animation != null)
                    {
                        graphName = model.Animation.Name;
                        var graph = cache.Deserialize<ModelAnimationGraph>(stream, model.Animation);
                        parentGraph = graph.ParentAnimationGraph?.Name;
                        animations = (graph.Animations ?? new()).Select((a, i) => (object)new { index = i, name = S(a.Name), frameCount = a.AnimationData?.FrameCount ?? (a.AnimationDataBlock?.FirstOrDefault()?.FrameCount ?? -1), type = (a.AnimationData?.AnimationType ?? a.AnimationDataBlock?.FirstOrDefault()?.AnimationType)?.ToString(), sharedAnimationIndex = a.SharedAnimationIndex }).ToArray();
                        modes = (graph.Modes ?? new()).Select(x => S(x.Name)).ToArray();
                    }
                }
                // Device effect references (cache tag indices at device +0x124
                // open, +0x134 close, +0x144 opened, +0x154 closed, +0x164
                // depowered, +0x174 repowered, +0x188 delay). halo3.dll
                // dispatch 0x1803948FC accepts only 'effe' and 'snd!'.
                object? Ref(TagTool.Cache.CachedTag? t) => t == null ? null : new { tagIndex = t.Index, group = t.Group.Tag.ToString(), name = t.Name };
                var effects = new { open = Ref(d.OpenUp), close = Ref(d.CloseDown), opened = Ref(d.Opened), closed = Ref(d.Closed), depowered = Ref(d.Depowered), repowered = Ref(d.Repowered), delay = Ref(d.DelayEffect) };
                object? machineBindings=null;string? machineBindingsError=null;
                if(d is DeviceMachine&&d.Model!=null)try{machineBindings=MachineAssets.Export(cache,stream,geometryCache,d.Model);}catch(Exception error){machineBindingsError=error.Message;warnings.Add("Machine binding "+tag.Name+": "+error.Message);}
                definitions[tag.Index.ToString()] = new
                {
                    tagIndex = tag.Index, tag = tag.Name, group = tag.Group.Tag.ToString(), objectType = d.ObjectType?.Halo3Retail.ToString(),
                    // object definition flags word (+0x2); bit 6 = early mover, which
                    // objects_update 0x18034067C updates first (list built at creation 0x1803423E5).
                    objectFlags = ObjectFlagsValue(d), deviceFlags = F(d.DeviceFlags), powerTransitionTime = d.PowerTransitionTime, powerAccelerationTime = d.PowerAccelerationTime,
                    positionTransitionTime = d.PositionTransitionTime, positionAccelerationTime = d.PositionAccelerationTime,
                    depoweredPositionTransitionTime = d.DepoweredPositionTransitionTime, depoweredPositionAccelerationTime = d.DepoweredPositionAccelerationTime,
                    delayTime = d.DelayTime, automaticActivationRadius = d.AutomaticActivationRadius, effects,
                    model = modelName, renderModel, animationGraph = graphName, parentAnimationGraph = parentGraph, modes, animations, machine, control,machineBindings,machineBindingsError
                };
            }
            catch (Exception e) { warnings.Add("Devices: " + tag.Name + ": " + e.Message); }
        }

        var result = new
        {
            schema = "mcc-device-assets/v1", sourceMapHash,
            scenarioPlacementBlocks = new { machine = "machines", control = "controls", terminal = "terminals" },
            deviceGroups = groups, machines, controls, terminals, definitions,
            limitations = "Values are cache-map data. Machine bindings cover default rigid render permutations and locally resolved animation routes. Runtime distinguishes replicated state from approximate group continuation; collision/scripted channels and simultaneous position/power composition remain unresolved."
        };
        File.WriteAllText(Path.Combine(output, "devices.json"), JsonSerializer.Serialize(result));
        return new { schema = "mcc-device-assets/v1", url = "devices.json", deviceGroups = groups.Length, machines = machines.Length, controls = controls.Length, terminals = terminals.Length, definitions = definitions.Count };
    }
}
