// Decoded full-frame Elite poses in the halo3-elite-poses/v1 clip form (slice/assets/elite-icebox-poses.json):
// translations x0.01, rotation xyzw, scale; frames x nodes x 8 floats, base64.
// Graph from the map's tags: globals PlayerRepresentation[elite_multiplayer].ThirdPersonUnit -> biped
// Model -> model Animation; a name missing there is looked up in that graph's parent graph.
using System.Reflection;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using TagTool.Animations;
using TagTool.Animations.Data;
using TagTool.Cache;
using TagTool.IO;
using TagTool.Tags.Definitions;

static class ElitePoses {
  static object Member(object owner, string name) {
    var t = owner.GetType();
    var f = t.GetField(name, BindingFlags.Public | BindingFlags.Instance);
    if (f != null) return f.GetValue(owner);
    var p = t.GetProperty(name, BindingFlags.Public | BindingFlags.Instance);
    if (p != null) return p.GetValue(owner);
    throw new MissingMemberException(t.FullName, name);
  }
  public static void Export(string mapPath, string regex, string output) {
    var map = Path.GetFullPath(mapPath); var pattern = new Regex(regex);
    string mapHash; using (var s = File.OpenRead(map)) mapHash = Convert.ToHexString(SHA256.HashData(s)).ToLowerInvariant();
    var cache = GameCache.Open(map); using var stream = cache.OpenCacheRead();
    var tags = cache.TagCache.NonNull().ToArray();
    var globals = cache.Deserialize<Globals>(stream, tags.Single(t => t.Group.Tag.ToString() == "matg"));
    CachedTag bipedTag = null;
    foreach (var r in (System.Collections.IEnumerable)Member(globals, "PlayerRepresentation"))
      if (Member(r, "Name") is TagTool.Common.StringId id && cache.StringTable.GetString(id) == "elite_multiplayer") bipedTag = (CachedTag)Member(r, "ThirdPersonUnit");
    if (bipedTag == null) throw new InvalidDataException("elite_multiplayer representation missing");
    var biped = cache.Deserialize<Biped>(stream, bipedTag);
    var modelTag = (CachedTag)Member(biped, "Model");
    var model = cache.Deserialize<Model>(stream, modelTag);
    var graphTag = (CachedTag)Member(model, "Animation");
    var graph = cache.Deserialize<ModelAnimationGraph>(stream, graphTag);
    string Name(TagTool.Common.StringId id) => cache.StringTable.GetString(id);
    var skeleton = graph.SkeletonNodes.Select(n => new { name = Name(n.Name), parent = n.ParentNodeIndex }).ToArray();
    var defaults = AnimationDefaultNodeHelper.GetNodeDefaultValues(cache, graph);
    var parentTag = graph.ParentAnimationGraph;
    var parent = parentTag != null ? cache.Deserialize<ModelAnimationGraph>(stream, parentTag) : null;
    Console.WriteLine($"biped={bipedTag.Index} {bipedTag.Name} model={modelTag.Index} {modelTag.Name} graph={graphTag.Index} {graphTag.Name} parent={parentTag?.Index} animations={graph.Animations.Count} nodes={skeleton.Length}");
    var names = new SortedSet<string>(graph.Animations.Select(a => Name(a.Name)).Concat(parent?.Animations.Select(a => Name(a.Name)) ?? []));
    var clips = new SortedDictionary<string, object>();
    foreach (var name in names.Where(n => pattern.IsMatch(n))) {
      var (g, tag) = graph.Animations.Any(a => Name(a.Name) == name) ? (graph, graphTag) : (parent, parentTag);
      var index = g.Animations.FindIndex(a => Name(a.Name) == name);
      var d = g.Animations[index].AnimationData;
      if (d.ResourceGroupIndex < 0 || d.AnimationType.ToString() != "Base" || d.NodeCount != skeleton.Length) { Console.WriteLine($"skip {name}: {d.AnimationType} nodes={d.NodeCount}"); continue; }
      var member = cache.ResourceCache.GetModelAnimationTagResource(g.ResourceGroups[d.ResourceGroupIndex].ResourceReference).GroupMembers[d.ResourceGroupMemberIndex];
      var bytes = member.AnimationData.Data ?? [];
      if (member.FrameCount != d.FrameCount || member.NodeCount != skeleton.Length) throw new InvalidDataException($"{name}: resource identity mismatch");
      using var reader = new EndianReader(new MemoryStream(bytes), cache.Endianness);
      var decoded = new AnimationResourceData(d.FrameCount, d.NodeCount, d.NodeListChecksum, (TagTool.Animations.FrameInfoType)d.FrameInfoType,
        member.PackedDataSizes.StaticNodeFlags, member.PackedDataSizes.AnimatedNodeFlags, member.PackedDataSizes.StaticDataSize);
      if (!decoded.Read(reader) || reader.Position != bytes.Length) throw new InvalidDataException($"{name}: parse failed");
      var frames = new Animation(defaults, decoded).Frames;
      var values = new float[frames.Length * skeleton.Length * 8];
      for (var f = 0; f < frames.Length; f++) for (var b = 0; b < skeleton.Length; b++) {
        var p = frames[f].Nodes[b]; var o = (f * skeleton.Length + b) * 8;
        values[o] = (float)(p.Translation.X * 0.01); values[o + 1] = (float)(p.Translation.Y * 0.01); values[o + 2] = (float)(p.Translation.Z * 0.01);
        values[o + 3] = p.Rotation.X; values[o + 4] = p.Rotation.Y; values[o + 5] = p.Rotation.Z; values[o + 6] = p.Rotation.W; values[o + 7] = p.Scale;
        if (!float.IsFinite(values[o]) || !float.IsFinite(values[o + 6])) throw new InvalidDataException($"{name}: nonfinite pose");
      }
      var stride = d.FrameInfoType.ToString() == "DxDy" && decoded.Movement_Data?.Translations != null
        ? decoded.Movement_Data.Translations.Sum(t => Math.Sqrt(t.X * t.X + t.Y * t.Y)) * .01 : (double?)null;
      clips[name] = new { name, animationIndex = index, sourceGraphTagId = tag.Index, frameCount = (int)d.FrameCount,
        loopFrameIndex = (int)g.Animations[index].LoopFrameIndex, frameInfoType = d.FrameInfoType.ToString(), sourceStrideMeters = stride,
        resourceGroupIndex = (int)d.ResourceGroupIndex, resourceGroupMemberIndex = (int)d.ResourceGroupMemberIndex,
        resourceSha256 = Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant(),
        values = Convert.ToBase64String(System.Runtime.InteropServices.MemoryMarshal.AsBytes(values.AsSpan())) };
    }
    File.WriteAllText(Path.GetFullPath(output), System.Text.Json.JsonSerializer.Serialize(new {
      schema = "halo3-elite-pose-export/v1", sourceMapHash = mapHash, sourceFile = Path.GetFileName(map), bipedTagId = bipedTag.Index, modelTagId = modelTag.Index,
      graphTagId = graphTag.Index, parentGraphTagId = parentTag?.Index, skeleton, clips }));
    Console.WriteLine($"exported {clips.Count} Elite clips");
  }
}

