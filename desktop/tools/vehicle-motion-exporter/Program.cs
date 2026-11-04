// Native vehicle node-animation inputs per installed map, read with TagTool.
// halo3.dll (b209d845) path, see desktop/web/vehicle-motion.js:
//  - 0x18036BF80 vehicle animation update: the physics-type hook 0x18039AF94, then every graph
//    vehicle suspension entry (graph +0x68, element 0x28) as an overlay at phase vehicle +0x4F4[i]/255,
//    then acc_front_back/acc_left_right/acc_up_down (0x51..0x53) at value*0.5+0.5.
//  - 0x18036BF14 overlay apply: animation blend screen (+0xC) set -> screen path 0x18026C5F0
//    (x = value, y = 0); otherwise phase path 0x18026CAC8 (frame = clamp((frames-1)*phase)).
//  - 0x1803BC6CC human jeep hook: ground_speed (0x83), ground_speed_rear (0x274) at jeep state
//    +0x2C/+0x30 over the wheel circumference (jeep +0x38); steering (0x7E) at the steering angle
//    (jeep state +0x34). Labels resolve in mode/class 'current' (0xEC) through 0x18022E1F8.
//  - 0x1803BC0B0 -> 0x1803AA230 -> 0x180602AE0 steering: steering control (jeep +0x0) and turning
//    control (jeep +0x8) are read as stored floats.
//  - 0x1803DA15C suspension: skipped when havok vehicle physics (vehicle +0x338) flags bit 0 is set.
// Fields are found by name and their tag offsets pinned, so a TagTool layout change fails loudly.
using System.Reflection;
using System.Security.Cryptography;
using TagTool.Animations;
using TagTool.Animations.Data;
using TagTool.Cache;
using TagTool.Common;
using TagTool.IO;
using TagTool.Tags;
using TagTool.Tags.Definitions;

if (args.Length < 2) throw new ArgumentException("Usage: OUTPUT_DIR MAP...");
const BindingFlags Fields = BindingFlags.Public | BindingFlags.Instance;
static object Member(object owner, string name) {
  var type = owner.GetType();
  var field = type.GetField(name, Fields);
  if (field != null) return field.GetValue(owner);
  var property = type.GetProperty(name, Fields);
  if (property != null) return property.GetValue(owner);
  throw new MissingMemberException(type.FullName, name);
}
static IEnumerable<object> Items(object block) => ((System.Collections.IEnumerable)block ?? Array.Empty<object>()).Cast<object>();
// Enum flags convert directly; TagTool flag structs are recorded field by field.
static object FlagsValue(object value) => value is IConvertible ? Convert.ToInt64(value)
  : value == null ? null : value.GetType().GetFields(Fields).ToDictionary(f => f.Name, f => FlagsValue(f.GetValue(value)));
static bool[] Bits(System.Collections.BitArray bits, int count) => bits?.Cast<bool>().ToArray() ?? new bool[count];
var outputDir = Path.GetFullPath(args[0]);
Directory.CreateDirectory(outputDir);
foreach (var file in args.Skip(1)) {
  string hash;
  using (var source = File.OpenRead(file)) hash = Convert.ToHexString(SHA256.HashData(source)).ToLowerInvariant();
  var cache = GameCache.Open(file);
  if (cache.Platform != CachePlatform.MCC || cache.Version != CacheVersion.Halo3Retail) throw new InvalidDataException("MCC Halo 3 map required");
  using var stream = cache.OpenCacheRead();
  void Pin(Type type, params (string name, uint offset)[] expected) {
    var found = TagStructure.GetTagFieldEnumerable(type, cache.Version, cache.Platform).ToDictionary(i => i.Name, i => i.Offset);
    foreach (var (name, offset) in expected) {
      if (!found.TryGetValue(name, out var actual)) throw new InvalidDataException($"{type.Name}.{name} missing");
      if (actual != offset) throw new InvalidDataException($"{type.Name}.{name} at 0x{actual:X}, halo3.dll reads 0x{offset:X}");
    }
  }
  Type Field(Type owner, string name) => owner.GetField(name, Fields)?.FieldType ?? throw new MissingMemberException(owner.FullName, name);
  Type Element(Type list) => list.IsGenericType ? list.GetGenericArguments()[0] : throw new InvalidDataException(list.Name + " is not a block");
  var physicsTypes = Field(typeof(Vehicle), "PhysicsTypes");
  var jeepType = Element(Field(physicsTypes, "HumanJeep"));
  var steeringType = Field(jeepType, "Steering");
  var turningType = Field(jeepType, "Turning");
  var havokType = Field(typeof(Vehicle), "HavokVehiclePhysics");
  var suspensionType = Element(Field(typeof(ModelAnimationGraph), "VehicleSuspension"));
  var screenType = Element(Field(typeof(ModelAnimationGraph), "BlendScreens"));
  Pin(typeof(Vehicle), ("PhysicsTypes", 0x2C0), ("HavokVehiclePhysics", 0x338));
  Pin(physicsTypes, ("HumanJeep", 0x0C));
  Pin(jeepType, ("Steering", 0x0), ("Turning", 0x8), ("Engine", 0x14), ("WheelCircumference", 0x38));
  Pin(steeringType, ("OverdampenCuspAngle", 0x0), ("OverdampenExponent", 0x4));
  Pin(turningType, ("MaximumLeftTurn", 0x0), ("MaximumRightTurn", 0x4), ("TurnRate", 0x8));
  Pin(typeof(ModelAnimationGraph), ("SkeletonNodes", 0x14), ("BlendScreens", 0x38), ("Animations", 0x50), ("Modes", 0x5C), ("VehicleSuspension", 0x68));
  Pin(suspensionType, ("Label", 0x0), ("GraphIndex", 0x4), ("Animation", 0x6), ("MarkerName", 0x8), ("MassPointOffset", 0xC), ("FullExtensionGroundDepth", 0x10),
    ("FullCompressionGroundDepth", 0x14), ("RegionName", 0x18), ("DestroyedMassPointOffset", 0x1C), ("DestroyedFullExtensionGroundDepth", 0x20), ("DestroyedFullCompressionGroundDepth", 0x24));
  Pin(screenType, ("Label", 0x0), ("RightYawPerFrame", 0x4), ("LeftYawPerFrame", 0x8), ("RightFrameCount", 0xC), ("LeftFrameCount", 0xE),
    ("DownPitchPerFrame", 0x10), ("UpPitchPerFrame", 0x14), ("DownPitchFrameCount", 0x18), ("UpPitchFrameCount", 0x1A));
  var havokFlagsField = TagStructure.GetTagFieldEnumerable(havokType, cache.Version, cache.Platform).Single(i => i.Offset == 0);
  string Name(StringId id) => id == StringId.Invalid ? null : cache.StringTable.GetString(id);
  static float Radians(object angle) => angle is Angle a ? a.Radians : throw new InvalidDataException("angle " + angle?.GetType().Name);
  static object Stored(float value) => new { value, bits = "0x" + BitConverter.SingleToInt32Bits(value).ToString("X8") };
  var physicsNames = TagStructure.GetTagFieldEnumerable(physicsTypes, cache.Version, cache.Platform).OrderBy(i => i.Offset).Select(i => i.Name).ToArray();
  var graphs = new SortedDictionary<int, object>();
  object Graph(CachedTag tag) {
    var graph = cache.Deserialize<ModelAnimationGraph>(stream, tag);
    var skeleton = Items(graph.SkeletonNodes).Select(n => new { Name = Name((StringId)Member(n, "Name")), ParentNodeIndex = Convert.ToInt32(Member(n, "ParentNodeIndex")) }).ToArray();
    var animations = graph.Animations ?? new();
    // Overlay entries of every mode/class/type. The vehicle hooks resolve labels in mode 'current'.
    var modes = Items(graph.Modes).Select(m => new {
      label = Name((StringId)Member(m, "Name")),
      classes = Items(Member(m, "WeaponClass")).Select(c => new {
        label = Name((StringId)Member(c, "Label")),
        types = Items(Member(c, "WeaponType")).Select(t => {
          var set = Member(t, "Set");
          object Entries(string list) => Items(Member(set, list)).Select(e => new { label = Name((StringId)Member(e, "Label")),
            graphIndex = Convert.ToInt32(Member(e, "GraphIndex")), animation = Convert.ToInt32(Member(e, "Animation")) }).ToArray();
          return new { label = Name((StringId)Member(t, "Label")), overlays = Entries("Overlays"), actions = Entries("Actions") };
        }).ToArray() }).ToArray() }).ToArray();
    var suspension = Items(graph.VehicleSuspension).Select(s => new {
      label = Name((StringId)Member(s, "Label")), graphIndex = Convert.ToInt32(Member(s, "GraphIndex")), animation = Convert.ToInt32(Member(s, "Animation")),
      marker = Name((StringId)Member(s, "MarkerName")), massPointOffset = (float)Member(s, "MassPointOffset"),
      fullExtensionGroundDepth = (float)Member(s, "FullExtensionGroundDepth"), fullCompressionGroundDepth = (float)Member(s, "FullCompressionGroundDepth"),
      region = Name((StringId)Member(s, "RegionName")), destroyedMassPointOffset = (float)Member(s, "DestroyedMassPointOffset"),
      destroyedFullExtensionGroundDepth = (float)Member(s, "DestroyedFullExtensionGroundDepth"), destroyedFullCompressionGroundDepth = (float)Member(s, "DestroyedFullCompressionGroundDepth") }).ToArray();
    // Overlay and suspension animations local to this graph (graph index -1) are decoded.
    var wanted = new SortedSet<int>(modes.SelectMany(m => m.classes).SelectMany(c => c.types).SelectMany(t => ((IEnumerable<dynamic>)t.overlays))
      .Where(e => e.graphIndex == -1 && e.animation >= 0).Select(e => (int)e.animation)
      .Concat(suspension.Where(s => s.graphIndex == -1 && s.animation >= 0).Select(s => s.animation)));
    var resources = new SortedDictionary<int, object>();
    var resourceErrors = new SortedDictionary<int, string>();
    foreach (var i in wanted) {
      if (i >= animations.Count) throw new InvalidDataException(tag.Name + " animation index out of range: " + i);
      var a = animations[i]; var name = Name(a.Name);
      var d = a.AnimationData ?? throw new InvalidDataException("Animation without data: " + name);
      var resource = cache.ResourceCache.GetModelAnimationTagResource(graph.ResourceGroups[d.ResourceGroupIndex].ResourceReference);
      // Some overlays live in resources this map does not carry; the asset build decides whether one is needed.
      if (resource == null) { resourceErrors[i] = "animation resource is not readable from this map: " + name; continue; }
      var member = resource.GroupMembers[d.ResourceGroupMemberIndex];
      var data = member.AnimationData?.Data ?? [];
      if (d.NodeCount != skeleton.Length || member.NodeCount != d.NodeCount || member.FrameCount != d.FrameCount) throw new InvalidDataException("Animation/graph topology mismatch: " + name);
      using var ms = new MemoryStream(data);
      using var reader = new EndianReader(ms, cache.Endianness);
      var decoded = new AnimationResourceData(d.FrameCount, d.NodeCount, d.NodeListChecksum, (TagTool.Animations.FrameInfoType)d.FrameInfoType,
        member.PackedDataSizes.StaticNodeFlags, member.PackedDataSizes.AnimatedNodeFlags, member.PackedDataSizes.StaticDataSize);
      if (!decoded.Read(reader) || reader.Position != data.Length) throw new InvalidDataException("Animation resource parse did not consume member: " + name);
      resources[i] = new {
        schema = "installed-animation-decoded/v1", name, index = i, animationType = d.AnimationType.ToString(), frameInfoType = d.FrameInfoType.ToString(),
        frames = d.FrameCount, nodes = d.NodeCount, nodeListChecksum = d.NodeListChecksum,
        staticFlags = new { rotation = Bits(decoded.StaticRotatedNodeFlags, d.NodeCount), translation = Bits(decoded.StaticTranslatedNodeFlags, d.NodeCount), scale = Bits(decoded.StaticScaledNodeFlags, d.NodeCount) },
        animatedFlags = new { rotation = Bits(decoded.AnimatedRotatedNodeFlags, d.NodeCount), translation = Bits(decoded.AnimatedTranslatedNodeFlags, d.NodeCount), scale = Bits(decoded.AnimatedScaledNodeFlags, d.NodeCount) },
        staticData = decoded.Static_Data, animationData = decoded.Animation_Data, movementData = decoded.Movement_Data,
        rawSha256 = Convert.ToHexString(SHA256.HashData(data)).ToLowerInvariant() };
    }
    return new {
      name = tag.Name, parent = graph.ParentAnimationGraph?.Index, SkeletonNodes = skeleton,
      BlendScreens = Items(graph.BlendScreens).Select(s => new { Label = Name((StringId)Member(s, "Label")),
        RightYawPerFrame = new { radians = Radians(Member(s, "RightYawPerFrame")) }, LeftYawPerFrame = new { radians = Radians(Member(s, "LeftYawPerFrame")) },
        RightFrameCount = Convert.ToInt32(Member(s, "RightFrameCount")), LeftFrameCount = Convert.ToInt32(Member(s, "LeftFrameCount")),
        DownPitchPerFrame = new { radians = Radians(Member(s, "DownPitchPerFrame")) }, UpPitchPerFrame = new { radians = Radians(Member(s, "UpPitchPerFrame")) },
        DownPitchFrameCount = Convert.ToInt32(Member(s, "DownPitchFrameCount")), UpPitchFrameCount = Convert.ToInt32(Member(s, "UpPitchFrameCount")) }).ToArray(),
      Animations = animations.Select(a => new { Name = Name(a.Name), AnimationData = a.AnimationData == null ? null : new {
        FrameCount = (int)a.AnimationData.FrameCount, NodeCount = (int)a.AnimationData.NodeCount, BlendScreen = Convert.ToInt32(a.AnimationData.BlendScreen),
        AnimationType = a.AnimationData.AnimationType.ToString(), FrameInfoType = a.AnimationData.FrameInfoType.ToString() } }).ToArray(),
      modes, suspension, resources, resourceErrors };
  }
  var vehicles = new SortedDictionary<int, object>();
  foreach (var tag in cache.TagCache.NonNull().Where(t => t.Group.Tag.ToString() == "vehi")) {
    var v = cache.Deserialize<Vehicle>(stream, tag);
    var types = Member(v, "PhysicsTypes");
    // 0x180396D84: index of the first non-empty physics type block (11 when none).
    int physicsType = Array.FindIndex(physicsNames, n => Member(types, n) is System.Collections.ICollection { Count: > 0 });
    object jeep = null;
    if (physicsType == 1) {
      var j = ((System.Collections.IList)Member(types, "HumanJeep"))[0];
      var steering = Member(j, "Steering"); var turning = Member(j, "Turning"); var engine = Member(j, "Engine");
      jeep = new {
        // Angle fields are the stored radians (TagTool Angle.Radians), like the plain floats beside them.
        steering = new { overdampenCuspAngle = Stored(Radians(Member(steering, "OverdampenCuspAngle"))), overdampenExponent = Stored((float)Member(steering, "OverdampenExponent")) },
        turning = new { maximumLeftTurn = Stored((float)Member(turning, "MaximumLeftTurn")), maximumRightTurn = Stored((float)Member(turning, "MaximumRightTurn")), turnRate = Stored((float)Member(turning, "TurnRate")) },
        wheelCircumference = Stored((float)Member(j, "WheelCircumference")),
        gearRatios = Items(Member(engine, "Gears")).Select(g => (float)Member(g, "GearRatio")).ToArray() };
    }
    int? graphIndex = null, renderIndex = null, modelIndex = null;
    if (Member(v, "Model") is CachedTag modelTag) {
      modelIndex = modelTag.Index;
      var model = cache.Deserialize<Model>(stream, modelTag);
      renderIndex = model.RenderModel?.Index;
      if (model.Animation is CachedTag graphTag) {
        graphIndex = graphTag.Index;
        if (!graphs.ContainsKey(graphTag.Index)) graphs[graphTag.Index] = Graph(graphTag);
      }
    }
    vehicles[tag.Index] = new {
      name = tag.Name, physicsType = physicsType < 0 ? 11 : physicsType, physicsTypeName = physicsType < 0 ? null : physicsNames[physicsType],
      havokVehiclePhysicsFlags = FlagsValue(Member(Member(v, "HavokVehiclePhysics"), havokFlagsField.Name)),
      modelTagId = modelIndex, renderModelTagId = renderIndex, graphTagId = graphIndex, humanJeep = jeep };
  }
  var output = Path.Combine(outputDir, $"vehicle-motion-{Path.GetFileNameWithoutExtension(file)}.json");
  File.WriteAllText(output, Newtonsoft.Json.JsonConvert.SerializeObject(new { schema = "halo3-vehicle-motion-source/v1", mapSha256 = hash, map = Path.GetFileNameWithoutExtension(file), physicsTypes = physicsNames, vehicles, graphs }));
  Console.WriteLine($"{Path.GetFileName(file)} {hash[..12]}: {vehicles.Count} vehicles, {graphs.Count} graphs");
}
