// SPDX-License-Identifier: GPL-3.0-or-later
// Read-only MCC Halo 3 authored bindings. Layout provenance: local Assembly
// Halo3MCC sbsp.xml and TagTool Scenario.StructureBspBlock (0x6c bytes).
using System.IO;
using Vector3 = Reclaimer.Geometry.Vectors.RealVector3;
using System.Security.Cryptography;
using System.Text.Json;
using Reclaimer.Blam.Common;
using Reclaimer.Blam.Halo3;
using Reclaimer.IO;
using Reclaimer.Geometry;
internal static class ReflectionAudit {
 public static void Export(string input,string output){
  var cache=CacheFactory.ReadCacheFile(input);if(!cache.Metadata.IsMcc||cache.CacheType<CacheType.MccHalo3U12)throw new InvalidDataException("MCC Halo 3 layout required");
  Directory.CreateDirectory(output);var scenario=cache.TagIndex.GetGlobalTag("scnr").ReadMetadata<ReflectionScenario>();
  if(scenario.Bsps.Count==0)throw new InvalidDataException("No BSP references decoded");var results=new List<object>();
  foreach(var binding in scenario.Bsps){
   if(!binding.Bsp.IsValid||binding.Bsp.Tag.ClassCode!="sbsp"||!binding.Cube.IsValid||binding.Cube.Tag.ClassCode!="bitm")throw new InvalidDataException("Invalid authored BSP/cubemap reference");
   var bsp=binding.Bsp.Tag.ReadMetadata<ReflectionBsp>();var bitmap=binding.Cube.Tag.ReadMetadata<BitmapTag>();var images=new List<object>();
   for(int i=0;i<bitmap.Bitmaps.Count;i++){
    var b=bitmap.Bitmaps[i];if(b.BitmapType.ToString()!="CubeMap")throw new InvalidDataException("Expected cubemap resource");
    if(bitmap.InterleavedResources.Count!=0)throw new InvalidDataException("Interleaved cubemap resource requires separate validation");
    if(b.BitmapFormat.ToString()!="DXT5")throw new InvalidDataException("Unvalidated cube format");int length=0;for(int mip=0;mip<=b.MipmapCount;mip++)length+=6*((Math.Max(1,b.Width>>mip)+3)/4)*((Math.Max(1,b.Height>>mip)+3)/4)*16;var raw=bitmap.Resources[i].ResourcePointer.ReadData(PageType.Auto,length);if(raw.Length!=length)throw new InvalidDataException("Incomplete cube resource");var name=$"cube-{binding.Cube.TagId}-{i}.bin";File.WriteAllBytes(Path.Combine(output,name),raw);
    images.Add(new{index=i,width=b.Width,height=b.Height,format=b.BitmapFormat.ToString(),curve=b.Curve.ToString(),mips=b.MipmapCount+1,resource=bitmap.Resources[i].ResourcePointer.ResourceIndex,file=name,bytes=raw.Length,sha256=Convert.ToHexString(SHA256.HashData(raw)).ToLowerInvariant()});
   }
   bool Valid(short i)=>i==-1||i>=0&&i<bitmap.Bitmaps.Count;
   foreach(var i in bsp.Instances)if(!Valid(i.Cube0)||!Valid(i.Cube1)||!float.IsFinite(i.Blend))throw new InvalidDataException("Invalid instance cube binding");
   var unresolvedClusterIndices=bsp.Clusters.SelectMany(c=>c.Probes).Where(p=>!Valid(p.Bitmap)).Select(p=>p.Bitmap).Distinct().ToArray();
   float[] V(Vector3 v)=>new[]{v.X,v.Y,v.Z};
   results.Add(new{bsp=binding.Bsp.Tag.TagName,cubeTag=binding.Cube.Tag.TagName,cubeTagId=binding.Cube.TagId,images,unresolvedClusterIndices,
    clusters=bsp.Clusters.Select((c,i)=>new{index=i,mesh=c.Mesh,probes=c.Probes.Select(p=>new{position=V(p.Position),scenarioIndex=p.Scenario,bitmapIndex=p.Bitmap})}),
    instances=bsp.Instances.Select((p,i)=>new{index=i,cube0=p.Cube0,cube1=p.Cube1,blend=p.Blend})});
  }
  using var map=File.OpenRead(input);File.WriteAllText(Path.Combine(output,"bindings.json"),JsonSerializer.Serialize(new{schema="mcc-reflection-audit/v1",mapSha256=Convert.ToHexString(SHA256.HashData(map)).ToLowerInvariant(),scope="Authored references and original raw resources; face/mip layout and runtime selections require native byte/draw matching",scenarioProbes=scenario.Probes.Select((p,i)=>new{index=i,position=new[]{p.Position.X,p.Position.Y,p.Position.Z},resolution=p.Resolution,unknown=p.Unknown}),bsps=results},new JsonSerializerOptions{WriteIndented=true}));
  var catalog=new List<object>();var errors=new List<object>();
  foreach(var tag in cache.TagIndex.Where(t=>t.ClassCode=="bitm"))try{
   var bitmap=tag.ReadMetadata<BitmapTag>();
   for(int i=0;i<bitmap.Bitmaps.Count;i++){
    var b=bitmap.Bitmaps[i];if(b.BitmapType.ToString()!="CubeMap")continue;
    var format=b.BitmapFormat.ToString();int blockBytes=format=="DXT5"?16:format=="DXT1"?8:0;
    if(blockBytes==0||bitmap.InterleavedResources.Count!=0){errors.Add(new{tag=tag.TagName,index=i,reason="Unvalidated cube format or interleaved resource",format});continue;}
    int length=0;for(int mip=0;mip<=b.MipmapCount;mip++)length+=6*((Math.Max(1,b.Width>>mip)+3)/4)*((Math.Max(1,b.Height>>mip)+3)/4)*blockBytes;
    var raw=bitmap.Resources[i].ResourcePointer.ReadData(PageType.Auto,length);if(raw.Length!=length)throw new InvalidDataException("Incomplete cube catalog resource");
    var file=$"catalog-cube-{tag.Id}-{i}.bin";File.WriteAllBytes(Path.Combine(output,file),raw);
    catalog.Add(new{tag=tag.TagName,tagId=tag.Id,index=i,width=b.Width,height=b.Height,mips=b.MipmapCount+1,format,curve=b.Curve.ToString(),file,bytes=raw.Length,sha256=Convert.ToHexString(SHA256.HashData(raw)).ToLowerInvariant()});
   }
  }catch(Exception e){errors.Add(new{tag=tag.TagName,reason=e.Message});}
  File.WriteAllText(Path.Combine(output,"cube-catalog.json"),JsonSerializer.Serialize(new{images=catalog,errors},new JsonSerializerOptions{WriteIndented=true}));
  var bspTag=cache.TagIndex.Single(t=>t.ClassCode=="sbsp");
  if(!ContentFactory.TryGetGeometryContent(bspTag,out var provider))throw new InvalidDataException("No BSP geometry");
  var scene=provider.GetContent();var warnings=new List<string>();var objects=ScenarioObjects.Append(cache,scene,warnings);var parts=new List<object>();int start=0;
  foreach(var placement in scene.EnumerateGroupHierarchy().SelectMany(g=>g.ChildObjects)){
   if(placement.Object is not Model model)continue;
   foreach(var permutation in model.Regions.SelectMany(r=>objects.Contains(placement)?r.Permutations.Where(p=>p.IsInstanced).Concat(r.Permutations.Where(p=>!p.IsInstanced).Take(1)):r.Permutations))
   foreach(var meshId in permutation.MeshIndices){
    var mesh=model.Meshes[meshId];if(mesh==null||mesh.VertexCount==0)continue;
    foreach(var segment in mesh.Segments){var count=mesh.GetTriangleIndicies(segment).Count();parts.Add(new{index=parts.Count,start,count,mesh=meshId,permutation=permutation.Name,instanced=permutation.IsInstanced,scenarioObject=objects.Contains(placement),materialTag=segment.Material?.Id,model=model.OriginalPath});start+=count;}
   }
  }
  File.WriteAllText(Path.Combine(output,"scene-part-provenance.json"),JsonSerializer.Serialize(new{parts,warnings},new JsonSerializerOptions{WriteIndented=true}));
 }
}
internal class ReflectionScenario{[Offset(24)]public BlockCollection<ReflectionScenarioBsp> Bsps{get;set;}=null!;[Offset(0x744)]public BlockCollection<ReflectionScenarioProbe> Probes{get;set;}=null!;}
[FixedSize(16)]internal class ReflectionScenarioProbe{[Offset(0)]public Vector3 Position{get;set;}[Offset(12)]public short Resolution{get;set;}[Offset(14)]public short Unknown{get;set;}}
[FixedSize(108)]internal class ReflectionScenarioBsp{[Offset(0)]public TagReference Bsp{get;set;}[Offset(72)]public TagReference Cube{get;set;}}
internal class ReflectionBsp{[Offset(0xc4)]public BlockCollection<ReflectionCluster> Clusters{get;set;}=null!;[Offset(0x1c0)]public BlockCollection<ReflectionInstance> Instances{get;set;}=null!;}
[FixedSize(0x118)]internal class ReflectionCluster{[Offset(0xd8)]public short Mesh{get;set;}[Offset(0x10c)]public BlockCollection<ReflectionProbe> Probes{get;set;}=null!;}
[FixedSize(0x10)]internal class ReflectionProbe{[Offset(0)]public Vector3 Position{get;set;}[Offset(12)]public short Scenario{get;set;}[Offset(14)]public short Bitmap{get;set;}}
[FixedSize(0x78)]internal class ReflectionInstance{[Offset(0x70)]public short Cube0{get;set;}[Offset(0x72)]public short Cube1{get;set;}[Offset(0x74)]public float Blend{get;set;}}
