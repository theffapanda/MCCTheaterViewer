// SPDX-License-Identifier: GPL-3.0-or-later
// Halo 3 MCC acoustics for replay audio (packet F, F-14 fields 1-6).
// Writes acoustics.json beside scene.json; returns its manifest entry.
// Every value is read from the cache map; nothing here is derived.
using System.IO;
using System.Text.Json;
using TagTool.Cache;
using TagTool.Geometry.BspCollisionGeometry;
using TagTool.Tags.Definitions;

internal static class AcousticsAssets
{
    private static string? Name(TagTool.Cache.CachedTag? tag) => tag?.Name;
    private static float[] B(TagTool.Common.Bounds<float> b) => new[] { b.Lower, b.Upper };
    private static float[] A(TagTool.Common.Bounds<TagTool.Common.Angle> b) => new[] { b.Lower.Radians, b.Upper.Radians };

    public static object? Export(string map, string output, string sourceMapHash, List<string> warnings)
    {
        var cache = GameCache.Open(map);
        if (cache.Platform != CachePlatform.MCC || cache.Version != CacheVersion.Halo3Retail)
            throw new InvalidDataException("Halo 3 MCC acoustics required.");
        using var stream = cache.OpenCacheRead();
        var tags = cache.TagCache.NonNull().ToArray();
        var scenario = cache.Deserialize<Scenario>(stream, tags.Single(t => t.Group.Tag.ToString() == "scnr"));

        // Field 2: scenario acoustics palette (indexed by sbsp cluster
        // BackgroundSoundEnvironmentIndex, as the packaged audio regions are).
        var palette = (scenario.AcousticsPalette ?? new()).Select(p => new
        {
            name = cache.StringTable.GetString(p.Name),
            reverb = new { environment = Name(p.SoundEnvironment), type = p.Type.ToString(), cutoffDistance = p.ReverbCutoffDistance, interpolationSpeed = p.ReverbInterpolationSpeed },
            ambience = new { backgroundSound = Name(p.AmbienceBackgroundSound), insideClusterSound = Name(p.AmbienceInsideClusterSound), cutoffDistance = p.AmbienceCutoffDistance, scaleFlags = (int)p.AmbienceScaleFlags, interiorScale = p.AmbienceInteriorScale, portalScale = p.AmbiencePortalScale, exteriorScale = p.AmbienceExteriorScale, interpolationSpeed = p.AmbienceInterpolationSpeed }
        }).ToArray();

        // Field 3: every referenced sound_environment.
        var environments = new Dictionary<string, object>();
        foreach (var p in scenario.AcousticsPalette ?? new())
        {
            if (p.SoundEnvironment == null || environments.ContainsKey(p.SoundEnvironment.Name)) continue;
            var e = cache.Deserialize<SoundEnvironment>(stream, p.SoundEnvironment);
            environments[p.SoundEnvironment.Name] = new { priority = e.Priority, roomDb = e.RoomIntensity, roomHfDb = e.RoomIntensityHighFrequency, roomRolloff = e.RoomRolloff, decayTime = e.DecayTime, decayHfRatio = e.DecayHighFrequencyRatio, reflectionsDb = e.ReflectionsIntensity, reflectionsDelay = e.ReflectionsDelay, reverbDb = e.ReverbIntensity, reverbDelay = e.ReverbDelay, diffusion = e.Diffusion, density = e.Density, hfReference = e.HighFrequencyReference };
        }

        // Fields 1 and 4: per-BSP clusters (bounds, acoustics index, portals)
        // and the collision BSP point -> leaf -> cluster lookup.
        var bsps = new List<object>();
        for (var i = 0; i < scenario.StructureBsps.Count; i++)
        {
            var reference = scenario.StructureBsps[i].StructureBsp;
            if (reference == null) continue;
            var bsp = cache.Deserialize<ScenarioStructureBsp>(stream, reference);
            var clusters = bsp.Clusters.Select(c => new { bounds = new[] { B(c.BoundsX), B(c.BoundsY), B(c.BoundsZ) }, acoustics = (int)c.BackgroundSoundEnvironmentIndex, acousticsSoundCluster = (int)c.AcousticsSoundClusterIndex, portals = c.Portals.Select(p => (int)p.PortalIndex).ToArray() }).ToArray();
            object? lookup = null;
            try
            {
                var resource = cache.ResourceCache.GetStructureBspTagResources(bsp.CollisionBspResource);
                var collision = resource?.CollisionBsps?.FirstOrDefault();
                if (collision == null) warnings.Add("Acoustics: BSP " + i + " has no collision BSP resource");
                else if (collision.Leaves.Count != bsp.Leaves.Count) warnings.Add("Acoustics: BSP " + i + " collision leaves (" + collision.Leaves.Count + ") do not parallel structure leaves (" + bsp.Leaves.Count + ")");
                else
                {
                    // Children decoded with TagTool's cache encoding: [type, index]
                    // where type is the Bsp3dNode.ChildType name.
                    object Child(int raw) => new object[] { Bsp3dNode.GetChildType(raw).ToString(), Bsp3dNode.GetChildIndex(raw) };
                    lookup = new
                    {
                        planes = collision.Planes.Select(p => new[] { p.Value.I, p.Value.J, p.Value.K, p.Value.D }).ToArray(),
                        nodes = collision.Bsp3dNodes.Select(n => new object[] { n.Plane, Child(n.FrontChild), Child(n.BackChild) }).ToArray(),
                        leafClusters = bsp.Leaves.Select(l => (int)l.ClusterNew).ToArray()
                    };
                }
            }
            catch (Exception e) { warnings.Add("Acoustics: BSP " + i + " collision lookup unavailable: " + e.Message); }
            var portals = bsp.ClusterPortals.Select(p => new { back = (int)p.BackCluster, front = (int)p.FrontCluster, flags = (int)p.Flags }).ToArray();
            bsps.Add(new { index = i, bsp = reference.Name, clusters, clusterPortals = portals, clusterLookup = lookup });
        }

        // Field 5: per-sound playback (raw cache values + field-disable flags;
        // bit n set => class value, tag_test 140514A30).
        var gestaltTag = tags.FirstOrDefault(t => t.Group.Tag.ToString() == "ugh!");
        var gestalt = gestaltTag == null ? null : cache.Deserialize<SoundCacheFileGestalt>(stream, gestaltTag);
        var sounds = new Dictionary<string, object>();
        if (gestalt == null) warnings.Add("Acoustics: sound gestalt unavailable");
        else foreach (var tag in tags.Where(t => t.Group.Tag.ToString() == "snd!"))
        {
            try
            {
                var sound = cache.Deserialize<Sound>(stream, tag);
                var index = sound.SoundReference?.PlaybackParameterIndex ?? -1;
                if (index < 0 || index >= gestalt.PlaybackParameters.Count) continue;
                var p = gestalt.PlaybackParameters[index];
                sounds[tag.Name] = new { fieldDisableFlags = (int)p.FieldDisableFlags, dontPlayDistance = p.DistanceParameters.DontPlayDistance, attackDistance = p.DistanceParameters.AttackDistance, minimumDistance = p.DistanceParameters.MinimumDistance, maximumDistance = p.DistanceParameters.MaximumDistance, innerConeAngle = p.InnerConeAngle.Radians, outerConeAngle = p.OuterConeAngle.Radians, outerConeGainDb = p.OuterConeGain, flags = (int)p.Flags };
            }
            catch (Exception e) { warnings.Add("Acoustics: sound " + tag.Name + ": " + e.Message); }
        }

        // Field 6: looping-sound detail placement bounds.
        var details = new Dictionary<string, object>();
        foreach (var tag in tags.Where(t => t.Group.Tag.ToString() == "lsnd"))
        {
            try
            {
                var loop = cache.Deserialize<SoundLooping>(stream, tag);
                if (loop.DetailSounds == null || loop.DetailSounds.Count == 0) continue;
                details[tag.Name] = loop.DetailSounds.Select(d => new { sound = Name(d.Sound), period = B(d.RandomPeriodBounds), gainDb = d.DetailGain, flags = (int)d.Flags, yawBounds = A(d.YawBounds), pitchBounds = A(d.PitchBounds), distanceBounds = B(d.DistanceBounds) }).ToArray();
            }
            catch (Exception e) { warnings.Add("Acoustics: looping sound " + tag.Name + ": " + e.Message); }
        }

        var result = new { schema = "mcc-acoustics/v1", sourceMapHash, acousticsPalette = palette, environments, bsps, sounds, loopDetails = details };
        File.WriteAllText(Path.Combine(output, "acoustics.json"), JsonSerializer.Serialize(result));
        return new { schema = "mcc-acoustics/v1", url = "acoustics.json", palette = palette.Length, environments = environments.Count, bsps = bsps.Count, sounds = sounds.Count, loopDetails = details.Count };
    }
}
