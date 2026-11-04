// Decode named animations of the multiplayer masterchief graph from an installed MCC map, in the
// installed-animation-decoded/v1 form used by slice/assets/native-weapon-locomotion.json resources.
// The graph is found from the map's own tags, never by a hard-coded index:
//   globals (matg) PlayerRepresentation[name == chief_multiplayer].ThirdPersonUnit (bipd)
//   -> biped Model (hlmt) -> model Animation (jmad).
// Usage: crouch-locomotion-exporter [--graph TAG_PATH] MAP NAME_REGEX OUTPUT_JSON
using System.Reflection;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using TagTool.Animations;
using TagTool.Animations.Data;
using TagTool.Cache;
using TagTool.IO;
using TagTool.Tags.Definitions;

if (args.Length == 4 && args[0] == "--elite-poses") { ElitePoses.Export(args[1], args[2], args[3]); return; }
// Options before MAP: --representation NAME (default chief_multiplayer), --graph TAG_PATH,
// --parent (use the selected graph's parent graph).
var representation = "chief_multiplayer"; var useParent = false; string graphName = null;
while (args.Length > 0 && args[0].StartsWith("--")) {
  if (args[0] == "--representation") { representation = args[1]; args = args[2..]; }
  else if (args[0] == "--parent") { useParent = true; args = args[1..]; }
  else if (args[0] == "--graph") { graphName = args[1]; args = args[2..]; }
  else throw new ArgumentException("Unknown option " + args[0]);
}
if (args.Length != 3) throw new ArgumentException("Usage: [--representation NAME] [--graph TAG_PATH] [--parent] MAP NAME_REGEX OUTPUT_JSON | --elite-poses MAP NAME_REGEX OUTPUT_JSON");
var map = Path.GetFullPath(args[0]);
var pattern = new Regex(args[1]);
string mapHash;
using (var s = File.OpenRead(map)) mapHash = Convert.ToHexString(SHA256.HashData(s)).ToLowerInvariant();
var cache = GameCache.Open(map);
using var stream = cache.OpenCacheRead();
var tags = cache.TagCache.NonNull().ToArray();
static object Member(object owner, string name) {
  var t = owner.GetType();
  var f = t.GetField(name, BindingFlags.Public | BindingFlags.Instance);
  if (f != null) return f.GetValue(owner);
  var p = t.GetProperty(name, BindingFlags.Public | BindingFlags.Instance);
  if (p != null) return p.GetValue(owner);
  throw new MissingMemberException(t.FullName, name);
}
var globalsTag = tags.Single(t => t.Group.Tag.ToString() == "matg");
var globals = cache.Deserialize<Globals>(stream, globalsTag);
CachedTag bipedTag = null;
foreach (var r in (System.Collections.IEnumerable)Member(globals, "PlayerRepresentation")) {
  var name = Member(r, "Name") is TagTool.Common.StringId id ? cache.StringTable.GetString(id) : null;
  if (name == representation) bipedTag = (CachedTag)Member(r, "ThirdPersonUnit");
}
if (bipedTag == null) throw new InvalidDataException(representation + " representation missing");
var biped = cache.Deserialize<Biped>(stream, bipedTag);
var modelTag = (CachedTag)Member(biped, "Model");
var model = cache.Deserialize<Model>(stream, modelTag);
var graphTag = (CachedTag)Member(model, "Animation");
if (graphName != null) graphTag = tags.Single(t => t.Group.Tag.ToString() == "jmad" && t.Name == graphName);
var graph = cache.Deserialize<ModelAnimationGraph>(stream, graphTag);
var childGraphTag = graphTag;
if (useParent) { graphTag = graph.ParentAnimationGraph ?? throw new InvalidDataException("Graph has no parent"); graph = cache.Deserialize<ModelAnimationGraph>(stream, graphTag); }
string Name(TagTool.Common.StringId id) => cache.StringTable.GetString(id);
Console.WriteLine($"biped={bipedTag.Index} {bipedTag.Name} model={modelTag.Index} graph={graphTag.Index} {graphTag.Name} animations={graph.Animations.Count} nodes={graph.SkeletonNodes.Count}");
var records = new List<object>();
var resources = new SortedDictionary<int, object>();
for (var i = 0; i < graph.Animations.Count; i++) {
  var a = graph.Animations[i];
  var name = Name(a.Name);
  if (!pattern.IsMatch(name)) continue;
  var d = a.AnimationData;
  if (d.ResourceGroupIndex < 0) { records.Add(new { name, index = i, status = "no-resource" }); continue; }
  var resource = cache.ResourceCache.GetModelAnimationTagResource(graph.ResourceGroups[d.ResourceGroupIndex].ResourceReference);
  var member = resource.GroupMembers[d.ResourceGroupMemberIndex];
  var data = member.AnimationData.Data ?? [];
  if (d.NodeCount != graph.SkeletonNodes.Count || member.NodeCount != d.NodeCount || member.FrameCount != d.FrameCount) throw new InvalidDataException($"{name}: clip/graph topology mismatch");
  using var ms = new MemoryStream(data);
  using var reader = new EndianReader(ms, cache.Endianness);
  var decoded = new AnimationResourceData(d.FrameCount, d.NodeCount, d.NodeListChecksum, (TagTool.Animations.FrameInfoType)d.FrameInfoType, member.PackedDataSizes.StaticNodeFlags, member.PackedDataSizes.AnimatedNodeFlags, member.PackedDataSizes.StaticDataSize);
  if (!decoded.Read(reader) || reader.Position != data.Length) throw new InvalidDataException($"{name}: animation resource parse did not consume member");
  var sha = Convert.ToHexString(SHA256.HashData(data)).ToLowerInvariant();
  records.Add(new { name, index = i, status = "decoded", bytes = data.Length, sha256 = sha, animationType = d.AnimationType.ToString(), frames = d.FrameCount,
    frameEvents = (d.FrameEvents ?? new()).Select(e => new { type = Convert.ToInt32(e.Type), frame = (int)e.Frame }).ToArray() });
  resources[i] = new {
    schema = "installed-animation-decoded/v1", name, index = i, animationType = d.AnimationType.ToString(), frameInfoType = d.FrameInfoType.ToString(),
    frames = d.FrameCount, nodes = d.NodeCount, nodeListChecksum = d.NodeListChecksum,
    staticFlags = new { rotation = decoded.StaticRotatedNodeFlags?.Cast<bool>().ToArray() ?? new bool[d.NodeCount], translation = decoded.StaticTranslatedNodeFlags?.Cast<bool>().ToArray() ?? new bool[d.NodeCount], scale = decoded.StaticScaledNodeFlags?.Cast<bool>().ToArray() ?? new bool[d.NodeCount] },
    animatedFlags = new { rotation = decoded.AnimatedRotatedNodeFlags?.Cast<bool>().ToArray() ?? new bool[d.NodeCount], translation = decoded.AnimatedTranslatedNodeFlags?.Cast<bool>().ToArray() ?? new bool[d.NodeCount], scale = decoded.AnimatedScaledNodeFlags?.Cast<bool>().ToArray() ?? new bool[d.NodeCount] },
    staticData = decoded.Static_Data, animationData = decoded.Animation_Data, movementData = decoded.Movement_Data };
}
var names = graph.Animations.Select(a => Name(a.Name)).ToArray();
var frameCounts = graph.Animations.Select(a => (int)a.AnimationData.FrameCount).ToArray();
var skeleton = graph.SkeletonNodes.Select(n => new { Name = Name(n.Name), ParentNodeIndex = (int)n.ParentNodeIndex }).ToArray();
var defaults = AnimationDefaultNodeHelper.GetNodeDefaultValues(cache, graph).Select(n => new { n.Name, Translation = new { n.Translation.X, n.Translation.Y, n.Translation.Z }, Rotation = new { n.Rotation.X, n.Rotation.Y, n.Rotation.Z, n.Rotation.W }, n.Scale }).ToArray();
// Mode/class/type tree in the shape WeaponStateAssets.cs exports; the native lookup
// (0x18022E28C / 0x180231C78 with the 0x18026F250 any-fallback) walks this, not animation names.
object Entry(ModelAnimationGraph.Mode.WeaponClassBlock.WeaponTypeBlock.Entry e) => new { label = Name(e.Label), graphIndex = (int)e.GraphIndex, animation = (int)e.Animation };
var modes = (graph.Modes ?? new()).Select(m => new {
  label = Name(m.Name),
  classes = (m.WeaponClass ?? new()).Select(c => new {
    label = Name(c.Label),
    types = (c.WeaponType ?? new()).Select(t => new {
      label = Name(t.Label),
      actions = (t.Set?.Actions ?? new()).Select(Entry).ToArray(),
      overlays = (t.Set?.Overlays ?? new()).Select(Entry).ToArray() }).ToArray() }).ToArray() }).ToArray();
var blendScreens = (graph.BlendScreens ?? new()).Select(s => new { Label = Name(s.Label), s.RightYawPerFrame, s.LeftYawPerFrame, s.RightFrameCount, s.LeftFrameCount, s.DownPitchPerFrame, s.UpPitchPerFrame, s.DownPitchFrameCount, s.UpPitchFrameCount }).ToArray();
File.WriteAllText(Path.GetFullPath(args[2]), Newtonsoft.Json.JsonConvert.SerializeObject(new {
  schema = "installed-animation-resources/v1", mapSha256 = mapHash, bipedTagId = bipedTag.Index, bipedTag = bipedTag.Name,
  modelTagId = modelTag.Index, graphTagId = graphTag.Index, graphTag = graphTag.Name, modelGraphTagId = childGraphTag.Index, animationNames = names, frameCounts, skeleton, defaults, records, resources, modes, blendScreens }));
Console.WriteLine($"decoded {resources.Count} of {records.Count} matching animations");
