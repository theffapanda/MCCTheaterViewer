// SPDX-License-Identifier: GPL-3.0-or-later
using System.Numerics;
using System.IO;
using Reclaimer.Utilities;
using Reclaimer.IO;
using Reclaimer.Blam.Common;
using Reclaimer.Blam.Halo3;
using Reclaimer.Geometry;
using Reclaimer.Geometry.Vectors;

internal static class ScenarioObjects
{
    public static readonly Dictionary<ObjectPlacement,object> Identities = new();
    public static HashSet<ObjectPlacement> Append(ICacheFile cache, Scene scene, List<string> warnings)
    {
        Identities.Clear();
        var scenario = cache.TagIndex.GetGlobalTag("scnr").ReadMetadata<ScenarioTag>();
        var flags = cache.TagIndex.GetGlobalTag("scnr").ReadMetadata<PlacementVisibility>();
        var added = new HashSet<ObjectPlacement>();
        var preparedPlacements = new List<Placement>();
        Add<SceneryTag>(scenario.SceneryPalette, scenario.Scenery, flags.Scenery, "scenery");
        Add<CrateTag>(scenario.CratePalette, scenario.Crates, flags.Crates, "crates");
        Add<DeviceMachineTag>(scenario.MachinePalette, scenario.Machines, flags.Machines, "machines");
        Add<DeviceControlTag>(scenario.ControlPalette, scenario.Controls, flags.Controls, "controls");
        ResolveParents(cache, scenario, flags, preparedPlacements, added, warnings);
        Console.WriteLine($"Preparing {added.Count} scenario objects");
        return added;

        void Add<T>(IEnumerable<ObjectPaletteBlock> palette, IEnumerable<PlacementBlockBase> placements, IEnumerable<PlacementFlag> visibility, string kind) where T : ObjectTag
        {
            if (palette == null || placements == null) return;
            var entries = palette.ToArray();
            var group = new SceneGroup { Name = "Scenario " + kind };
            var flagValues = visibility.ToArray();
            var placementValues = placements.ToArray();
            if (flagValues.Length != placementValues.Length) throw new InvalidDataException("Placement flags do not match scenario objects");
            // MCC bits 0 and 3 exclude scripted and never-created palette staging objects.
            foreach (var batch in placementValues.Where((p,i) => (flagValues[i].Flags & 9) == 0).GroupBy(p => p.PaletteIndex))
            {
                if (batch.Key < 0) continue;
                try
                {
                    if (batch.Key >= entries.Length) throw new InvalidDataException("Invalid palette index");
                    var reference = entries[batch.Key].TagReference;
                    if (!reference.IsValid) throw new InvalidDataException("Missing object tag");
                    // Multiplayer helpers have editor meshes but must not appear in gameplay.
                    if (reference.Tag.ReadMetadata<Visibility>().Properties.Any(p => (p.Flags & 1) != 0)) continue;
                    var render = reference.Tag.ReadMetadata<T>().ReadRenderModel();
                    if (render == null) continue; // Invisible helpers have no render model.
                    var model = ((IContentProvider<Model>)render).GetContent();
                    foreach (var placement in batch)
                    {
                        var item = new ObjectPlacement(model);
                        item.SetTransform(placement.Scale, placement.Position.ToVector3(), (Quaternion)placement.Rotation);
                        group.ChildObjects.Add(item);
                        added.Add(item);
                        var index = Array.IndexOf(placementValues, placement);
                        Identities[item]=new {kind,index,tagIndex=reference.TagId};
                        preparedPlacements.Add(new Placement(item, model, render, placement, flagValues[index], group, kind, index));
                    }
                }
                catch (Exception e) { warnings.Add($"Scenario {kind} palette {batch.Key}: {e.Message}"); }
            }
            if (group.HasItems) scene.ChildGroups.Add(group);
        }
    }

    private sealed record Placement(ObjectPlacement Item, Model Model, RenderModelTag Render,
        PlacementBlockBase Source, PlacementFlag Flags, SceneGroup Group, string Kind, int Index);

    private static void ResolveParents(ICacheFile cache, ScenarioTag scenario, PlacementVisibility metadata,
        List<Placement> placements, HashSet<ObjectPlacement> added, List<string> warnings)
    {
        if (!placements.Any(p => p.Flags.ParentNameIndex >= 0)) return;
        var named = placements.Where(p => p.Source.NameIndex >= 0).GroupBy(p => p.Source.NameIndex)
            .ToDictionary(g => g.Key, g => g.ToArray());
        var skyModels = new Dictionary<int, (Model Model, RenderModelTag Render)>();
        var resolved = new HashSet<Placement>();
        var resolving = new HashSet<Placement>();
        var failed = new HashSet<Placement>();
        foreach (var placement in placements)
        {
            try { Resolve(placement); }
            catch (Exception e)
            {
                failed.Add(placement);
                warnings.Add($"Scenario {placement.Kind} {placement.Index} parent attachment: {e.Message}");
            }
        }
        // An unresolved attachment's stored editor position is not a valid world
        // position. Do not publish it on top of the playable map.
        foreach (var placement in failed)
        {
            placement.Group.ChildObjects.Remove(placement.Item);
            added.Remove(placement.Item);
            Identities.Remove(placement.Item);
        }

        void Resolve(Placement child)
        {
            if (resolved.Contains(child)) return;
            if (failed.Contains(child)) throw new InvalidDataException("Parent placement could not be resolved");
            if (!resolving.Add(child)) throw new InvalidDataException("Cyclic parent attachment");
            try
            {
                if (child.Flags.ParentNameIndex >= 0)
                {
                    var parentName = child.Flags.ParentNameIndex;
                    Model parentModel;
                    RenderModelTag parentRender;
                    Matrix4x4 parentWorld;
                    var skies = metadata.Skies.Select((sky, index) => (sky, index))
                        .Where(s => s.sky.NameIndex == parentName && (s.sky.ActiveBsps & 1) != 0).ToArray();
                    named.TryGetValue(parentName, out var parents);
                    if ((parents?.Length ?? 0) + skies.Length != 1)
                        throw new InvalidDataException("Parent name is missing or ambiguous");
                    if (parents is { Length: 1 })
                    {
                        var parent = parents[0];
                        Resolve(parent);
                        (parentModel, parentRender, parentWorld) = (parent.Model, parent.Render, parent.Item.Transform);
                    }
                    else
                    {
                        var skyIndex = skies[0].index;
                        if (!skyModels.TryGetValue(skyIndex, out var skyModel))
                        {
                            if (metadata.Skies.Count != scenario.Skies.Count)
                                throw new InvalidDataException("Sky reference layout mismatch");
                            var reference = scenario.Skies[skyIndex].SkyReference;
                            if (!reference.IsValid) throw new InvalidDataException("Missing parent sky tag");
                            var render = reference.Tag.ReadMetadata<SceneryTag>().ReadRenderModel();
                            if (render == null) throw new InvalidDataException("Missing parent sky model");
                            skyModel = (((IContentProvider<Model>)render).GetContent(), render);
                            skyModels.Add(skyIndex, skyModel);
                        }
                        (parentModel, parentRender, parentWorld) = (skyModel.Model, skyModel.Render, Matrix4x4.Identity);
                    }
                    var parentMarker = Marker(parentModel, parentRender, child.Flags.ParentMarker);
                    var connection = Marker(child.Model, child.Render, child.Flags.ConnectionMarker, connection: true);
                    if (!Matrix4x4.Invert(connection, out var inverseConnection))
                        throw new InvalidDataException("Singular connection marker");
                    // Scenario parent references snap the connection marker onto
                    // the parent marker; the stored editor XYZ/rotation is not an
                    // extra offset. Standoff's three dishes share that editor XYZ
                    // but attach to three different, distant sky markers.
                    var scale = child.Source.Scale == 0 ? 1 : child.Source.Scale;
                    child.Item.Transform = inverseConnection * Matrix4x4.CreateScale(scale) * parentMarker * parentWorld;
                    if (!Matrix4x4.Invert(child.Item.Transform, out _))
                        throw new InvalidDataException("Invalid parent attachment transform");
                }
                resolved.Add(child);
            }
            catch { failed.Add(child); throw; }
            finally { resolving.Remove(child); }
        }
    }

    internal static Matrix4x4 Marker(Model model, RenderModelTag render, StringId markerName, bool connection = false)
    {
        var empty = string.IsNullOrEmpty(markerName.Value) || markerName.ToString() == "invalid";
        // The native attach path bypasses marker lookup only for an empty child
        // connection; an empty parent name still uses the parent root node.
        if (empty && connection) return Matrix4x4.Identity;
        var markers = render.MarkerGroups.Where(g => !empty && g.Name.Value == markerName.Value).SelectMany(g => g.Markers).ToArray();
        // Native lookup falls back to the first node world matrix when a named
        // connection marker is absent (H3EK 140A3ABE0 -> 140A3AE16). Docks' two
        // carriers request such markers on a model with no marker groups; its
        // root has a nonzero Z translation, so identity would be incorrect.
        if (markers.Length == 0 && model.Bones.Count > 0)
            return model.GetBoneWorldTransform(0);
        if (markers.Length != 1) throw new InvalidDataException("Attachment marker is missing or ambiguous: " + markerName);
        var marker = markers[0];
        var rotation = new Quaternion(marker.Rotation.X, marker.Rotation.Y, marker.Rotation.Z, marker.Rotation.W);
        var transform = Matrix4x4.CreateScale(marker.Scale == 0 ? 1 : marker.Scale) *
            Matrix4x4.CreateFromQuaternion(rotation) * Matrix4x4.CreateTranslation(marker.Position.ToVector3());
        if (marker.NodeIndex != byte.MaxValue)
        {
            if (marker.NodeIndex >= model.Bones.Count) throw new InvalidDataException("Invalid attachment marker bone");
            transform *= model.GetBoneWorldTransform(marker.NodeIndex);
        }
        return transform;
    }
}

internal class Visibility
{
    [Offset(224)] public BlockCollection<VisibilityProperty> Properties { get; set; } = null!;
}
[FixedSize(196)]
internal class VisibilityProperty
{
    [Offset(4)] public ushort Flags { get; set; }
}
internal class PlacementVisibility
{
    [Offset(48, MaxVersion = (int)CacheType.MccHalo3U12)]
    [Offset(52, MinVersion = (int)CacheType.MccHalo3U12)]
    public BlockCollection<PlacementSkyReference> Skies { get; set; } = null!;
    [Offset(180)] public BlockCollection<SceneryFlag> Scenery { get; set; } = null!;
    [Offset(312)] public BlockCollection<MachineFlag> Machines { get; set; } = null!;
    [Offset(360)] public BlockCollection<ControlFlag> Controls { get; set; } = null!;
    [Offset(1468)] public BlockCollection<CrateFlag> Crates { get; set; } = null!;
}
internal class PlacementFlag
{
    [Offset(4)] public uint Flags { get; set; }
    [Offset(70)] public short ParentNameIndex { get; set; }
    [Offset(72)] public StringId ParentMarker { get; set; }
    [Offset(76)] public StringId ConnectionMarker { get; set; }
}
[FixedSize(20)] internal class PlacementSkyReference
{
    [Offset(16)] public short NameIndex { get; set; }
    [Offset(18)] public ushort ActiveBsps { get; set; }
}
[FixedSize(180)] internal class SceneryFlag : PlacementFlag { }
[FixedSize(136)] internal class MachineFlag : PlacementFlag { }
[FixedSize(120)] internal class ControlFlag : PlacementFlag { }
[FixedSize(176)] internal class CrateFlag : PlacementFlag { }
