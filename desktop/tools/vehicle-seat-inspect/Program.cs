using System.Reflection;
using System.Security.Cryptography;
using System.Text.Json;
using TagTool.Cache;
using TagTool.Tags.Definitions;

if (args.Length == 3 && args[0] == "audit")
{
    var mapFile = Path.GetFullPath(args[1]);
    var outputFile = Path.GetFullPath(args[2]);
    using var source = File.OpenRead(mapFile);
    var mapHash = Convert.ToHexString(SHA256.HashData(source)).ToLowerInvariant();
    var cache = GameCache.Open(mapFile);
    if (cache.Platform != CachePlatform.MCC || cache.Version != CacheVersion.Halo3Retail)
        throw new InvalidDataException("MCC Halo 3 map required");
    using var stream = cache.OpenCacheRead();
    var graphTag = cache.TagCache.NonNull().Single(t => t.Name == @"objects\characters\masterchief\masterchief" && t.Group.Tag.ToString() == "jmad");
    var graph = cache.Deserialize<ModelAnimationGraph>(stream, graphTag);
    var bodyTag = cache.TagCache.NonNull().Single(t => t.Name == @"objects\characters\masterchief\mp_masterchief\fp_body\fp_body" && t.Group.Tag.ToString() == "mode");
    var body = cache.Deserialize<RenderModel>(stream, bodyTag);
    var eliteGraphTag = cache.TagCache.NonNull().Single(t => t.Name == @"objects\characters\elite\elite" && t.Group.Tag.ToString() == "jmad");
    var eliteGraph = cache.Deserialize<ModelAnimationGraph>(stream, eliteGraphTag);
    var eliteBodyTag = cache.TagCache.NonNull().Single(t => t.Name == @"objects\characters\elite\mp_elite\fp_body\fp_body" && t.Group.Tag.ToString() == "mode");
    var eliteBody = cache.Deserialize<RenderModel>(stream, eliteBodyTag);
    string Name(TagTool.Common.StringId id) => cache.StringTable.GetString(id) ?? $"unresolved:{id}";
    var resourceGroups = graph.ResourceGroups.Select((group, index) => {
        var resource = cache.ResourceCache.GetModelAnimationTagResource(group.ResourceReference);
        return new {
            index, declaredMembers = group.MemberCount,
            members = resource?.GroupMembers.Select((member, memberIndex) => new {
                index = memberIndex, name = Name(member.Name), member.FrameCount, member.NodeCount,
                bytes = member.AnimationData?.Data?.Length ?? 0,
                sha256 = member.AnimationData?.Data is byte[] bytes ? Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant() : null
            }).ToArray() ?? []
        };
    }).ToArray();
    var eliteResourceGroups = eliteGraph.ResourceGroups.Select((group, index) => {
        var resource = cache.ResourceCache.GetModelAnimationTagResource(group.ResourceReference);
        return new {
            index, declaredMembers = group.MemberCount,
            members = resource?.GroupMembers.Select((member, memberIndex) => new {
                index = memberIndex, name = Name(member.Name), member.FrameCount, member.NodeCount,
                bytes = member.AnimationData?.Data?.Length ?? 0,
                sha256 = member.AnimationData?.Data is byte[] bytes ? Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant() : null
            }).ToArray() ?? []
        };
    }).ToArray();
    var vehicles = new List<object>();
    foreach (var vehicleTag in cache.TagCache.NonNull().Where(t => t.Group.Tag.ToString() == "vehi"))
    {
        var vehicle = cache.Deserialize<Vehicle>(stream, vehicleTag);
        if (vehicle.Seats.Count == 0) continue;
        if (vehicle.Model is null) continue;
        var model = cache.Deserialize<Model>(stream, vehicle.Model);
        if (model.RenderModel is null) continue;
        var render = cache.Deserialize<RenderModel>(stream, model.RenderModel);
        var markers = render.MarkerGroups.ToDictionary(m => Name(m.Name), m => m.Markers.Select(marker => new {
            marker.NodeIndex, marker.RegionIndex, marker.PermutationIndex,
            position = new[] { marker.Translation.X, marker.Translation.Y, marker.Translation.Z },
            rotation = new[] { marker.Rotation.I, marker.Rotation.J, marker.Rotation.K, marker.Rotation.W },
            marker.Scale
        }).ToArray());
        vehicles.Add(new {
            tagId = vehicleTag.Index,
            tag = vehicleTag.Name,
            modelTagId = vehicle.Model.Index,
            renderModelTagId = model.RenderModel.Index,
            renderNodeCount = render.Nodes.Count,
            seats = vehicle.Seats.Select((seat, index) => new {
                index,
                label = Name(seat.Label),
                marker = Name(seat.MarkerName),
                entryMarker = Name(seat.EntryMarkerName),
                markerResolved = markers.ContainsKey(Name(seat.MarkerName)),
                entryMarkerResolved = markers.ContainsKey(Name(seat.EntryMarkerName)),
                seat.EntryRadius,
                seat.BoardingSeat,
                flags = seat.Flags.ToString()
            }).ToArray(),
            markers
        });
    }
    var payload = new {
        schema = "halo3-vehicle-seat-source-audit/v1",
        map = Path.GetFileName(mapFile), mapSha256 = mapHash,
        graph = new {
            tagId = graphTag.Index, tag = graphTag.Name,
            defaultModel = new { tagId = bodyTag.Index, tag = bodyTag.Name, body.Checksum, body.NodeListChecksum,
                nodes = body.Nodes.Select(n => Name(n.Name)).ToArray() },
            skeleton = graph.SkeletonNodes.Select(n => new { name = Name(n.Name), parent = n.ParentNodeIndex }).ToArray(),
            modes = graph.Modes.Select(m => new {
                name = Name(m.Name),
                weaponClasses = m.WeaponClass.Select(c => new {
                    label = Name(c.Label),
                    weaponTypes = c.WeaponType.Select(t => new {
                        label = Name(t.Label),
                        actions = t.Set.Actions.Select(a => new {
                            label = Name(a.Label), a.GraphIndex, a.Animation
                        }).ToArray()
                    }).ToArray()
                }).ToArray()
            }).ToArray(),
            animations = graph.Animations.Select((a, index) => new {
                index, name = Name(a.Name), frames = a.AnimationData.FrameCount,
                nodes = a.AnimationData.NodeCount,
                animationType = a.AnimationData.AnimationType.ToString(),
                a.AnimationData.NodeListChecksum,
                a.AnimationData.ResourceGroupIndex,
                a.AnimationData.ResourceGroupMemberIndex
            }).ToArray(),
            resourceGroups
        },
        eliteGraph = new {
            tagId = eliteGraphTag.Index, tag = eliteGraphTag.Name,
            defaultModel = new { tagId = eliteBodyTag.Index, tag = eliteBodyTag.Name, eliteBody.Checksum, eliteBody.NodeListChecksum,
                nodes = eliteBody.Nodes.Select(n => Name(n.Name)).ToArray() },
            skeleton = eliteGraph.SkeletonNodes.Select(n => new { name = Name(n.Name), parent = n.ParentNodeIndex }).ToArray(),
            modes = eliteGraph.Modes.Select(m => new {
                name = Name(m.Name),
                weaponClasses = m.WeaponClass.Select(c => new {
                    label = Name(c.Label),
                    weaponTypes = c.WeaponType.Select(t => new {
                        label = Name(t.Label),
                        actions = t.Set.Actions.Select(a => new {
                            label = Name(a.Label), a.GraphIndex, a.Animation
                        }).ToArray()
                    }).ToArray()
                }).ToArray()
            }).ToArray(),
            animations = eliteGraph.Animations.Select((a, index) => new {
                index, name = Name(a.Name), frames = a.AnimationData.FrameCount,
                nodes = a.AnimationData.NodeCount,
                animationType = a.AnimationData.AnimationType.ToString(),
                a.AnimationData.NodeListChecksum,
                a.AnimationData.ResourceGroupIndex,
                a.AnimationData.ResourceGroupMemberIndex
            }).ToArray(),
            resourceGroups = eliteResourceGroups
        },
        vehicles
    };
    Directory.CreateDirectory(Path.GetDirectoryName(outputFile)!);
    File.WriteAllText(outputFile, JsonSerializer.Serialize(payload, new JsonSerializerOptions { WriteIndented = true }));
    Console.WriteLine($"{payload.map}: {payload.vehicles.Count} seat-bearing vehicle tags, {graph.Animations.Count} animations, {mapHash}");
    return;
}

// Resolve string_id values so native code compares can be located in the
// disassembly: stringids MAP name1,name2,...
if (args.Length == 3 && args[0] == "stringids")
{
    var cache = GameCache.Open(Path.GetFullPath(args[1]));
    foreach (var name in args[2].Split(','))
    {
        var id = cache.StringTable.GetStringId(name);
        Console.WriteLine($"{name} = 0x{id.Value:X8}");
    }
    return;
}
// Authored vehicle ground-contact sound bindings: ground MAP OUT.json
// Every material-effects slot with sound rows is preserved; no slot is chosen here.
if (args.Length == 3 && args[0] == "ground")
{
    var mapFile = Path.GetFullPath(args[1]);
    using var source = File.OpenRead(mapFile);
    var mapHash = Convert.ToHexString(SHA256.HashData(source)).ToLowerInvariant();
    var cache = GameCache.Open(mapFile);
    using var stream = cache.OpenCacheRead();
    string Name(TagTool.Common.StringId id) => cache.StringTable.GetString(id) ?? $"unresolved:{id}";
    string? Ref(TagTool.Cache.CachedTag? tag) => tag is null ? null : tag.Index.ToString();
    var vehicles = new SortedDictionary<int, object>();
    foreach (var vehicleTag in cache.TagCache.NonNull().Where(t => t.Group.Tag.ToString() == "vehi"))
    {
        var vehicle = cache.Deserialize<Vehicle>(stream, vehicleTag);
        var objectEffects = ((GameObject)vehicle).MaterialEffects;
        var vehicleEffects = vehicle.MaterialEffects;
        var effectsTag = objectEffects ?? vehicleEffects;
        var slots = new SortedDictionary<int, object>();
        if (effectsTag is not null && effectsTag.Group.Tag.ToString() == "foot")
        {
            var effects = cache.Deserialize<MaterialEffects>(stream, effectsTag);
            for (var i = 0; i < effects.Effects.Count; i++)
            {
                var rows = effects.Effects[i].Sounds;
                if (rows.Count == 0) continue;
                // Impulse rows reference one-shot 'snd!' tags; a looping-sound
                // reference is kept separately under its own group.
                string? Snd(TagTool.Cache.CachedTag? t) => t?.Group.Tag.ToString() == "snd!" ? Ref(t) : null;
                slots[i] = rows.Select(r => new {
                    material = (int)r.RuntimeMaterialIndex, materialName = Name(r.MaterialName),
                    primary = Snd(r.Primary), secondary = Snd(r.Secondary), sweetenerMode = r.SweetenerMode.ToString(),
                    primaryGroup = r.Primary?.Group.Tag.ToString(), primaryTag = Ref(r.Primary),
                    secondaryGroup = r.Secondary?.Group.Tag.ToString(), secondaryTag = Ref(r.Secondary)
                }).ToArray();
            }
        }
        if (slots.Count == 0 && vehicle.SuspensionSound is null) continue;
        vehicles[vehicleTag.Index] = new {
            name = vehicleTag.Name,
            materialEffectsTag = effectsTag?.Index,
            objectMaterialEffectsTag = objectEffects?.Index,
            vehicleMaterialEffectsTag = vehicleEffects?.Index,
            suspension = Ref(vehicle.SuspensionSound),
            slots
        };
    }
    File.WriteAllText(Path.GetFullPath(args[2]), JsonSerializer.Serialize(new {
        schema = "halo3-vehicle-ground-source/v1", map = Path.GetFileName(mapFile), mapSha256 = mapHash, vehicles
    }, new JsonSerializerOptions { WriteIndented = true }));
    Console.WriteLine($"{Path.GetFileName(mapFile)}: {vehicles.Count} vehicles with ground bindings");
    return;
}
if (args.Length == 3 && args[0] == "stringnames")
{
    var cache = GameCache.Open(Path.GetFullPath(args[1]));
    foreach (var hex in args[2].Split(','))
    {
        var value = Convert.ToUInt32(hex, 16);
        Console.WriteLine($"0x{value:X} = {cache.StringTable.GetString(new TagTool.Common.StringId(value))}");
    }
    return;
}

void Dump(Type type)
{
    Console.WriteLine(type.FullName);
    foreach (var field in type.GetFields(BindingFlags.Public | BindingFlags.Instance))
        Console.WriteLine($"  {field.FieldType.FullName} {field.Name}");
    foreach (var property in type.GetProperties(BindingFlags.Public | BindingFlags.Instance))
        Console.WriteLine($"  {property.PropertyType.Name} {property.Name} (property)");
}

if (args.Length == 0)
{
    Dump(typeof(ModelAnimationGraph));
    Dump(typeof(Vehicle));
    return;
}

var assembly = typeof(ModelAnimationGraph).Assembly;
Type[] types;
try { types = assembly.GetTypes(); }
catch (ReflectionTypeLoadException error) { types = error.Types.OfType<Type>().ToArray(); }
foreach (var name in args)
{
    if (name.StartsWith("@"))
    {
        var methodType = types.FirstOrDefault(t => t.FullName == name[1..]);
        if (methodType is null) throw new ArgumentException($"Unknown type: {name}");
        foreach (var method in methodType.GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly))
            Console.WriteLine(method.ToString());
        continue;
    }
    if (name.StartsWith("?"))
    {
        foreach (var match in types.Where(t => t.FullName?.Contains(name[1..], StringComparison.OrdinalIgnoreCase) == true))
            Console.WriteLine(match.FullName);
        continue;
    }
    var type = types.FirstOrDefault(t => t.FullName == name);
    if (type is null) throw new ArgumentException($"Unknown type: {name}");
    Dump(type);
}
