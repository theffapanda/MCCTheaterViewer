// SPDX-License-Identifier: GPL-3.0-or-later
// World part binding stays limited to authored single-probe clusters (v1
// "clusters"). Objects need every bitmap the native 2b6bc8 pick can select:
// all structure-bsp Clusters[].ClusterCubemaps (+0x10c, bitmap @+0xe) of the
// scenario bsp cube bitmap (scenario bsps +0x48; 288304 reads +0x54 datum).
using System.IO;
using System.Security.Cryptography;
using Reclaimer.Blam.Common;
using Reclaimer.Blam.Halo3;
using Reclaimer.Geometry;
internal sealed class ReflectionAssets {
 private readonly Dictionary<int,int> clusterCubes=new();
 private readonly ReflectionBsp structure;
 private readonly List<object> cubes=new();
 private readonly SortedSet<int> pickable=new();
 private readonly List<object> unexportable=new();
 private object? defaultCube;
 // 288304 fallback (2883ab): rasterizer globals ([80a46968]+0x4c8) default
 // bitmaps block element 2 (stride 0x14, datum @+0x38), image 0 (8020537c edx=0):
 // shaders\default_bitmaps\bitmaps\default_dynamic_cube_map. Located by that
 // tag name; the rasg block offset itself is not decoded here.
 private static object? Cube(BitmapTag tag,int index,string file,string output){
  var b=tag.Bitmaps[index];if(b.BitmapType.ToString()!="CubeMap"||b.BitmapFormat.ToString()!="DXT5")return null;
  int length=0;var subresources=new List<object>();var order=new[]{0,2,1,3,4,5};
  for(int mip=0;mip<=b.MipmapCount;mip++){int width=Math.Max(1,b.Width>>mip),height=Math.Max(1,b.Height>>mip),size=((width+3)/4)*((height+3)/4)*16;for(int face=0;face<6;face++)subresources.Add(new{face,mip,offset=length+order[face]*size,length=size});length+=6*size;}
  var bytes=tag.Resources[index].ResourcePointer.ReadData(PageType.Auto,length);if(bytes.Length!=length)throw new InvalidDataException("Incomplete reflection texture");
  File.WriteAllBytes(Path.Combine(output,file),bytes);
  return new{file,width=b.Width,height=b.Height,mips=b.MipmapCount+1,format="BC3_SRGB",bytes=length,sha256=Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant(),subresources};
 }
 public ReflectionAssets(ICacheFile cache,IIndexItem bsp,string output){
  structure=bsp.ReadMetadata<ReflectionBsp>();
  if(!cache.Metadata.IsMcc||cache.CacheType<CacheType.MccHalo3U13)return;
  var scenario=cache.TagIndex.GetGlobalTag("scnr").ReadMetadata<ReflectionScenario>();
  var binding=scenario.Bsps.SingleOrDefault(b=>b.Bsp.TagId==bsp.Id);
  if(binding==null||!binding.Cube.IsValid)return;
  var fallback=cache.TagIndex.FirstOrDefault(x=>x.ClassCode=="bitm"&&x.TagName==@"shaders\default_bitmaps\bitmaps\default_dynamic_cube_map");
  if(fallback!=null){try{var tag=fallback.ReadMetadata<BitmapTag>();defaultCube=tag.Bitmaps.Count>0&&tag.InterleavedResources.Count==0?Cube(tag,0,"reflection-cube-default.bin",output):null;}catch(Exception e){defaultCube=new{unsupported=e.Message};}defaultCube??=new{unsupported="default_dynamic_cube_map image 0 is not a non-interleaved DXT5 cube"};}
  var bitmap=binding.Cube.Tag.ReadMetadata<BitmapTag>();
  if(bitmap.InterleavedResources.Count!=0)return;
  for(int i=0;i<structure.Clusters.Count;i++){
   var probes=structure.Clusters[i].Probes;if(probes.Count!=1)continue;var p=probes[0];
   if(p.Bitmap<0||p.Bitmap>=bitmap.Bitmaps.Count||p.Scenario<0||p.Scenario>=scenario.Probes.Count)continue;
   if(p.Position!=scenario.Probes[p.Scenario].Position)continue;
   var image=bitmap.Bitmaps[p.Bitmap];if(image.BitmapType.ToString()!="CubeMap"||image.BitmapFormat.ToString()!="DXT5")continue;
   clusterCubes[i]=p.Bitmap;
  }
  for(int i=0;i<structure.Clusters.Count;i++)foreach(var p in structure.Clusters[i].Probes){
   if(p.Bitmap<0||p.Bitmap>=bitmap.Bitmaps.Count){unexportable.Add(new{cluster=i,bitmap=(int)p.Bitmap,reason="bitmap index outside scenario cube bitmap"});continue;}
   var image=bitmap.Bitmaps[p.Bitmap];
   if(image.BitmapType.ToString()!="CubeMap"||image.BitmapFormat.ToString()!="DXT5"){unexportable.Add(new{cluster=i,bitmap=(int)p.Bitmap,reason=$"unsupported {image.BitmapType}/{image.BitmapFormat}"});continue;}
   pickable.Add(p.Bitmap);
  }
  foreach(var index in clusterCubes.Values.Concat(pickable).Distinct().Order()){
   var b=bitmap.Bitmaps[index];int length=0;var subresources=new List<object>();var order=new[]{0,2,1,3,4,5};
   for(int mip=0;mip<=b.MipmapCount;mip++){
    int width=Math.Max(1,b.Width>>mip),height=Math.Max(1,b.Height>>mip),size=((width+3)/4)*((height+3)/4)*16;
    for(int face=0;face<6;face++)subresources.Add(new{face,mip,offset=length+order[face]*size,length=size});length+=6*size;
   }
   var bytes=bitmap.Resources[index].ResourcePointer.ReadData(PageType.Auto,length);if(bytes.Length!=length)throw new InvalidDataException("Incomplete reflection texture");
   var file=$"reflection-cube-{index}.bin";File.WriteAllBytes(Path.Combine(output,file),bytes);
   cubes.Add(new{index,file,width=b.Width,height=b.Height,mips=b.MipmapCount+1,format="BC3_SRGB",bytes=length,sha256=Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant(),subresources});
  }
 }
 public int? For(ModelPermutation permutation,int mesh){
  if(permutation.IsInstanced||!int.TryParse(permutation.Name,out int cluster)||cluster<0||cluster>=structure.Clusters.Count||structure.Clusters[cluster].Mesh!=mesh)return null;
  return clusterCubes.TryGetValue(cluster,out int cube)?cube:null;
 }
 public object Manifest()=>new{schema="mcc-single-cluster-reflections/v1",selection="authored-single-probe",cubes,clusters=clusterCubes.Select(p=>new{cluster=p.Key,cube=p.Value}).ToArray(),unsupported="World parts bind only single-probe clusters; object location uses replay poses, not native runtime state. Default dynamic cube (rasterizer globals) not exported.",pickableCubes=pickable.ToArray(),defaultDynamicCube=defaultCube,unexportableCubes=unexportable};
}
