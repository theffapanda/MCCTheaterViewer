using System.Numerics;
using System.Security.Cryptography;
using System.Text.Json;
using Reclaimer.Blam.Common;
using Reclaimer.Blam.Halo3;
using Reclaimer.Geometry;
using Reclaimer.Utilities;

if (args.Length < 3 || args.Length > 4 || args.Length == 4 && args[3] != "--base-only")
    throw new ArgumentException("Usage: armor-mesh-exporter MAP_FILE MODEL_TAG OUTPUT_JSON [--base-only]");
var mapFile = Path.GetFullPath(args[0]);
var modelTag = args[1];
var outputFile = Path.GetFullPath(args[2]);
var baseOnly = args.Length == 4;
using var input = File.OpenRead(mapFile);
var mapHash = Convert.ToHexString(SHA256.HashData(input)).ToLowerInvariant();
var cache = CacheFactory.ReadCacheFile(mapFile);
var tag = cache.TagIndex.Single(t => t.ClassCode == "mode" && t.TagName == modelTag);
var render = tag.ReadMetadata<RenderModelTag>();
var model = ((IContentProvider<Reclaimer.Geometry.Model>)render).GetContent();
if (model.Bones.Count == 0 || model.Regions.Count == 0) throw new InvalidDataException("Character model has no bones or regions");

static string Encode<T>(T[] array) where T : struct {
    var bytes = new byte[Buffer.ByteLength(array)];
    Buffer.BlockCopy(array, 0, bytes, 0, bytes.Length);
    return Convert.ToBase64String(bytes);
}
static void Add2(float[] values, int offset, Vector2 value) { values[offset]=value.X; values[offset+1]=value.Y; }
static void Add3(float[] values, int offset, Vector3 value) { values[offset]=value.X; values[offset+1]=value.Y; values[offset+2]=value.Z; }
static void Add4(float[] values, int offset, Vector4 value) { values[offset]=value.X; values[offset+1]=value.Y; values[offset+2]=value.Z; values[offset+3]=value.W; }
static Vector3 Frame(Reclaimer.Geometry.IVector source) {
    var value = new Vector3(source.X,source.Y,source.Z);
    return value.LengthSquared()>1e-20f ? Vector3.Normalize(value) : Vector3.Zero;
}

var materials = model.EnumerateMaterials().Where(m => m is not null).DistinctBy(m => m.Id).ToArray();
var materialIndex = materials.Select((m,i) => (m.Id,i)).ToDictionary(x => x.Id,x => x.i);
var baseMeshIds = model.Regions.SelectMany(region => region.Permutations
    .Where(permutation => permutation.Name == "base").Take(1).SelectMany(permutation => permutation.MeshIndices)).ToHashSet();
if (baseOnly && baseMeshIds.Count == 0) throw new InvalidDataException("Model has no base region permutations");
var meshes = new object?[model.Meshes.Count];
for (var meshId=0; meshId<model.Meshes.Count; meshId++) {
    if (baseOnly && !baseMeshIds.Contains(meshId)) continue;
    var mesh = model.Meshes[meshId];
    if (mesh is null || mesh.VertexCount == 0) continue;
    var count=mesh.VertexCount;
    if (!mesh.VertexBuffer.HasPositions || !mesh.VertexBuffer.HasNormals || !mesh.VertexBuffer.HasTextureCoordinates || !mesh.VertexBuffer.HasTangents || !mesh.VertexBuffer.HasBinormals)
        throw new InvalidDataException($"Armor mesh {meshId} lacks an authored geometry stream");
    if (!mesh.VertexBuffer.HasBlendIndices && !mesh.BoneIndex.HasValue)
        throw new InvalidDataException($"Armor mesh {meshId} lacks skinning");
    var positions=new float[count*3];var normals=new float[count*3];var uvs=new float[count*2];
    var joints=new ushort[count*4];var weights=new float[count*4];var tangents=new float[count*3];var binormals=new float[count*3];
    var positionTransform=mesh.PositionBounds.CreateExpansionMatrix();
    var uvTransform=mesh.TextureBounds.CreateExpansionMatrix();
    var rawPositions=mesh.GetPositions()!.ToArray();var rawNormals=mesh.GetNormals()!.ToArray();var rawUvs=mesh.GetTexCoords()!.ToArray();
    var rawJoints=mesh.GetBlendIndices()?.ToArray();var rawWeights=mesh.GetBlendWeights()?.ToArray();
    for(var i=0;i<count;i++) {
        Add3(positions,i*3,Vector3.Transform(rawPositions[i],positionTransform));
        Add3(normals,i*3,Vector3.Normalize(rawNormals[i]));
        Add2(uvs,i*2,Vector2.Transform(rawUvs[i],uvTransform));
        Add3(tangents,i*3,Frame(mesh.VertexBuffer.TangentChannels[0][i]));
        Add3(binormals,i*3,Frame(mesh.VertexBuffer.BinormalChannels[0][i]));
        var indices=rawJoints?[i]??new Vector4(mesh.BoneIndex!.Value,0,0,0);
        var influences=rawWeights?[i]??new Vector4(1,0,0,0);
        var channels=new[]{indices.X,indices.Y,indices.Z,indices.W};
        for(var channel=0;channel<4;channel++) {
            var bone=channels[channel];
            if(!float.IsFinite(bone)||bone<0||bone>=model.Bones.Count||bone!=MathF.Truncate(bone))throw new InvalidDataException($"Armor mesh {meshId} has an invalid bone index");
            joints[i*4+channel]=(ushort)bone;
        }
        var total=influences.X+influences.Y+influences.Z+influences.W;
        Add4(weights,i*4,total>0?influences/total:new Vector4(1,0,0,0));
    }
    var triangles=new List<uint>();var groups=new List<object>();
    foreach(var segment in mesh.Segments){
        var indices=mesh.GetTriangleIndicies(segment).ToArray();
        if(indices.Length%3!=0||indices.Any(i=>i<0||i>=count))throw new InvalidDataException($"Armor mesh {meshId} has invalid triangles");
        var material=segment.Material is null?-1:materialIndex[segment.Material.Id];
        groups.Add(new{start=triangles.Count,count=indices.Length,material});
        triangles.AddRange(indices.Select(i=>(uint)i));
    }
    if(new[]{positions,normals,uvs,weights,tangents,binormals}.Any(values=>values.Any(v=>!float.IsFinite(v))))
        throw new InvalidDataException($"Armor mesh {meshId} contains non-finite vertices");
    meshes[meshId]=new {id=meshId,vertexCount=count,positions=Encode(positions),normals=Encode(normals),uvs=Encode(uvs),joints=Encode(joints),weights=Encode(weights),tangents=Encode(tangents),binormals=Encode(binormals),indices=Encode(triangles.ToArray()),groups};
}
var regions=model.Regions.Select(r=>new{name=r.Name,permutations=r.Permutations.Select(p=>new{name=p.Name,meshIds=p.MeshIndices.ToArray()}).ToArray()}).ToArray();
var bones=model.Bones.Select(b=>new{name=b.Name,parent=b.ParentIndex,position=new[]{b.Position.X,b.Position.Y,b.Position.Z},rotation=new[]{b.Rotation.X,b.Rotation.Y,b.Rotation.Z,b.Rotation.W},scale=new[]{1f,1f,1f}}).ToArray();
var markers=model.Markers.Select(marker=>new{name=marker.Name,instances=marker.Instances.Select(instance=>new{regionIndex=instance.RegionIndex,permutationIndex=instance.PermutationIndex,boneIndex=instance.BoneIndex,position=new[]{instance.Position.X,instance.Position.Y,instance.Position.Z},rotation=new[]{instance.Rotation.X,instance.Rotation.Y,instance.Rotation.Z,instance.Rotation.W}}).ToArray()}).ToArray();
var payload=new{schema="halo3-armor-meshes/v1",sourceMapHash=mapHash,sourceFile=Path.GetFileName(mapFile),tagIndex=tag.Id,tag=modelTag,boneNames=model.Bones.Select(b=>b.Name).ToArray(),bones,markers,materials=materials.Select(m=>new{name=m.Name,sourceTagId=m.Id}).ToArray(),meshes,regions};
Directory.CreateDirectory(Path.GetDirectoryName(outputFile)!);
using var output=File.Create(outputFile);
JsonSerializer.Serialize(output,payload);
Console.WriteLine($"Exported {meshes.Count(m=>m is not null)} meshes, {materials.Length} materials and {regions.Sum(r=>r.permutations.Length)} region permutations for {mapHash}");
