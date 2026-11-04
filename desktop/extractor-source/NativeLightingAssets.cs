#nullable disable
using Reclaimer.Blam.Common;
using Reclaimer.Blam.Halo3;
using Reclaimer.Blam.Utilities;
using Reclaimer.Drawing;
using System.Collections;
using System.IO;
using System.Reflection;
using System.Security.Cryptography;
using System.Text.Json;
using System.Diagnostics;
using TagTool.Cache;
using TagTool.Common;
using TagTool.Tags.Definitions;
internal static class NativeLightingAssets {
public static void InspectMaterialFormats(string source){ExportMaterials(new[]{source,source},true);}
public static void ExportMaterialTag(string source,int tag){ExportMaterials(new[]{source,Path.Combine(source,"single-"+tag)},false,tag);}
public static object Export(string map,string output,bool objectMaterials=true,ObjectMaterialCatalog objectMaterialCatalog=null,IEnumerable<int> sceneMaterialIds=null){ ExportSurface(new[]{map,output},objectMaterials,objectMaterialCatalog,sceneMaterialIds);ExportLightmaps(new[]{output,output});ExportMaterials(new[]{output,output});return new{schema="mcc-native-lighting-query/v1",manifest="query-manifest.json",lightmaps="query-lightmap-textures.json",materials="query-material-textures.json",files=Directory.GetFiles(output,"query-*" ).Select(Path.GetFileName).Where(name=>!name.StartsWith("query-surface-texture-",StringComparison.Ordinal)).Order().ToArray()};}
static void ExportSurface(string[] args,bool includeObjectMaterials=true,ObjectMaterialCatalog objectMaterialCatalog=null,IEnumerable<int> sceneMaterialIds=null){
if(args.Length!=2)throw new ArgumentException("SurfaceInputs MAP OUTPUT_DIRECTORY");
var map=Path.GetFullPath(args[0]);var output=Path.GetFullPath(args[1]);
var cache=GameCache.Open(map);using var stream=cache.OpenCacheRead();
if(cache.Platform!=TagTool.Cache.CachePlatform.MCC||cache.Version!=CacheVersion.Halo3Retail)throw new InvalidDataException("MCC Halo 3 required");
Directory.CreateDirectory(output);
object Value(object value,int depth=0){
 if(value==null)return null;if(depth>32)throw new InvalidDataException("Unexpected source nesting");
 if(value is CachedTag t)return new{id=t.Index,name=t.Name,group=t.Group.Tag.ToString()};
 if(value is TagTool.Common.StringId id)return new{value=id.Value,text=cache.StringTable.GetString(id)};
 var type=value.GetType();if(type.IsEnum)return new{name=value.ToString(),value=Convert.ToInt64(value)};
 // Packed collision nodes use all64 bits; JSON numbers would lose low bits in JS.
 if(value is ulong u64)return new{uint64=u64.ToString(System.Globalization.CultureInfo.InvariantCulture)};
 if(value is long i64)return new{int64=i64.ToString(System.Globalization.CultureInfo.InvariantCulture)};
 if(value is float f&&!float.IsFinite(f))return new{float32Bits=BitConverter.SingleToUInt32Bits(f)};
 if(type.IsPrimitive||value is string||value is decimal)return value;
 if(value is byte[] b)return new{base64=Convert.ToBase64String(b)};
 if(value is IEnumerable e)return e.Cast<object>().Select(x=>Value(x,depth+1)).ToArray();
 var fields=type.GetFields(BindingFlags.Public|BindingFlags.Instance).Where(f=>!f.Name.StartsWith("Padding")&&!f.Name.StartsWith("Unused")).GroupBy(f=>f.Name).ToDictionary(g=>g.Key,g=>Value(g.First().GetValue(value),depth+1));
 if(type.IsValueType)foreach(var p in type.GetProperties().Where(p=>p.CanRead&&p.CanWrite&&p.GetIndexParameters().Length==0))fields[p.Name]=Value(p.GetValue(value),depth+1);
 if(fields.Count==0)foreach(var p in type.GetProperties(BindingFlags.Public|BindingFlags.Instance).Where(p=>p.CanRead&&p.GetIndexParameters().Length==0))fields[p.Name]=Value(p.GetValue(value),depth+1);
 return fields;
}
string Hash(byte[] bytes)=>Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
object Write(string file,object value){var bytes=JsonSerializer.SerializeToUtf8Bytes(value);File.WriteAllBytes(Path.Combine(output,file),bytes);return new{file,sha256=Hash(bytes),bytes=bytes.Length};}
var scenario=cache.Deserialize<Scenario>(stream,cache.TagCache.NonNull().Single(t=>t.Group.Tag.ToString()=="scnr"));
// Preserve object query bounds and render-model material ordering from this map.
// A tag index from a different map is never a material identity.
var objectGroups=new HashSet<string>(new[]{"bipd","bloc","scen","weap","vehi","eqip","mach","ctrl"});
var objectTags=cache.TagCache.NonNull().Where(t=>objectGroups.Contains(t.Group.Tag.ToString())).ToArray();
// halo3.dll 20B868 fades every object by its ROOT object's model (definition +0x40 'hlmt')
// +0x40..+0x5F: disappear, begin fade, animation lod, shadow fade (H3EK "reduce to L1"),
// instance disappear distances. slice/native-object-lighting.js reads objects[].modelLod;
// null = definition without a model (native fade bytes stay 0).
object? ModelLod(object definition){var model=(definition as TagTool.Tags.Definitions.GameObject)?.Model;if(model==null)return null;var m=cache.Deserialize<TagTool.Tags.Definitions.Model>(stream,model);return new{tagId=model.Index,tag=model.Name,disappearDistance=m.DisappearDistance,beginFadeDistance=m.BeginFadeDistance,animationLodDistance=m.AnimationDistance,shadowFadeDistance=m.ShadowFadeDistance,instanceDisappearDistance=m.InstanceDisappearDistance};}
var objects=objectTags.Select(t=>{var definition=cache.Deserialize(stream,t);return new{tagId=t.Index,tag=t.Name,group=t.Group.Tag.ToString(),data=Value(definition),modelLod=ModelLod(definition)};}).ToArray();
// Dynamic light definitions ('ligh'). Object attachments (tag_test 140A39000) and effect
// parts (14045C580) create lights from these; docs/dynamic-light-trace-2026-10-27.md.
// A definition TagTool cannot read is reported, never substituted.
var lights=cache.TagCache.NonNull().Where(t=>t.Group.Tag.ToString()=="ligh").Select(t=>{try{return (object)new{tagId=t.Index,tag=t.Name,data=Value(cache.Deserialize(stream,t))};}catch(Exception e){return new{tagId=t.Index,tag=t.Name,data=(object)null,unsupported=e.Message};}}).ToArray();
// Per-vertex PRT transfer for the static_prt_* entry points. halo3.dll 18028EB94 binds mesh
// vertex slot 3 (+0x1E) and maps the mesh PRT type (+0x2F) through 180800E68 {5,6,7,8} to
// static_sh / static_prt_ambient / static_prt_linear / static_prt_quadratic. The slot-3 bytes
// are written as authored; the viewer decodes them with the DX11 input layouts at 1808AD0A0
// (quadratic: BLENDWEIGHT1-3 R16G16B16A16_SNORM at 0/8/16), 1808AD100 (linear: R8G8B8A8_UNORM)
// and 1808AD120 (ambient: R32_FLOAT). TagTool's LinearPrt reader uses another byte order and
// scale, so no TagTool PRT decode is used. first/last are the decompressed slot-0 positions of
// the mesh's first and last vertex: the viewer's identity check for its own model geometry.
object ExportPrt(CachedTag tag,RenderModel model){
 var meshes=model.Geometry.Meshes;
 if(meshes.All(m=>m.PrtType.ToString()=="None"))return null;
 try{
  var render=cache.ResourceCache.GetRenderGeometryApiResourceDefinition(model.Geometry.Resource)??throw new InvalidDataException("Missing render geometry resource");
  var owners=new Dictionary<int,(string region,string permutation)>();
  foreach(var region in model.Regions)foreach(var permutation in region.Permutations)for(var k=0;k<permutation.MeshCount;k++)owners[permutation.MeshIndex+k]=(cache.StringTable.GetString(region.Name),cache.StringTable.GetString(permutation.Name));
  var compressor=model.Geometry.Compression.Count>0?new TagTool.Geometry.VertexCompressor(model.Geometry.Compression[0]):null;
  var layouts=new Dictionary<string,(string format,int stride)>{{"Ambient",("AmbientPrt",4)},{"Linear",("LinearPrt",4)},{"Quadratic",("QuadraticPrt",24)}};
  using var bytes=new MemoryStream();var rows=new List<object>();var unsupported=new List<object>();
  for(var i=0;i<meshes.Count;i++){
   var mesh=meshes[i];var type=mesh.PrtType.ToString();if(type=="None")continue;
   string Refuse(string reason){unsupported.Add(new{mesh=i,type,reason});return reason;}
   if(!layouts.TryGetValue(type,out var layout)){Refuse("PRT type "+type+" has no traced input layout");continue;}
   var slots=mesh.VertexBufferIndices;
   if(slots==null||slots.Length<4||slots[0]<0||slots[3]<0||slots[0]>=render.VertexBuffers.Count||slots[3]>=render.VertexBuffers.Count){Refuse("vertex slot 0 or 3 unbound");continue;}
   var main=render.VertexBuffers[slots[0]].Definition;var prt=render.VertexBuffers[slots[3]].Definition;
   if(prt.Format.ToString()!=layout.format||prt.VertexSize!=layout.stride||prt.Count!=main.Count||prt.Data.Data.Length!=prt.Count*prt.VertexSize){Refuse($"slot 3 is {prt.Format}/{prt.VertexSize} x {prt.Count} for {main.Count} vertices");continue;}
   var vertexType=mesh.Type.ToString();
   if(vertexType!="Skinned"&&vertexType!="Rigid"||main.Count==0){Refuse("identity positions unsupported for vertex type "+vertexType);continue;}
   float[] Position(int index){
    var vertices=TagTool.Geometry.VertexStreamFactory.Create(cache.Version,cache.Platform,new MemoryStream(main.Data.Data,index*main.VertexSize,main.VertexSize));
    var p=vertexType=="Skinned"?vertices.ReadSkinnedVertex().Position:vertices.ReadRigidVertex().Position;
    if(compressor!=null)p=compressor.DecompressPosition(p);
    return new[]{p.I,p.J,p.K};
   }
   owners.TryGetValue(i,out var owner);
   rows.Add(new{mesh=i,region=owner.region,permutation=owner.permutation,type=type.ToLowerInvariant(),stride=prt.VertexSize,vertexCount=prt.Count,offset=bytes.Length,length=prt.Data.Data.Length,first=Position(0),last=Position(main.Count-1)});
   bytes.Write(prt.Data.Data);
  }
  if(rows.Count==0)return new{meshes=rows,unsupported};
  var file=$"query-object-prt-{tag.Index}.bin";var data=bytes.ToArray();File.WriteAllBytes(Path.Combine(output,file),data);
  return new{file,sha256=Hash(data),bytes=data.Length,meshes=rows,unsupported};
 }catch(Exception e) when(e is IOException or InvalidDataException or InvalidOperationException or ArgumentException or NullReferenceException or IndexOutOfRangeException or NotSupportedException){return new{meshes=Array.Empty<object>(),unsupported=new object[]{new{mesh=-1,type="",reason=e.Message}}};}
}
var sourceModels=new List<ObjectMaterialCatalog.SourceModel>();
var models=cache.TagCache.NonNull().Where(t=>t.Group.Tag.ToString()=="mode").Select(t=>{var model=cache.Deserialize<RenderModel>(stream,t);sourceModels.Add(new(t.Name,model.Materials.Where(m=>m.RenderMethod!=null).Select(m=>new ObjectMaterialCatalog.MaterialReference(m.RenderMethod.Index,m.RenderMethod.Name,m.RenderMethod.Group.Tag.ToString())).ToArray()));return new{tagId=t.Index,tag=t.Name,materials=model.Materials.Select(m=>Value(m.RenderMethod)),prt=ExportPrt(t,model)};}).ToArray();
var catalogSelection=objectMaterialCatalog?.Select(sourceModels,sceneMaterialIds??Array.Empty<int>());
var materialCache=CacheFactory.ReadCacheFile(map);
var objectMaterials=new List<object>();
var objectTexturePreparation=new TexturePreparation(output);
var objectTimer=Stopwatch.StartNew();var nativeTextureCount=0;var fallbackTextureCount=0;long nativeTextureBytes=0;
var objectTextureFiles=new Dictionary<int,Dictionary<string,object>>();
var objectTextureMetadata=new Dictionary<int,BitmapTag>();
var preparedTextureIds=new HashSet<int>();
var textureJobs=new List<(int id,BitmapTag bitmap,Dictionary<string,object> resource)>();
var cubeJobs=new List<(int material,int id,BitmapTag bitmap,float[] transform)>();
// rmhg: halogram object bindings, so moved/destroyed placed halogram objects keep their
// authored shader (NativeObjectLighting halogram path; elite/sentinel readers take rmsh only).
var materialTags=materialCache.TagIndex.Where(t=>includeObjectMaterials&&(t.ClassCode=="rmsh"||t.ClassCode=="rmd "||t.ClassCode=="rmhg")).ToArray();
var preparedMaterialCount=materialTags.Count(t=>catalogSelection==null||catalogSelection.MaterialIds.Contains(t.Id));
if(catalogSelection!=null)Console.WriteLine($"Packaged object material closure: {preparedMaterialCount} / {materialTags.Length} authored materials, {catalogSelection.MatchedModels} matched model tags, {catalogSelection.SceneMaterials} scene material tags; catalog SHA256 {catalogSelection.Sha256}");
var materialProgress=0;
foreach(var tag in materialTags){
 Console.WriteLine($"Preparing authored object material {++materialProgress} / {materialTags.Length}");
 try{
 var binding=MaterialLighting.Extract(materialCache,tag.Id);
 var prepareTextures=catalogSelection==null||catalogSelection.MaterialIds.Contains(tag.Id);
 var shader=tag.ReadMetadata<ShaderTag>();var p=shader.ShaderProperties.Single();var template=p.TemplateReference.Tag.ReadMetadata<RenderMethodTemplateTag>();
 var textures=new List<object>();
 foreach(var (usage,i) in template.Usages.Select((u,i)=>(u,i))){
  // environment_mapping per_pixel samples its own authored cube
  // (environment_mapping.fx calc_environment_map_per_pixel_ps).
  if(usage.Value=="environment_map"&&prepareTextures){var cube=p.ShaderMaps[i].BitmapReference;if(cube.TagId>=0){var tiling=p.ShaderMaps[i].TilingIndex;var t=tiling<p.TilingData.Count?p.TilingData[tiling]:default;cubeJobs.Add((objectMaterials.Count,cube.TagId,cube.Tag.ReadMetadata<BitmapTag>(),tiling<p.TilingData.Count?new[]{t.X,t.Y,t.Z,t.W}:new[]{1f,1f,0f,0f}));}continue;}
  // alpha_test_map: alpha_test_fx calc_alpha_test_on_ps (.a, clip at 0.5; always in shadow_generate).
  if(!new[]{"base_map","detail_map","detail_map2","detail_map3","detail_map_overlay","change_color_map","alpha_map","alpha_test_map","self_illum_map","bump_map","bump_detail_map","material_texture","specular_mask_texture","spec_tint_map","meter_map","self_illum_detail_map","alpha_mask_map","noise_map_a","noise_map_b","overlay_map","overlay_detail_map","overlay_multiply_map","warp_map"}.Contains(usage.Value))continue;
  var reference=p.ShaderMaps[i].BitmapReference;if(reference.TagId<0)continue;
  var bitmap=reference.Tag.ReadMetadata<BitmapTag>();if(bitmap.Bitmaps.Count!=1||bitmap.Bitmaps[0].BitmapType.ToString()!="Texture2D")continue;
  if(!objectTextureFiles.TryGetValue(reference.TagId,out var resource)){
   resource=new Dictionary<string,object>();objectTextureMetadata.Add(reference.TagId,bitmap);
   objectTextureFiles.Add(reference.TagId,resource);
  }
  if(prepareTextures&&preparedTextureIds.Add(reference.TagId))textureJobs.Add((reference.TagId,bitmap,resource));
  var transform=p.ShaderMaps[i].TilingIndex;var v=transform<p.TilingData.Count?p.TilingData[transform]:default;
  textures.Add(new{name=usage.Value,resource,transform=transform<p.TilingData.Count?new[]{v.X,v.Y,v.Z,v.W}:new[]{1f,1f,0f,0f}});
 }
 if(prepareTextures)objectMaterials.Add(new{tagId=tag.Id,tag=tag.TagName,binding,textures,unsupported=(string)null});
 else objectMaterials.Add(new{tagId=tag.Id,tag=tag.TagName,binding,textures,unsupported=(string)null,texturePreparation="outside-runtime-catalog"});}
 catch(Exception e){objectMaterials.Add(new{tagId=tag.Id,tag=tag.TagName,binding=(object)null,unsupported=e.Message});}
}
var bindingMs=objectTimer.Elapsed.TotalMilliseconds;
var gestalt=materialCache.TagIndex.GetGlobalTag("zone").ReadMetadata<CacheFileResourceGestaltTag>();
var layout=materialCache.TagIndex.GetGlobalTag("play").ReadMetadata<CacheFileResourceLayoutTableTag>();
var plans=new List<NativeTexturePlan>();var fallbacks=new List<(int id,BitmapTag bitmap,Dictionary<string,object> resource)>();
foreach(var job in textureJobs){var plan=PrepareNativeTexture(materialCache,gestalt,layout,job.bitmap,job.id,job.resource,output);if(plan==null)fallbacks.Add(job);else plans.Add(plan);}
// Finish one source page's slices before moving to the next. Each small read
// still passes through the established codec/address path and bounded cache.
var reads=plans.SelectMany(p=>new[]{(plan:p,mode:PageType.Primary,page:p.primaryPage,length:p.primaryBytes,offset:p.secondaryBytes),(plan:p,mode:PageType.Secondary,page:p.secondaryPage,length:p.secondaryBytes,offset:0)}).Where(r=>r.length>0).OrderBy(r=>r.page).ThenBy(r=>r.plan.id).ToArray();
Console.WriteLine($"Streaming {plans.Count} original object textures by {reads.Select(r=>r.page).Distinct().Count()} source pages");
foreach(var read in reads){
 if(read.plan.failed)continue;
 try{
 var data=read.plan.bitmap.Resources[0].ResourcePointer.ReadData(read.mode,read.length);if(data.Length!=read.length)throw new InvalidDataException("Truncated native object texture page");
 if(read.mode==read.plan.baseMode){var established=read.plan.bitmap.ToDds(0).CopyPixelData();if(established.Length>data.Length||!data.AsSpan(0,established.Length).SequenceEqual(established))throw new InvalidDataException("Native object texture base-level source mismatch");}
 using var destination=new FileStream(Path.Combine(output,read.plan.file),FileMode.Open,FileAccess.Write);destination.Position=148+read.offset;destination.Write(data);
 }catch(Exception e) when(e is IOException or InvalidDataException or InvalidOperationException or ArgumentException){
  read.plan.failed=true;read.plan.resource.Clear();fallbacks.Add((read.plan.id,read.plan.bitmap,read.plan.resource));
  Console.WriteLine($"Original object texture {read.plan.id}: unreadable native {read.mode} page ({e.Message}); trying established source PNG decoding.");
 }
}
foreach(var plan in plans){
 if(plan.failed)continue;
 using var result=File.OpenRead(Path.Combine(output,plan.file));plan.resource["sha256"]=Convert.ToHexString(SHA256.HashData(result)).ToLowerInvariant();plan.resource["bytes"]=result.Length;nativeTextureCount++;nativeTextureBytes+=result.Length;
}
foreach(var job in fallbacks){
 Console.WriteLine($"Preparing source PNG fallback {job.id}");var file=$"query-object-texture-{job.id}.png";
 var texture=new Reclaimer.Geometry.Texture{Id=job.id,ContentProvider=job.bitmap,Gamma=((IBitmap)job.bitmap).GetSubmapGamma(0)};
 void Unsupported(Exception e){job.resource.Clear();job.resource["unsupported"]=$"Original object bitmap {job.id} cannot be read: {e.Message}";Console.WriteLine((string)job.resource["unsupported"]);}
 try{
 objectTexturePreparation.ExportDeferred(texture,Path.Combine(output,file),identity=>{
  foreach(var entry in new Dictionary<string,object>{{"file",file},{"sha256",identity},{"tag",materialCache.TagIndex[job.id].TagName},{"tagId",job.id},{"gamma",texture.Gamma},{"sourceMipCount",job.bitmap.Bitmaps[0].MipmapCount},{"curveValue",(int)job.bitmap.Bitmaps[0].Curve},{"view",NativeSrgbView(Convert.ToInt32(job.bitmap.Bitmaps[0].BitmapFormat),(int)job.bitmap.Bitmaps[0].Curve)?"srgb":"linear"}})job.resource.Add(entry.Key,entry.Value);fallbackTextureCount++;
 },e=>{if(e is IOException or InvalidDataException or InvalidOperationException or ArgumentException)Unsupported(e);else throw e;});
 }catch(Exception e) when(e is IOException or InvalidDataException or InvalidOperationException or ArgumentException){Unsupported(e);}
}
// Encoded fallbacks must be bound before material failures are resolved below.
objectTexturePreparation.Flush();
var cubes=new Dictionary<int,Dictionary<string,object>>();
foreach(var job in cubeJobs)if(!cubes.ContainsKey(job.id))cubes[job.id]=ExportObjectCube(materialCache,gestalt,layout,job.bitmap,job.id,output);
// Retain the authored texture references for the complete material index, but
// never claim that pixels outside the consumer closure have been inspected.
// Shared resources prepared by a selected material keep their exact metadata.
foreach(var pair in objectTextureFiles.Where(p=>!preparedTextureIds.Contains(p.Key))){
 var bitmap=objectTextureMetadata[pair.Key];var b=bitmap.Bitmaps[0];
 var metadataFailure=ObjectBitmapMetadataFailure(bitmap,gestalt,layout);
 if(metadataFailure!=null){pair.Value["unsupported"]=$"Original object bitmap {pair.Key} cannot be read: {metadataFailure}";Console.WriteLine((string)pair.Value["unsupported"]);continue;}
 foreach(var entry in new Dictionary<string,object>{{"tag",materialCache.TagIndex[pair.Key].TagName},{"tagId",pair.Key},{"gamma",((IBitmap)bitmap).GetSubmapGamma(0)},{"sourceMipCount",b.MipmapCount},{"width",b.Width},{"height",b.Height},{"formatValue",Convert.ToInt32(b.BitmapFormat)},{"curveValue",(int)b.Curve},{"view",NativeSrgbView(Convert.ToInt32(b.BitmapFormat),(int)b.Curve)?"srgb":"linear"},{"texturePreparation","outside-runtime-catalog"}})pair.Value.Add(entry.Key,entry.Value);
}
// An unreadable optional object bitmap invalidates its own material, not the BSP.
// Retain the same explicit unsupported boundary as the per-material exporter.
for(int i=0;i<objectMaterials.Count;i++){
 var node=System.Text.Json.Nodes.JsonNode.Parse(JsonSerializer.Serialize(objectMaterials[i]))!;
 var failure=node["textures"]?.AsArray().Select(t=>t?["resource"]?["unsupported"]?.GetValue<string>()).FirstOrDefault(v=>v!=null);
 if(failure!=null){node["binding"]=null;node["textures"]=new System.Text.Json.Nodes.JsonArray();node["unsupported"]=failure;objectMaterials[i]=node;continue;}
 // A missing environment cube removes only that reflection term, never the
 // material's albedo or lighting, so it is reported beside the textures.
 var cubeJob=cubeJobs.FirstOrDefault(j=>j.material==i);
 if(cubeJob.bitmap==null||node["binding"]==null)continue;
 var cubeResource=cubes[cubeJob.id];
 if(cubeResource.TryGetValue("unsupported",out var cubeFailure))node["environmentCubeUnsupported"]=(string)cubeFailure;
 else node["textures"]!.AsArray().Add(System.Text.Json.Nodes.JsonNode.Parse(JsonSerializer.Serialize(new{name="environment_map",resource=cubeResource,transform=cubeJob.transform})));
 objectMaterials[i]=node;
}
objectTexturePreparation.Report();
Console.WriteLine("Object material preparation timings "+JsonSerializer.Serialize(new{materials=materialTags.Length,preparedMaterials=preparedMaterialCount,excludedMaterials=materialTags.Length-preparedMaterialCount,nativeTextureCount,fallbackTextureCount,nativeTextureBytes,bindingMs,elapsedMs=objectTimer.Elapsed.TotalMilliseconds,resourcePages=ResourceDataScope.Current?.Statistics}));
if(catalogSelection==null)Write("query-object-bindings.json",new{objects,models,materials=objectMaterials,lights});
else Write("query-object-bindings.json",new{objects,models,materials=objectMaterials,lights,materialCatalog=new{schema="mcc-object-material-catalog/v1",sha256=catalogSelection.Sha256,models=catalogSelection.Models,matchedModels=catalogSelection.MatchedModels,sceneMaterials=catalogSelection.SceneMaterials,preparedMaterials=preparedMaterialCount,excludedMaterials=materialTags.Length-preparedMaterialCount,scope="Every packaged model material name and every source scene material. Other authored bindings are retained; their bitmap pixels remain unprepared and unverified, and cannot bind through the object renderer."}});
var lightmap=cache.Deserialize<ScenarioLightmap>(stream,scenario.Lightmap);
var lightmapData=lightmap.PerPixelLightmapDataReferences.Where(r=>r.LightmapBspData!=null).Select(r=>(tag:r.LightmapBspData,data:cache.Deserialize<ScenarioLightmapBspData>(stream,r.LightmapBspData))).ToArray();
object Blob(string file,byte[] bytes){File.WriteAllBytes(Path.Combine(output,file),bytes);return new{file,sha256=Hash(bytes),bytes=bytes.Length};}
var bsps=new List<object>();
foreach(var(entry,index)in scenario.StructureBsps.Select((v,i)=>(v,i))){
 Console.WriteLine($"Preparing original BSP collision and lighting bindings {index+1} / {scenario.StructureBsps.Count}");
 var tag=entry.StructureBsp;var bsp=cache.Deserialize<ScenarioStructureBsp>(stream,tag);
 var collision=cache.ResourceCache.GetStructureBspTagResources(bsp.CollisionBspResource)??throw new InvalidDataException("Missing original collision resource");
 var surface=cache.ResourceCache.GetStructureBspCacheFileTagResources(bsp.PathfindingResource)??throw new InvalidDataException("Missing original surface mapping resource");
 var lbsp=lightmapData.Single(d=>d.data.BspIndex==index);
 var render=cache.ResourceCache.GetRenderGeometryApiResourceDefinition(lbsp.data.Geometry.Resource)??throw new InvalidDataException("Missing original render buffers");
 var vertices=render.VertexBuffers.Select((v,i)=>new{index=i,count=v.Definition.Count,stride=v.Definition.VertexSize,format=Value(v.Definition.Format),data=Blob($"query-bsp-{index}-vertices-{i}.bin",v.Definition.Data.Data)}).ToArray();
 var indices=render.IndexBuffers.Select((v,i)=>new{index=i,format=Value(v.Definition.Format),data=Blob($"query-bsp-{index}-indices-{i}.bin",v.Definition.Data.Data)}).ToArray();
 var materials=bsp.Materials.Select((m,i)=>new{index=i,tag=Value(m.RenderMethod),data=m.RenderMethod==null?null:Value(cache.Deserialize(stream,m.RenderMethod))}).ToArray();
 bsps.Add(new{index,tagId=tag.Index,tag=tag.Name,definition=Write($"query-bsp-{index}-definition.json",Value(bsp)),collision=Write($"query-bsp-{index}-collision.json",Value(collision)),surfaceMappings=Write($"query-bsp-{index}-surface-mappings.json",Value(surface)),lightmapDefinition=Write($"query-bsp-{index}-lightmap-definition.json",Value(lbsp.data)),renderBuffers=Write($"query-bsp-{index}-render-buffers.json",new{tagId=lbsp.tag.Index,tag=lbsp.tag.Name,vertices,indices}),renderMaterials=Write($"query-bsp-{index}-render-materials.json",materials)});
}
using var input=File.OpenRead(map);
File.WriteAllText(Path.Combine(output,"query-manifest.json"),JsonSerializer.Serialize(new{schema="halo3-native-surface-inputs/v1",map,mapSha256=Convert.ToHexString(SHA256.HashData(input)).ToLowerInvariant(),bsps,scope="Original map BSP definitions and complete collision resources, with authored indices preserved. No collision traversal or lighting-query parity claim."}));
Console.WriteLine($"Exported {bsps.Count} BSP collision resources and authored surface bindings.");

}
// Preserve failures already established by the authored resource metadata even
// when pixels are outside the runtime closure. These are the same missing-data
// checks performed before page decoding by Halo3 ResourceIdentifier.ReadData
// with PageType.Auto. Passing them does not certify deferred source pixels.
static string ObjectBitmapMetadataFailure(BitmapTag bitmap,CacheFileResourceGestaltTag gestalt,CacheFileResourceLayoutTableTag layout){
 try{
  var resource=bitmap.InterleavedResources.Any()?bitmap.InterleavedResources[bitmap.Bitmaps[0].InterleavedIndex].ResourcePointer:bitmap.Resources[0].ResourcePointer;
  var entry=gestalt.ResourceEntries[resource.ResourceIndex];if(entry.SegmentIndex<0)return "Data not found";
  var segment=layout.Segments[entry.SegmentIndex];var secondary=segment.SecondaryPageIndex>=0;
  var page=secondary?segment.SecondaryPageIndex:segment.PrimaryPageIndex;var offset=secondary?segment.SecondaryPageOffset:segment.PrimaryPageOffset;
  if(page<0||offset<0)return "Data not found";
  var metadata=layout.Pages[page];if(metadata.DataOffset<0||metadata.CompressedSize==0)_=layout.Pages[segment.PrimaryPageIndex];
  return null;
 }catch(Exception e) when(e is InvalidOperationException or ArgumentException){return e.Message;}
}
// Preserve the authored MCC primary/secondary split and every mip. No image
// decode, resizing, recompression or cache recipe is involved in this path.
sealed class NativeTexturePlan {
 public bool failed;public int id,primaryBytes,secondaryBytes,primaryPage,secondaryPage;public string file;public BitmapTag bitmap;public PageType baseMode;public Dictionary<string,object> resource;
}
static NativeTexturePlan PrepareNativeTexture(ICacheFile cache,CacheFileResourceGestaltTag gestalt,CacheFileResourceLayoutTableTag layout,BitmapTag bitmap,int id,Dictionary<string,object> resource,string output){
 var b=bitmap.Bitmaps[0];var format=Convert.ToInt32(b.BitmapFormat);
 if(!cache.Metadata.IsMcc||b.Flags.HasFlag(BitmapFlags.Swizzled)||bitmap.InterleavedResources.Count!=0||bitmap.Resources.Count!=1||!new[]{11,14,15,16}.Contains(format))return null;
 try{
  var pointer=bitmap.Resources[0].ResourcePointer;
  var entry=gestalt.ResourceEntries[pointer.ResourceIndex];
  if(entry.SegmentIndex<0)return null;var segment=layout.Segments[entry.SegmentIndex];
  using var stream=File.OpenRead(cache.FileName);using var reader=new BinaryReader(stream);
  stream.Seek(gestalt.FixupDataPointer.Address+entry.FixupOffset,SeekOrigin.Begin);
  var fixup=reader.ReadBytes(entry.FixupSize);if(fixup.Length<24)return null;
  var primaryBytes=BitConverter.ToInt32(fixup,0);var secondaryBytes=BitConverter.ToInt32(fixup,20);
  int length=0;for(var mip=0;mip<=b.MipmapCount;mip++){
   var w=Math.Max(1,b.Width>>mip);var h=Math.Max(1,b.Height>>mip);
   length=checked(length+(format==11?w*h*4:((w+3)/4)*((h+3)/4)*(format==14?8:16)));
  }
  if(primaryBytes<0||secondaryBytes<0||(long)primaryBytes+secondaryBytes!=length)return null;
  if(primaryBytes>0&&(segment.PrimaryPageIndex<0||segment.PrimaryPageOffset<0)||secondaryBytes>0&&(segment.SecondaryPageIndex<0||segment.SecondaryPageOffset<0))return null;
  var dds=new DdsImage(b.Height,b.Width,(DxgiFormat)(format switch{11=>87,14=>71,15=>74,16=>77,_=>throw new InvalidDataException()}),Array.Empty<byte>()){MipmapCount=b.MipmapCount+1};
  var file=$"query-object-texture-{id}.dds";dds.WriteToDisk(Path.Combine(output,file));
  foreach(var pair in new Dictionary<string,object>{{"file",file},{"tag",cache.TagIndex[id].TagName},{"tagId",id},{"gamma",((IBitmap)bitmap).GetSubmapGamma(0)},{"sourceMipCount",b.MipmapCount},{"width",b.Width},{"height",b.Height},{"formatValue",format},{"encoding","mcc-source-dds/v1"},{"origin","top-left"},{"curveValue",(int)b.Curve},{"view",NativeSrgbView(format,(int)b.Curve)?"srgb":"linear"},{"primaryBytes",primaryBytes},{"secondaryBytes",secondaryBytes},{"resourceIndex",pointer.ResourceIndex}})resource.Add(pair.Key,pair.Value);
  return new NativeTexturePlan{id=id,bitmap=bitmap,resource=resource,file=file,primaryBytes=primaryBytes,secondaryBytes=secondaryBytes,primaryPage=segment.PrimaryPageIndex,secondaryPage=segment.SecondaryPageIndex,baseMode=secondaryBytes>0?PageType.Secondary:PageType.Primary};
 }catch(Exception e) when(e is IOException or InvalidOperationException or ArgumentException or OverflowException){Console.WriteLine($"Original texture {id}: native DDS unavailable ({e.Message}); retaining source PNG conversion.");return null;}
}
// halo3.dll 1802A233C creates every bitmap texture, cube maps included. The
// curve byte (+0x15) requests sRGB for xRGB(1)/sRGB(5); unknown(0) defers to
// 180246670, which requests it except for formats 20, 22, 24-29, 33 and 34.
// The _SRGB table at 180801C90 replaces the UNORM entry (180801D30) only where
// it is non-zero: formats 10, 11, 14, 15 and 16. Same rule in halo3_tag_test
// 1408D4700 -> 1408D45F0 / 1405C4B10.
internal static bool NativeSrgbView(int format,int curve){
 var requested=curve==1||curve==5||curve==0&&!(format==20||format==22||format>=24&&format<=29||format==33||format==34);
 return requested&&(format==10||format==11||format==14||format==15||format==16);
}
// Submap 0 format/curve (bitmap image +0x0C format, +0x15 curve) and the view the
// native creator above selects, for consumers that must pick sRGB vs UNORM.
internal static Dictionary<string,object> NativeBitmapView(BitmapTag bitmap){
 var b=bitmap.Bitmaps[0];var format=Convert.ToInt32(b.BitmapFormat);var curve=(int)b.Curve;
 return new(){{"formatValue",format},{"curveValue",curve},{"view",NativeSrgbView(format,curve)?"srgb":"linear"}};
}
// Also exports static terrain environment_map cubes (TerrainMaterials, prefix query-terrain-cube).
internal static Dictionary<string,object> ExportObjectCube(ICacheFile cache,CacheFileResourceGestaltTag gestalt,CacheFileResourceLayoutTableTag layout,BitmapTag bitmap,int id,string output,string prefix="query-object-cube"){
 var name=cache.TagIndex[id].TagName;
 if(!cache.Metadata.IsMcc||bitmap.Bitmaps.Count!=1||bitmap.Bitmaps[0].BitmapType.ToString()!="CubeMap"||bitmap.Bitmaps[0].Flags.HasFlag(BitmapFlags.Swizzled)||bitmap.InterleavedResources.Count!=0||bitmap.Resources.Count!=1)
  return new(){{"unsupported",$"Environment cube {id} ({name}) is not a single linear non-interleaved MCC cube map"}};
 var b=bitmap.Bitmaps[0];var format=Convert.ToInt32(b.BitmapFormat);var curve=(int)b.Curve;
 // Bitmap formats 10 X8R8G8B8 / 11 A8R8G8B8 (4 bytes per texel, B,G,R,A in memory)
 // and 14/15/16 DXT1/3/5; NativeSrgbView admits all five to the sRGB view table.
 if(!new[]{10,11,14,15,16}.Contains(format))return new(){{"unsupported",$"Environment cube {id} ({name}) format {b.BitmapFormat} is not X8R8G8B8/A8R8G8B8/DXT1/3/5"}};
 var srgb=NativeSrgbView(format,curve);
 var view=(format,srgb)switch{(10,true)=>"B8G8R8X8_UNORM_SRGB",(10,false)=>"B8G8R8X8_UNORM",(11,true)=>"B8G8R8A8_UNORM_SRGB",(11,false)=>"B8G8R8A8_UNORM",(14,true)=>"BC1_UNORM_SRGB",(14,false)=>"BC1_UNORM",(15,true)=>"BC2_UNORM_SRGB",(15,false)=>"BC2_UNORM",(16,true)=>"BC3_UNORM_SRGB",_=>"BC3_UNORM"};
 try{
  var pointer=bitmap.Resources[0].ResourcePointer;var entry=gestalt.ResourceEntries[pointer.ResourceIndex];
  if(entry.SegmentIndex<0)return new(){{"unsupported",$"Environment cube {id} ({name}): data not found"}};
  using(var stream=File.OpenRead(cache.FileName)){
   using var reader=new BinaryReader(stream);stream.Seek(gestalt.FixupDataPointer.Address+entry.FixupOffset,SeekOrigin.Begin);
   var fixup=reader.ReadBytes(entry.FixupSize);if(fixup.Length<24)return new(){{"unsupported",$"Environment cube {id} ({name}): resource fixup unavailable"}};
   var primaryBytes=BitConverter.ToInt32(fixup,0);var secondaryBytes=BitConverter.ToInt32(fixup,20);
   // ReflectionAssets layout: mip-major, faces stored 0,2,1,3,4,5.
   var order=new[]{0,2,1,3,4,5};var subresources=new List<object>();int length=0;
   for(int mip=0;mip<=b.MipmapCount;mip++){
    int width=Math.Max(1,b.Width>>mip),height=Math.Max(1,b.Height>>mip),size=format is 10 or 11?width*height*4:((width+3)/4)*((height+3)/4)*(format==14?8:16);
    for(int face=0;face<6;face++)subresources.Add(new{face,mip,offset=length+order[face]*size,length=size});length=checked(length+6*size);
   }
   if(primaryBytes<0||secondaryBytes<0||(long)primaryBytes+secondaryBytes!=length)return new(){{"unsupported",$"Environment cube {id} ({name}): resource holds {primaryBytes}+{secondaryBytes} bytes, cube mip chain needs {length}"}};
   var data=new byte[length];
   if(secondaryBytes>0){var s=pointer.ReadData(PageType.Secondary,secondaryBytes);if(s.Length!=secondaryBytes)throw new InvalidDataException("Truncated secondary cube page");s.CopyTo(data,0);}
   if(primaryBytes>0){var s=pointer.ReadData(PageType.Primary,primaryBytes);if(s.Length!=primaryBytes)throw new InvalidDataException("Truncated primary cube page");s.CopyTo(data,secondaryBytes);}
   var file=$"{prefix}-{id}.bin";File.WriteAllBytes(Path.Combine(output,file),data);
   return new(){{"file",file},{"sha256",Convert.ToHexString(SHA256.HashData(data)).ToLowerInvariant()},{"bytes",length},{"tag",name},{"tagId",id},{"encoding","mcc-source-cube/v1"},{"width",b.Width},{"height",b.Height},{"mips",b.MipmapCount+1},{"formatValue",format},{"curveValue",curve},{"view",view},{"subresources",subresources}};
  }
 }catch(Exception e) when(e is IOException or InvalidDataException or InvalidOperationException or ArgumentException or OverflowException){return new(){{"unsupported",$"Environment cube {id} ({name}) cannot be read: {e.Message}"}};}
}
static void ExportLightmaps(string[] args){
if(args.Length!=2)throw new ArgumentException("LightmapTextures SURFACE_EXPORT_DIRECTORY OUTPUT_DIRECTORY");
var source=Path.GetFullPath(args[0]);var output=Path.GetFullPath(args[1]);Directory.CreateDirectory(output);
using var manifest=JsonDocument.Parse(File.ReadAllBytes(Path.Combine(source,"query-manifest.json")));
var map=manifest.RootElement.GetProperty("map").GetString();
string Hash(string file){using var s=File.OpenRead(file);return Convert.ToHexString(SHA256.HashData(s)).ToLowerInvariant();}
if(Hash(map)!=manifest.RootElement.GetProperty("mapSha256").GetString())throw new InvalidDataException("Map source identity changed");
var cache=CacheFactory.ReadCacheFile(map);var textures=new List<object>();
foreach(var bsp in manifest.RootElement.GetProperty("bsps").EnumerateArray()){
 using var lightmap=JsonDocument.Parse(File.ReadAllBytes(Path.Combine(source,bsp.GetProperty("lightmapDefinition").GetProperty("file").GetString())));
 foreach(var role in new[]{"LightmapSHCoefficientsBitmap","LightmapDominantLightDirectionBitmap"}){
  var reference=lightmap.RootElement.GetProperty(role);var id=reference.GetProperty("id").GetInt32();var tag=cache.TagIndex[id];
  if(tag.ClassCode!="bitm"||tag.TagName!=reference.GetProperty("name").GetString())throw new InvalidDataException("Lightmap tag identity changed");
  var metadata=tag.ReadMetadata<BitmapTag>();var bitmap=(IBitmap)metadata;
  for(var i=0;i<bitmap.SubmapCount;i++){
   var b=metadata.Bitmaps[i];var file=$"query-lightmap-{id}-{i}.dds";using(var dest=File.Create(Path.Combine(output,file)))bitmap.ToDds(i).WriteToStream(dest);
   textures.Add(new{bsp=bsp.GetProperty("index").GetInt32(),role,tagId=id,submap=i,tag=tag.TagName,width=b.Width,height=b.Height,depth=b.Depth,format=b.BitmapFormat.ToString(),type=b.BitmapType.ToString(),curve=b.Curve.ToString(),gamma=bitmap.GetSubmapGamma(i),file,sha256=Hash(Path.Combine(output,file))});
  }
 }
}
File.WriteAllText(Path.Combine(output,"query-lightmap-textures.json"),JsonSerializer.Serialize(new{schema="halo3-native-lightmap-textures/v1",map,mapSha256=Hash(map),textures}));Console.WriteLine($"Exported {textures.Count} original lightmap arrays.");

}
static void ExportMaterials(string[] args,bool inspect=false,int? onlyTag=null){
if(args.Length!=2)throw new ArgumentException("MaterialTextures SURFACE_EXPORT_DIRECTORY OUTPUT_DIRECTORY");
var source=Path.GetFullPath(args[0]);var output=Path.GetFullPath(args[1]);Directory.CreateDirectory(output);
using var manifest=JsonDocument.Parse(File.ReadAllBytes(Path.Combine(source,"query-manifest.json")));
var map=manifest.RootElement.GetProperty("map").GetString();
string Hash(string file){using var s=File.OpenRead(file);return Convert.ToHexString(SHA256.HashData(s)).ToLowerInvariant();}
if(Hash(map)!=manifest.RootElement.GetProperty("mapSha256").GetString())throw new InvalidDataException("Map source identity changed");
var cache=CacheFactory.ReadCacheFile(map);if(!cache.Metadata.IsMcc)throw new InvalidDataException("Original MCC sources required");
var gestalt=cache.TagIndex.GetGlobalTag("zone").ReadMetadata<CacheFileResourceGestaltTag>();var layout=cache.TagIndex.GetGlobalTag("play").ReadMetadata<CacheFileResourceLayoutTableTag>();
var selected=new Dictionary<int,string>();
foreach(var bsp in manifest.RootElement.GetProperty("bsps").EnumerateArray()){
 using var materials=JsonDocument.Parse(File.ReadAllBytes(Path.Combine(source,bsp.GetProperty("renderMaterials").GetProperty("file").GetString())));
 foreach(var m in materials.RootElement.EnumerateArray()){
  if(m.GetProperty("data").ValueKind==JsonValueKind.Null)continue;
  foreach(var props in m.GetProperty("data").GetProperty("ShaderProperties").EnumerateArray())foreach(var q in new[]{0,1,2,3,5}){
   var index=props.GetProperty("QueryableProperties")[q].GetInt32();if(index==-1)continue;
   var bitmap=props.GetProperty("TextureConstants")[index].GetProperty("Bitmap");if(bitmap.ValueKind==JsonValueKind.Null)continue;
   selected[bitmap.GetProperty("id").GetInt32()]=bitmap.GetProperty("name").GetString();
  }
 }
}
var textures=new List<object>();
foreach(var pair in selected.Where(p=>onlyTag==null||p.Key==onlyTag).OrderBy(p=>p.Key)){
 var tag=cache.TagIndex[pair.Key];if(tag.ClassCode!="bitm"||tag.TagName!=pair.Value)throw new InvalidDataException("Material bitmap identity changed");
 var metadata=tag.ReadMetadata<BitmapTag>();var bitmap=(IBitmap)metadata;
 for(var i=0;i<bitmap.SubmapCount;i++){
  var b=metadata.Bitmaps[i];
  if(inspect){Console.WriteLine(JsonSerializer.Serialize(new{tagId=pair.Key,tag=tag.TagName,submap=i,format=b.BitmapFormat.ToString(),formatValue=Convert.ToInt32(b.BitmapFormat),width=b.Width,height=b.Height,mips=b.MipmapCount}));continue;}
  var resource=metadata.InterleavedResources.Any()?metadata.InterleavedResources[b.InterleavedIndex].ResourcePointer:metadata.Resources[i].ResourcePointer;
  var props=new BitmapProperties(b.Width,b.Height,b.BitmapFormat,b.BitmapType){ByteOrder=cache.ByteOrder,UsesPadding=false,Swizzled=b.Flags.HasFlag(BitmapFlags.Swizzled),Depth=b.BitmapType==TextureType.Texture3D?b.Depth:1,FrameCount=b.BitmapType==TextureType.CubeMap?6:b.Depth,MipmapCount=b.MipmapCount,ArrayMipLayout=MipmapLayout.Fragmented};
  // The generic geometric-series length estimate loses the rectangular mip
  // tail and block padding. Sum the original native levels exactly.
  int length=0;for(int level=0;level<=b.MipmapCount;level++){
   int width=Math.Max(1,b.Width>>level),height=Math.Max(1,b.Height>>level);
   length+=Convert.ToInt32(b.BitmapFormat) switch{0=>width*height,11=>width*height*4,14=>((width+3)/4)*((height+3)/4)*8,15 or 16=>((width+3)/4)*((height+3)/4)*16,_=>throw new InvalidDataException($"Unsupported queried native bitmap {pair.Key} ({tag.TagName}), format {b.BitmapFormat} ({Convert.ToInt32(b.BitmapFormat)})")};
  }
  if(props.Swizzled||b.BitmapType!=TextureType.Texture2D)throw new InvalidDataException("Only original MCC linear 2D query resources are supported");
  var entry=gestalt.ResourceEntries[resource.ResourceIndex];var segment=layout.Segments[entry.SegmentIndex];
  using var mapStream=File.OpenRead(map);using var reader=new BinaryReader(mapStream);mapStream.Seek(gestalt.FixupDataPointer.Address+entry.FixupOffset,SeekOrigin.Begin);var fixup=reader.ReadBytes(entry.FixupSize);
  var primaryBytes=BitConverter.ToInt32(fixup,0);var secondaryBytes=BitConverter.ToInt32(fixup,20);
  if(primaryBytes+secondaryBytes!=length)throw new InvalidDataException($"Authored resource mip sizes disagree for {pair.Key}: {primaryBytes}+{secondaryBytes}!={length}");
  var primary=resource.ReadData(PageType.Primary,primaryBytes);var secondary=secondaryBytes==0?Array.Empty<byte>():resource.ReadData(PageType.Secondary,secondaryBytes);
  if(primary.Length!=primaryBytes||secondary.Length!=secondaryBytes)throw new InvalidDataException("Original resource page truncated");
  var data=secondary.Concat(primary).ToArray();
  // A8 is the original alpha-only puddle mask on Rat's Nest. Preserve its
  // single-byte source levels as DXGI_A8_UNORM; never synthesize RGB artwork.
  var dds=new DdsImage(b.Height,b.Width,(DxgiFormat)(Convert.ToInt32(b.BitmapFormat) switch{0=>65,11=>87,14=>71,15=>74,16=>77,_=>throw new InvalidDataException()}),data);dds.MipmapCount=b.MipmapCount+1;
  var file=$"query-material-{pair.Key}-{i}.dds";using(var dest=File.Create(Path.Combine(output,file)))dds.WriteToStream(dest);
  textures.Add(new{tagId=pair.Key,submap=i,tag=tag.TagName,width=b.Width,height=b.Height,depth=b.Depth,mipmaps=b.MipmapCount,format=b.BitmapFormat.ToString(),formatValue=Convert.ToInt32(b.BitmapFormat),type=b.BitmapType.ToString(),curve=b.Curve.ToString(),curveValue=Convert.ToInt32(b.Curve),primaryBytes,secondaryBytes,resourceIndex=resource.ResourceIndex,fixupHex=Convert.ToHexString(fixup),file,sha256=Hash(Path.Combine(output,file))});
 }
}
if(inspect)return;
File.WriteAllText(Path.Combine(output,"query-material-textures.json"),JsonSerializer.Serialize(new{schema="halo3-native-material-textures/v1",map,mapSha256=Hash(map),scope="Original authored compressed texture mip chains; no regenerated mips or image conversion",textures}));Console.WriteLine($"Exported {textures.Count} original material textures with mip chains.");

}}
