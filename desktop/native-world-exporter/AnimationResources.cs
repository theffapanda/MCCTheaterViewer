using System.Security.Cryptography;
using TagTool.Animations;
using TagTool.Animations.Data;
using TagTool.Cache;
using TagTool.IO;
using TagTool.Tags.Definitions;

// Decodes selected clips of one installed animation graph into the
// installed-animation-decoded/v1 form the page's NativeBodyEvaluator reads.
// Same TagTool decode and serialization as desktop/tools/missile-pod-exporter.
static class AnimationResources
{
    internal static int Export(string[] args)
    {
        if (args.Length != 5) { Console.Error.WriteLine("Usage: NativeWorldExporter --animation-resources MAP GRAPH_TAG_NAME CLIP_NAMES_CSV OUTPUT_JSON"); return 2; }
        var mapPath = Path.GetFullPath(args[1]);
        string mapSha256;
        using (var input = File.OpenRead(mapPath)) mapSha256 = Convert.ToHexString(SHA256.HashData(input)).ToLowerInvariant();
        var cache = GameCache.Open(mapPath);
        using var stream = cache.OpenCacheRead();
        var tag = cache.TagCache.NonNull().Single(t => t.Group.Tag.ToString() == "jmad" && t.Name == args[2]);
        var graph = cache.Deserialize<ModelAnimationGraph>(stream, tag);
        var wanted = args[3].Split(',', StringSplitOptions.RemoveEmptyEntries).ToHashSet();
        var resources = new Dictionary<string, object>();
        var clips = new List<object>();
        for (int i = 0; i < graph.Animations.Count; i++) {
            var a = graph.Animations[i]; var name = cache.StringTable.GetString(a.Name);
            if (!wanted.Remove(name)) continue;
            var d = a.AnimationData ?? throw new InvalidDataException("Clip without data: " + name);
            var resource = cache.ResourceCache.GetModelAnimationTagResource(graph.ResourceGroups[d.ResourceGroupIndex].ResourceReference);
            var member = resource.GroupMembers[d.ResourceGroupMemberIndex];
            var data = member.AnimationData.Data ?? [];
            if (d.NodeCount != graph.SkeletonNodes.Count || member.NodeCount != d.NodeCount || member.FrameCount != d.FrameCount) throw new InvalidDataException("Clip/graph topology mismatch: " + name);
            using var ms = new MemoryStream(data);
            using var reader = new EndianReader(ms, cache.Endianness);
            var decoded = new AnimationResourceData(d.FrameCount, d.NodeCount, d.NodeListChecksum, (TagTool.Animations.FrameInfoType)d.FrameInfoType,
                member.PackedDataSizes.StaticNodeFlags, member.PackedDataSizes.AnimatedNodeFlags, member.PackedDataSizes.StaticDataSize);
            if (!decoded.Read(reader) || reader.Position != data.Length) throw new InvalidDataException("Animation resource parse did not consume member: " + name);
            resources[i.ToString()] = new {
                schema = "installed-animation-decoded/v1", name, index = i, animationType = d.AnimationType.ToString(), frameInfoType = d.FrameInfoType.ToString(),
                frames = d.FrameCount, nodes = d.NodeCount, nodeListChecksum = d.NodeListChecksum,
                staticFlags = new { rotation = Bits(decoded.StaticRotatedNodeFlags, d.NodeCount), translation = Bits(decoded.StaticTranslatedNodeFlags, d.NodeCount), scale = Bits(decoded.StaticScaledNodeFlags, d.NodeCount) },
                animatedFlags = new { rotation = Bits(decoded.AnimatedRotatedNodeFlags, d.NodeCount), translation = Bits(decoded.AnimatedTranslatedNodeFlags, d.NodeCount), scale = Bits(decoded.AnimatedScaledNodeFlags, d.NodeCount) },
                staticData = decoded.Static_Data, animationData = decoded.Animation_Data, movementData = decoded.Movement_Data,
            };
            // Raw frame-event types: 0 primary keyframe, 1 secondary keyframe
            // (halo3.dll ragdoll gate reads exactly these two).
            clips.Add(new { index = i, name, frames = d.FrameCount, rawSha256 = Convert.ToHexString(SHA256.HashData(data)).ToLowerInvariant(),
                frameEvents = (d.FrameEvents ?? []).Select(e => new { type = Convert.ToInt32(e.Type), frame = (int)e.Frame }).ToArray() });
        }
        if (wanted.Count != 0) throw new InvalidDataException("Clips missing from graph: " + string.Join(", ", wanted));
        File.WriteAllText(Path.GetFullPath(args[4]), Newtonsoft.Json.JsonConvert.SerializeObject(new {
            schema = "native-death-animations/v1", mapSha256, graphTagIndex = tag.Index, graphTagName = tag.Name, clips, resources }));
        Console.WriteLine($"{Path.GetFileName(mapPath)}: {clips.Count} clips from {tag.Name}");
        return 0;
    }
    static bool[] Bits(System.Collections.BitArray? bits, int count) => bits?.Cast<bool>().ToArray() ?? new bool[count];
}
