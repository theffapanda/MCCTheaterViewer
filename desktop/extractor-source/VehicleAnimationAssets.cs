// SPDX-License-Identifier: GPL-3.0-or-later
// Halo 3 MCC vehicle opening/closing clips for every vehicle definition in the
// map. Writes vehicle-animations.json beside scene.json and returns its manifest
// entry. Each vehicle's clips are resolved through its own animation graph's
// mode/class/type action labels; no vehicle or map is selected by name.
//
// Consumer: vehicle-animations.js (schema halo3-vehicle-opening-clips/v1). It
// samples clip node i against render node i, so a clip is exported only when the
// graph skeleton equals the render model node list in order.
using System.IO;
using System.Security.Cryptography;
using System.Text.Json;
using TagTool.Cache;
using TagTool.Tags.Definitions;

internal static class VehicleAnimationAssets
{
    private static readonly string[] Labels = { "opening", "closing" };
    private sealed record Entry(string Name, int GraphId, string Graph, object[] DefaultNodes, List<object> Bindings, object[] Clips);

    public static object Export(string map, string output, string sourceMapHash, List<string> warnings)
    {
        var cache = GameCache.Open(map);
        if (cache.Platform != CachePlatform.MCC || cache.Version != CacheVersion.Halo3Retail)
            throw new InvalidDataException("Halo 3 MCC vehicle assets required.");
        using var stream = cache.OpenCacheRead();
        string S(TagTool.Common.StringId id) => cache.StringTable.GetString(id);
        var entries = new Dictionary<string, Entry>();
        var unsupported = new List<object>();
        var vehicles = 0;
        foreach (var tag in cache.TagCache.NonNull().Where(t => t.Group.Tag.ToString() == "vehi"))
        {
            vehicles++;
            void Skip(string reason) { unsupported.Add(new { definitionId = tag.Index, tag = tag.Name, reason }); }
            try
            {
                var vehicle = cache.Deserialize<Vehicle>(stream, tag);
                if (vehicle.Model == null) { Skip("no model"); continue; }
                var model = cache.Deserialize<Model>(stream, vehicle.Model);
                if (model.RenderModel == null || model.Animation == null) { Skip("no render model or animation graph"); continue; }
                var graph = cache.Deserialize<ModelAnimationGraph>(stream, model.Animation);
                // Every action whose label is opening/closing, in any mode/class/type of this graph.
                var routes = new Dictionary<string, (int GraphIndex, int Animation)>();
                string? routeError = null;
                foreach (var label in Labels)
                {
                    var found = (graph.Modes ?? new()).SelectMany(m => m.WeaponClass ?? new()).SelectMany(c => c.WeaponType ?? new())
                        .SelectMany(t => t.Set?.Actions ?? new()).Where(a => S(a.Label) == label)
                        .Select(a => ((int)a.GraphIndex, (int)a.Animation)).Distinct().ToArray();
                    if (found.Length == 0) continue;
                    if (found.Length != 1) { routeError = label + " resolves to " + found.Length + " different animations"; break; }
                    if (found[0].Item1 != -1) { routeError = label + " is inherited from graph index " + found[0].Item1; break; }
                    if (found[0].Item2 < 0 || found[0].Item2 >= graph.Animations.Count) { routeError = label + " animation index out of range"; break; }
                    routes[label] = found[0];
                }
                if (routeError != null) { Skip(routeError); continue; }
                if (routes.Count == 0) continue; // this vehicle authors no opening/closing actions
                if (routes.Count != Labels.Length) { Skip("only " + string.Join("/", routes.Keys) + " is authored"); continue; }

                var render = cache.Deserialize<RenderModel>(stream, model.RenderModel);
                var skeleton = graph.SkeletonNodes ?? new();
                if (skeleton.Count != render.Nodes.Count || skeleton.Where((n, i) => S(n.Name) != S(render.Nodes[i].Name) || n.ParentNodeIndex != render.Nodes[i].ParentNode).Any())
                { Skip("animation skeleton does not match render model nodes in order"); continue; }
                var defaultNodes = render.Nodes.Select(n => (object)new
                {
                    Name = S(n.Name), ParentNode = (int)n.ParentNode, FirstChildNode = (int)n.FirstChildNode, NextSiblingNode = (int)n.NextSiblingNode,
                    Translation = new { X = n.DefaultTranslation.X, Y = n.DefaultTranslation.Y, Z = n.DefaultTranslation.Z },
                    Rotation = new { X = n.DefaultRotation.I, Y = n.DefaultRotation.J, Z = n.DefaultRotation.K, W = n.DefaultRotation.W },
                    Scale = n.DefaultScale
                }).ToArray();

                var clips = new List<object>();
                foreach (var label in Labels)
                {
                    var index = routes[label].Animation;
                    var data = graph.Animations[index].AnimationData;
                    if (data == null) { routeError = label + " animation data missing"; break; }
                    if (data.AnimationType.ToString() != "Base") { routeError = label + " is a " + data.AnimationType + " animation"; break; }
                    if (data.NodeCount != render.Nodes.Count || data.FrameCount < 1) { routeError = label + " animation topology does not match the render model"; break; }
                    var (decoded, resource) = MachineAssets.DecodeAnimation(cache, graph, index, "Vehicle");
                    clips.Add(new { name = S(graph.Animations[index].Name), index, frames = data.FrameCount, label,
                        resourceSha256 = Convert.ToHexString(SHA256.HashData(resource)).ToLowerInvariant(), data = decoded });
                }
                if (routeError != null) { Skip(routeError); continue; }

                // Definitions sharing a graph and an identical bind pose share one entry.
                var key = model.Animation.Index + ":" + JsonSerializer.Serialize(defaultNodes);
                if (!entries.TryGetValue(key, out var entry))
                    entries[key] = entry = new Entry(model.Animation.Name.Split('\\').Last(), model.Animation.Index, model.Animation.Name, defaultNodes, new(), clips.ToArray());
                entry.Bindings.Add(new { definitionId = tag.Index, hlmtTagId = vehicle.Model.Index, renderModelTagId = model.RenderModel.Index });
            }
            catch (Exception e) { Skip("unreadable: " + e.Message); warnings.Add("Vehicle animations: " + tag.Name + ": " + e.Message); }
        }

        var result = new
        {
            schema = "halo3-vehicle-opening-clips/v1", mapSha256 = sourceMapHash,
            source = new { kind = "installed-map-cache", exporter = "VehicleAnimationAssets" },
            entries = entries.Values.Select(e => new { name = e.Name, graphId = e.GraphId, graph = e.Graph, bindings = e.Bindings, defaultNodes = e.DefaultNodes, clips = e.Clips }).ToArray(),
            unsupported,
            limitations = new[]
            {
                "Original decoded clip values and exact render skeleton bindings. Playback timing from a film seat edge is reconstructed, not a captured native animation cursor.",
                "No native overlay, steering, suspension, rotor, turret aim or final node pose is inferred from these clips."
            }
        };
        File.WriteAllText(Path.Combine(output, "vehicle-animations.json"), JsonSerializer.Serialize(result));
        return new { schema = "halo3-vehicle-opening-clips/v1", url = "vehicle-animations.json", vehicles, entries = result.entries.Length,
            bindings = entries.Values.Sum(e => e.Bindings.Count), unsupported = unsupported.Count };
    }
}
