using System.Security.Cryptography;
using System.Text.Json;

// Source-preserving PHMO registry. It never infers runtime mode/material/filter
// from an authored flag and never drops an unsupported constraint from a model.
internal sealed class AuthoredPhysicsModels
{
    readonly string directory;
    readonly Dictionary<int,JsonElement> entries=new();
    readonly Dictionary<int,JsonElement> loaded=new();
    internal AuthoredPhysicsModels(string worldDirectory,string mapHash) {
        directory=Path.Combine(worldDirectory,"authored-physics");
        using var manifest=JsonDocument.Parse(File.ReadAllBytes(Path.Combine(directory,"manifest.json")));
        if(manifest.RootElement.GetProperty("schema").GetString()!="authored-physics-models/v1"||!manifest.RootElement.GetProperty("mapSha256").GetString()!.Equals(mapHash,StringComparison.OrdinalIgnoreCase)
            ||manifest.RootElement.GetProperty("failures").GetArrayLength()!=0)throw new InvalidDataException("Authored physics source identity mismatch");
        foreach(var row in manifest.RootElement.GetProperty("entries").EnumerateArray())
            if(row.GetProperty("group").GetString()=="phmo")entries.Add(row.GetProperty("tagIndex").GetInt32(),row.Clone());
    }
    internal JsonElement Load(int tag) {
        if(loaded.TryGetValue(tag,out var model))return model;
        if(!entries.TryGetValue(tag,out var entry))throw new InvalidDataException("Authored PHMO tag unavailable");
        string name=entry.GetProperty("file").GetString()!;
        if(Path.GetFileName(name)!=name)throw new InvalidDataException("Authored model path outside registry");
        byte[] bytes=File.ReadAllBytes(Path.Combine(directory,name));
        if(bytes.LongLength!=entry.GetProperty("bytes").GetInt64()||!Convert.ToHexString(SHA256.HashData(bytes)).Equals(entry.GetProperty("sha256").GetString(),StringComparison.OrdinalIgnoreCase))throw new InvalidDataException("Authored PHMO bytes changed");
        using var doc=JsonDocument.Parse(bytes);model=doc.RootElement.Clone();loaded.Add(tag,model);return model;
    }
    internal object Catalog()=>entries.Values.Select(e=>new {tagIndex=e.GetProperty("tagIndex").GetInt32(),tagName=e.GetProperty("tagName").GetString(),sha256=e.GetProperty("sha256").GetString()}).ToArray();
    internal object Describe(int tag)=>new {source=entries[tag],definition=Load(tag),
        capabilities=new {shapeTypes=new[]{"Sphere","Box","List","Pill","Polyhedron"},phantomOverlapConstruction=true,motorTypes=new[]{"Position","SpringDamper"},constraintConstruction=true,runtimeSelectionVerified=false},
        unsupported=new[]{"scaled constraint frames","unequal-radius pills","phantom game acceptance and power/trigger effects","motors other than position or spring-damper","runtime-selected mode/filter/material/motor enable state"}};
    internal (JsonElement Body,JsonElement Shape,JsonElement Source) Body(int tag,int index) {
        var model=Load(tag);var bodies=model.GetProperty("RigidBodies");
        if(index<0||index>=bodies.GetArrayLength())throw new InvalidDataException("Authored body index outside PHMO");
        var body=bodies[index];
        string type=body.GetProperty("ShapeType").GetProperty("name").GetString()!;
        int shapeIndex=body.GetProperty("ShapeIndex").GetInt32();var pills=model.GetProperty(NativeAuthoredShapes.ArrayName(type));
        if(shapeIndex<0||shapeIndex>=pills.GetArrayLength())throw new InvalidDataException("Authored shape index outside PHMO");
        var shape=pills[shapeIndex];
        if(type=="Pill"&&shape.GetProperty("BottomRadius").GetSingle()!=shape.GetProperty("TopRadius").GetSingle())
            throw new NotSupportedException("Authored pill radius binding is unsupported");
        return (body,shape,entries[tag]);
    }
    internal static float[] Vector(JsonElement v)=>new[]{"I","J","K"}.Select(a=>v.GetProperty(a).GetSingle()).ToArray();
}
