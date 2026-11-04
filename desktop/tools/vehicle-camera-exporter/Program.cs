// Native third-person (following) camera inputs per installed map, read with TagTool.
// halo3.dll (b209d845) path, see desktop/web/slice/native-following-camera.js:
//  - 0x180355898 unit_get_camera_info: seated -> vehicle seat (unit def +0x258, element 0xD4)
//    unit camera at seat +0x68; otherwise the unit's own camera at unit def +0x110.
//  - 0x1802146C0 camera track: unit camera +0x18 tracks block (tag reference, datum +0xC), trak +0x04
//    control points (0x1C: position +0x0, orientation +0xC); fallback globals (matg +0x3F8) camera
//    element +0x0 track reference.
//  - 0x180214B28 camera acceleration: unit camera +0x30, axes +0x0/+0x18/+0x30 (K, scale, power,
//    maximum, axial, perpendicular), maximum camera velocity +0x48.
//  - 0x180345004/0x18015F178 focus of a third-person driver seat: the havok component's root rigid
//    body centre of mass (phmo rigid body element 0xC0: node +0x0, region +0x2, permutation +0x4,
//    mass +0x60, centre of mass +0x70). 0x180166218 groups the active region permutations' bodies
//    into one havok body per node (0x180166650); region names bind them to the model variant.
//  - 0x180213FAC/0x180396D84/0x180396E70: physics type = first non-empty block at vehicle +0x2C0;
//    type 3 (alien scout, +0x2E4) flags byte +0x29 bit 0 keeps the camera yaw on the vehicle heading.
//  - 0x180216EE8: globals camera element +0x98 / +0x9C = following / first-person transition seconds.
// Fields are found by name and their tag offsets pinned, so a TagTool layout change fails loudly.
using System.Reflection;
using System.Security.Cryptography;
using System.Text.Json;
using TagTool.Cache;
using TagTool.Common;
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
  var seatType = Element(Field(typeof(Unit), "Seats"));
  var cameraType = Field(typeof(Unit), "UnitCamera");
  var accelerationType = Element(Field(cameraType, "CameraAcceleration"));
  var axisType = Field(accelerationType, "VelocityI");
  var pointType = Element(Field(typeof(CameraTrack), "ControlPoints"));
  var physicsTypes = Field(typeof(Vehicle), "PhysicsTypes");
  var alienScoutType = Element(Field(physicsTypes, "AlienScout"));
  var rigidBodyType = Element(Field(typeof(PhysicsModel), "RigidBodies"));
  var globalsCameraType = Element(Field(typeof(Globals), "Camera"));
  Pin(typeof(Unit), ("UnitCamera", 0x110), ("Seats", 0x258));
  Pin(seatType, ("Flags", 0x0), ("UnitCamera", 0x68), ("RuntimeInvisibleSeatRegionIndex", 0xD0));
  Pin(cameraType, ("CameraFlags", 0x0), ("CameraMarkerName", 0x4), ("CameraSubmergedMarker", 0x8), ("PitchAutoLevel", 0xC), ("PitchRange", 0x10), ("CameraTracks", 0x18), ("CameraAcceleration", 0x30));
  Pin(accelerationType, ("VelocityI", 0x0), ("VelocityJ", 0x18), ("VelocityK", 0x30), ("MaximumCameraVelocity", 0x48));
  Pin(axisType, ("K", 0x0), ("Scale", 0x4), ("Power", 0x8), ("Maximum", 0xC), ("CameraScaleAxial", 0x10), ("CameraScalePerpendicular", 0x14));
  Pin(typeof(CameraTrack), ("ControlPoints", 0x4));
  Pin(pointType, ("Position", 0x0), ("Orientation", 0xC));
  Pin(typeof(Vehicle), ("PhysicsTypes", 0x2C0));
  Pin(physicsTypes, ("AlienScout", 0x24));
  Pin(alienScoutType, ("Flags", 0x29));
  Pin(rigidBodyType, ("Node", 0x0), ("Region", 0x2), ("Permutation", 0x4), ("MotionType", 0x1A), ("Mass", 0x60), ("CenterOfMass", 0x70), ("RuntimeFlags", 0xBE));
  Pin(typeof(Globals), ("Camera", 0x3F8));
  string Name(StringId id) => id == StringId.Invalid ? null : cache.StringTable.GetString(id);
  static float[] Vector(object v) => v switch {
    RealVector3d r => [r.I, r.J, r.K], RealPoint3d p => [p.X, p.Y, p.Z],
    RealQuaternion q => [q.I, q.J, q.K, q.W], _ => throw new InvalidDataException("vector " + v?.GetType().Name) };
  static float Radians(object angle) => angle is Angle a ? a.Radians : throw new InvalidDataException("angle " + angle?.GetType().Name);
  static float[] Range(object bounds) => [Radians(Member(bounds, "Lower")), Radians(Member(bounds, "Upper"))];
  var tracks = new SortedDictionary<int, object>();
  int? Track(CachedTag tag) {
    if (tag == null) return null;
    if (!tracks.ContainsKey(tag.Index)) {
      var track = cache.Deserialize<CameraTrack>(stream, tag);
      var points = ((System.Collections.IEnumerable)Member(track, "ControlPoints")).Cast<object>()
        .Select(p => new { position = Vector(Member(p, "Position")), orientation = Vector(Member(p, "Orientation")) }).ToArray();
      tracks[tag.Index] = new { name = tag.Name, flags = Convert.ToInt32(Member(track, "Flags")), points };
    }
    return tag.Index;
  }
  object Axis(object a) => new { k = (float)Member(a, "K"), scale = (float)Member(a, "Scale"), power = (float)Member(a, "Power"), maximum = (float)Member(a, "Maximum"),
    axial = (float)Member(a, "CameraScaleAxial"), perpendicular = (float)Member(a, "CameraScalePerpendicular") };
  object Camera(object c) => new {
    flags = Convert.ToInt32(Member(c, "CameraFlags")),
    marker = Name((StringId)Member(c, "CameraMarkerName")), submergedMarker = Name((StringId)Member(c, "CameraSubmergedMarker")),
    pitchAutoLevel = Radians(Member(c, "PitchAutoLevel")), pitchRange = Range(Member(c, "PitchRange")),
    tracks = ((System.Collections.IEnumerable)Member(c, "CameraTracks") ?? Array.Empty<object>()).Cast<object>().Select(t => Track(Member(t, "Track") as CachedTag)).ToArray(),
    acceleration = ((System.Collections.IEnumerable)Member(c, "CameraAcceleration") ?? Array.Empty<object>()).Cast<object>().Select(a => new {
      axes = new[] { Axis(Member(a, "VelocityI")), Axis(Member(a, "VelocityJ")), Axis(Member(a, "VelocityK")) },
      maximumVelocity = (float)Member(a, "MaximumCameraVelocity") }).ToArray() };
  var physicsNames = TagStructure.GetTagFieldEnumerable(physicsTypes, cache.Version, cache.Platform).OrderBy(i => i.Offset).Select(i => i.Name).ToArray();
  var vehicles = new SortedDictionary<int, object>();
  foreach (var tag in cache.TagCache.NonNull().Where(t => t.Group.Tag.ToString() == "vehi")) {
    var v = cache.Deserialize<Vehicle>(stream, tag);
    var types = Member(v, "PhysicsTypes");
    // 0x180396D84: index of the first non-empty physics type block (11 when none).
    int physicsType = Array.FindIndex(physicsNames, n => Member(types, n) is System.Collections.ICollection { Count: > 0 });
    var scout = physicsType == 3 ? ((System.Collections.IList)Member(types, "AlienScout"))[0] : null;
    object rigidBodies = null, physicsRegions = null;
    if (Member(v, "Model") is CachedTag modelTag) {
      var model = cache.Deserialize<Model>(stream, modelTag);
      if (Member(model, "PhysicsModel") is CachedTag physicsTag) {
        var physics = cache.Deserialize<PhysicsModel>(stream, physicsTag);
        rigidBodies = ((System.Collections.IEnumerable)Member(physics, "RigidBodies") ?? Array.Empty<object>()).Cast<object>().Select(b => new {
          node = Convert.ToInt32(Member(b, "Node")), region = Convert.ToInt32(Member(b, "Region")), permutation = Convert.ToInt32(Member(b, "Permutation")),
          motionType = Member(b, "MotionType").ToString(), motionTypeValue = Convert.ToInt32(Member(b, "MotionType")),
          centerOfMass = Vector(Member(b, "CenterOfMass")), mass = (float)Member(b, "Mass") }).ToArray();
        // Region/permutation names bind the physics bodies to the model variant's permutations.
        physicsRegions = ((System.Collections.IEnumerable)Member(physics, "Regions") ?? Array.Empty<object>()).Cast<object>().Select(r => new {
          name = Name((StringId)Member(r, "Name")),
          permutations = ((System.Collections.IEnumerable)Member(r, "Permutations") ?? Array.Empty<object>()).Cast<object>().Select(p => new {
            name = Name((StringId)Member(p, "Name")),
            rigidBodies = ((System.Collections.IEnumerable)Member(p, "RigidBodies") ?? Array.Empty<object>()).Cast<object>()
              .Select(i => Convert.ToInt32(i.GetType().GetFields(Fields)[0].GetValue(i))).ToArray() }).ToArray() }).ToArray();
      }
    }
    vehicles[tag.Index] = new {
      name = tag.Name, boundingOffset = Vector(Member(v, "BoundingOffset")), boundingRadius = (float)Member(v, "BoundingRadius"),
      unitCamera = Camera(Member(v, "UnitCamera")),
      seats = ((System.Collections.IEnumerable)Member(v, "Seats") ?? Array.Empty<object>()).Cast<object>().Select(s => new {
        flags = Member(s, "Flags").ToString(), flagsValue = Convert.ToInt64(Member(s, "Flags")), label = Name((StringId)Member(s, "Label")),
        marker = Name((StringId)Member(s, "MarkerName")), unitCamera = Camera(Member(s, "UnitCamera")) }).ToArray(),
      physicsType = physicsType < 0 ? 11 : physicsType, physicsTypeName = physicsType < 0 ? null : physicsNames[physicsType],
      alienScoutFlags = scout == null ? (int?)null : Convert.ToInt32(Member(scout, "Flags")),
      rigidBodies, physicsRegions };
  }
  var globalsTag = cache.TagCache.NonNull().First(t => t.Group.Tag.ToString() == "matg");
  var globals = cache.Deserialize<Globals>(stream, globalsTag);
  var cameraBlock = ((System.Collections.IList)Member(globals, "Camera"));
  object globalsCamera = null;
  if (cameraBlock?.Count > 0) {
    var element = cameraBlock[0];
    var fields = TagStructure.GetTagFieldEnumerable(globalsCameraType, cache.Version, cache.Platform).OrderBy(i => i.Offset).ToArray();
    var values = new SortedDictionary<string, object>();
    foreach (var info in fields) {
      var value = element.GetType().GetField(info.Name, Fields)?.GetValue(element);
      values[$"0x{info.Offset:X3} {info.Name}"] = value switch {
        CachedTag t => (object)new { tagIndex = t.Index, name = t.Name, track = t.Group.Tag.ToString() == "trak" ? Track(t) : null },
        float f => f, Angle a => a.Radians, int i => i, short s => s, _ => value?.ToString() };
    }
    globalsCamera = new { count = cameraBlock.Count, fields = values };
  }
  var output = Path.Combine(outputDir, $"vehicle-cameras-{Path.GetFileNameWithoutExtension(file)}.json");
  File.WriteAllText(output, JsonSerializer.Serialize(new { schema = "halo3-vehicle-cameras-source/v1", mapSha256 = hash, map = Path.GetFileNameWithoutExtension(file), physicsTypes = physicsNames, globalsCamera, vehicles, tracks },
    new JsonSerializerOptions { WriteIndented = false }));
  Console.WriteLine($"{Path.GetFileName(file)} {hash[..12]}: {vehicles.Count} vehicles, {tracks.Count} tracks");
}
