using System.Security.Cryptography;
using Newtonsoft.Json;
using TagTool.Cache;
using TagTool.Common;
using TagTool.Tags.Definitions;

// Exports the authored collision and character physics that NativePhysics
// restores into halo3.dll. Every block is the installed map's own tag data;
// nothing is tuned, merged, or inferred here. Unsupported layouts fail loudly.
if (args.FirstOrDefault() == "--animation-resources") return AnimationResources.Export(args);
if (args.Length != 2) { Console.Error.WriteLine("Usage: NativeWorldExporter MAP_FILE OUTPUT_DIRECTORY"); return 2; }
var mapPath = Path.GetFullPath(args[0]);
var output = Path.GetFullPath(args[1]);
string mapSha256;
using (var input = File.OpenRead(mapPath)) mapSha256 = Convert.ToHexString(SHA256.HashData(input)).ToLowerInvariant();
var decoderSha256 = Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(typeof(GameCache).Assembly.Location))).ToLowerInvariant();

var cache = GameCache.Open(mapPath);
using var stream = cache.OpenCacheRead();
var settings = new JsonSerializerSettings {
    ReferenceLoopHandling = ReferenceLoopHandling.Ignore,
    Converters = { new EnumValueConverter(), new CachedTagConverter(), new StringIdConverter(cache), new AngleConverter(), new NonFiniteSingleConverter() },
    Error = (_, e) => e.ErrorContext.Handled = e.ErrorContext.Member is string,
};
// The packaged PHMO registry was decoded with plain-text string IDs and
// decimal-string platform pointers; keep that encoding for physics models.
var physicsSettings = new JsonSerializerSettings {
    ReferenceLoopHandling = settings.ReferenceLoopHandling, Error = settings.Error,
    Converters = { new EnumValueConverter(), new CachedTagConverter(), new StringIdConverter(cache, textOnly: true), new PlatformValueConverter(), new AngleConverter(), new NonFiniteSingleConverter() },
};
object TagRef(CachedTag? tag) => tag == null ? null! : new { index = tag.Index, name = tag.Name, group = tag.Group.Tag.ToString() };

Directory.CreateDirectory(output);
var physicsDirectory = Path.Combine(output, "authored-physics");
Directory.CreateDirectory(physicsDirectory);
object Write(string directory, string file, object value, JsonSerializerSettings? encoding = null) {
    var bytes = System.Text.Encoding.UTF8.GetBytes(JsonConvert.SerializeObject(value, encoding ?? settings));
    File.WriteAllBytes(Path.Combine(directory, file), bytes);
    return new { file, bytes = bytes.LongLength, sha256 = Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant() };
}

var scenarioTag = cache.TagCache.NonNull().Single(t => t.Group.Tag.ToString() == "scnr");
var scenario = cache.Deserialize<Scenario>(stream, scenarioTag);
var globalsTag = cache.TagCache.NonNull().Single(t => t.Group.Tag.ToString() == "matg");
var globals = cache.Deserialize<Globals>(stream, globalsTag);

// NativeCollisionAssets restores exactly one small structure BSP. Refuse the
// map instead of exporting a partial world that would collide differently.
if (scenario.StructureBsps.Count != 1) throw new NotSupportedException($"{scenario.StructureBsps.Count} structure BSPs; one is required.");
var bspTag = scenario.StructureBsps[0].StructureBsp ?? throw new InvalidDataException("Scenario BSP reference missing.");
var bsp = cache.Deserialize<ScenarioStructureBsp>(stream, bspTag);
var resource = cache.ResourceCache.GetStructureBspTagResources(bsp.CollisionBspResource) ?? throw new InvalidDataException("Collision BSP resource unavailable.");
if (resource.CollisionBsps.Count != 1 || resource.LargeCollisionBsps.Count != 0) throw new NotSupportedException("Only a single small collision BSP is supported.");
if (bsp.Physics.CollisionMoppCodes.Count != 1) throw new NotSupportedException("A single structure MOPP is required.");

var bipeds = new List<object>();
var physicsModels = new Dictionary<int, CachedTag>();
foreach (var tag in cache.TagCache.NonNull().Where(t => t.Group.Tag.ToString() == "bipd")) {
    var biped = cache.Deserialize<Biped>(stream, tag);
    CachedTag? physics = null;
    if (biped.Model != null) {
        physics = cache.Deserialize<Model>(stream, biped.Model).PhysicsModel;
        if (physics != null) physicsModels[physics.Index] = physics;
    }
    bipeds.Add(new {
        tag = TagRef(tag), model = TagRef(biped.Model), physicsModel = TagRef(physics), flags = biped.PhysicsFlags,
        heightStanding = biped.HeightStanding, heightCrouching = biped.HeightCrouching, radius = biped.Radius, mass = biped.Mass,
        jumpVelocity = biped.JumpVelocity, livingGlobalMaterialIndex = biped.LivingGlobalMaterialIndex,
        deadGlobalMaterialIndex = biped.DeadGlobalMaterialIndex, pills = biped.PillShapes, ground = biped.BipedGroundPhysics,
    });
}

var entries = new List<object>();
foreach (var tag in physicsModels.Values.OrderBy(t => t.Index)) {
    var written = (dynamic)Write(physicsDirectory, $"{tag.Index}-physics-model.json", cache.Deserialize<PhysicsModel>(stream, tag), physicsSettings);
    entries.Add(new { tagIndex = tag.Index, tagName = tag.Name, group = "phmo", role = "physics-model", file = (string)written.file, bytes = (long)written.bytes, sha256 = (string)written.sha256 });
}
Write(physicsDirectory, "manifest.json", new {
    schema = "authored-physics-models/v1", mapSha256, sourceMap = mapPath, decoderSha256, entries, failures = Array.Empty<object>(),
    limitations = new[] { "Biped physics models only; other object physics are not exported by this tool." },
});

Write(output, "manifest.json", new {
    schema = "native-character-contact-assets/v1", source = mapPath, mapSha256,
    scenario = new { index = scenarioTag.Index, name = scenarioTag.Name, group = "scnr" },
    scenarioPhysics = Write(output, "scenario-physics.json", new { softSurfaces = scenario.SoftSurfaces, structureBsps = scenario.StructureBsps }),
    characterMaterials = Write(output, "character-materials.json", new { tag = TagRef(globalsTag), materials = globals.Materials }),
    bsps = new[] { new {
        index = 0, tag = TagRef(bspTag),
        resource = Write(output, "bsp-0-collision.json", resource),
        instances = Write(output, "bsp-0-instances.json", bsp.InstancedGeometryInstances),
        materials = Write(output, "bsp-0-materials.json", bsp.CollisionMaterials),
        physics = Write(output, "bsp-0-physics.json", bsp.Physics),
    } },
    bipeds, decoderSha256,
    scope = "Structure BSP, instanced geometry, global materials, soft surfaces and biped physics models from the installed map.",
});
Console.WriteLine($"{Path.GetFileName(mapPath)}: {resource.InstancedGeometry.Count} instance definitions, {bipeds.Count} bipeds, {entries.Count} biped physics models");
return 0;

sealed class EnumValueConverter : JsonConverter {
    public override bool CanConvert(Type type) => type.IsEnum;
    public override bool CanRead => false;
    public override object ReadJson(JsonReader reader, Type type, object? existing, JsonSerializer serializer) => throw new NotSupportedException();
    public override void WriteJson(JsonWriter writer, object? value, JsonSerializer serializer) {
        writer.WriteStartObject();
        writer.WritePropertyName("name"); writer.WriteValue(value!.ToString());
        writer.WritePropertyName("value"); writer.WriteValue(Convert.ToInt64(value));
        writer.WriteEndObject();
    }
}
sealed class CachedTagConverter : JsonConverter {
    public override bool CanConvert(Type type) => typeof(CachedTag).IsAssignableFrom(type);
    public override bool CanRead => false;
    public override object ReadJson(JsonReader reader, Type type, object? existing, JsonSerializer serializer) => throw new NotSupportedException();
    public override void WriteJson(JsonWriter writer, object? value, JsonSerializer serializer) {
        var tag = (CachedTag)value!;
        writer.WriteStartObject();
        writer.WritePropertyName("index"); writer.WriteValue(tag.Index);
        writer.WritePropertyName("name"); writer.WriteValue(tag.Name);
        writer.WritePropertyName("group"); writer.WriteValue(tag.Group.Tag.ToString());
        writer.WriteEndObject();
    }
}
sealed class StringIdConverter(GameCache cache, bool textOnly = false) : JsonConverter {
    public override bool CanConvert(Type type) => type == typeof(StringId);
    public override bool CanRead => false;
    public override object ReadJson(JsonReader reader, Type type, object? existing, JsonSerializer serializer) => throw new NotSupportedException();
    public override void WriteJson(JsonWriter writer, object? value, JsonSerializer serializer) {
        var id = (StringId)value!;
        var text = id == StringId.Invalid ? "invalid" : cache.StringTable.GetString(id);
        if (textOnly) { writer.WriteValue(text); return; }
        writer.WriteStartObject();
        writer.WritePropertyName("value"); writer.WriteValue(id.Value);
        writer.WritePropertyName("text"); writer.WriteValue(text);
        writer.WriteEndObject();
    }
}
// Authored NaN/Infinity keep their exact bit pattern instead of a lossy string.
sealed class NonFiniteSingleConverter : JsonConverter {
    public override bool CanConvert(Type type) => type == typeof(float);
    public override bool CanRead => false;
    public override object ReadJson(JsonReader reader, Type type, object? existing, JsonSerializer serializer) => throw new NotSupportedException();
    public override void WriteJson(JsonWriter writer, object? value, JsonSerializer serializer) {
        var number = (float)value!;
        if (float.IsFinite(number)) { writer.WriteValue(number); return; }
        writer.WriteStartObject();
        writer.WritePropertyName("nonfinite"); writer.WriteValue(float.IsNaN(number) ? "NaN" : number > 0 ? "Infinity" : "-Infinity");
        writer.WritePropertyName("bits"); writer.WriteValue(BitConverter.SingleToUInt32Bits(number));
        writer.WriteEndObject();
    }
}
sealed class AngleConverter : JsonConverter {
    public override bool CanConvert(Type type) => type == typeof(Angle);
    public override bool CanRead => false;
    public override object ReadJson(JsonReader reader, Type type, object? existing, JsonSerializer serializer) => throw new NotSupportedException();
    public override void WriteJson(JsonWriter writer, object? value, JsonSerializer serializer) {
        writer.WriteStartObject();
        writer.WritePropertyName("radians"); writer.WriteValue(((Angle)value!).Radians);
        writer.WriteEndObject();
    }
}
sealed class PlatformValueConverter : JsonConverter {
    public override bool CanConvert(Type type) => type.Name is "PlatformUnsignedValue" or "PlatformSignedValue";
    public override bool CanRead => false;
    public override object ReadJson(JsonReader reader, Type type, object? existing, JsonSerializer serializer) => throw new NotSupportedException();
    public override void WriteJson(JsonWriter writer, object? value, JsonSerializer serializer) {
        var type = value!.GetType();
        var raw = (object?)type.GetField("Value")?.GetValue(value) ?? type.GetProperty("Value")?.GetValue(value);
        writer.WriteStartObject();
        writer.WritePropertyName("Value"); writer.WriteValue(Convert.ToString(raw, System.Globalization.CultureInfo.InvariantCulture));
        writer.WriteEndObject();
    }
}
