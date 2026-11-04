// SPDX-License-Identifier: GPL-3.0-or-later
using System.IO;
using System.Numerics;
using System.Text.Json;
using Reclaimer.Blam.Common;
using Reclaimer.Blam.Halo3;
using Reclaimer.Geometry;
using Reclaimer.IO;
using Reclaimer.Utilities;

internal static class SkyAssets
{
 public static Dictionary<ObjectPlacement,Lighting> Append(ICacheFile cache,Scene scene,List<string> warnings){
  var result=new Dictionary<ObjectPlacement,Lighting>();
  var scenario=cache.TagIndex.GetGlobalTag("scnr").ReadMetadata<ScenarioTag>();
  // Multiple skies require zone/PVS selection, not simultaneous rendering.
  if(scenario.Skies.Count!=1){if(scenario.Skies.Count>1)warnings.Add("Sky: multiple scenario skies require native zone selection");return result;}
  var bindings=cache.TagIndex.GetGlobalTag("scnr").ReadMetadata<SkyScenarioReferences>().Skies;
  if(bindings.Count!=scenario.Skies.Count)throw new InvalidDataException("Sky reference layout mismatch");
  if((bindings[0].ActiveBsps&1)==0){warnings.Add("Sky: scenario reference is not active for BSP0");return result;}
  var reference=scenario.Skies[0].SkyReference;
  if(!reference.IsValid)return result;
  try{
   var scenery=reference.Tag.ReadMetadata<SceneryTag>();
   var tag=scenery.Model.Tag.ReadMetadata<ModelTag>().RenderModel.Tag;
   var model=((IContentProvider<Model>)tag.ReadMetadata<RenderModelTag>()).GetContent();
   if(model.Regions.Any(r=>r.Permutations.Count()!=1))throw new InvalidDataException("Sky model requires variant selection");
   var lighting=new Lighting(cache,tag);
   foreach(var mesh in model.Meshes)foreach(var segment in mesh.Segments){
    if(segment.Material==null)continue;
    var native=MaterialLighting.Extract(cache,segment.Material.Id);
    if(native==null)continue;
    using var doc=JsonDocument.Parse(JsonSerializer.Serialize(native));
    var root=doc.RootElement;
    var options=root.GetProperty("categories").EnumerateArray().ToDictionary(c=>c.GetProperty("name").GetString()!,c=>c.GetProperty("value").GetString());
    // The sky's vertex radiance stream (Lighting below, 12 bytes per vertex) is the
    // static_per_vertex_color entry point (H3EK entry_points_fx.hlsl_include
    // static_per_vertex_color_ps): (vertex colour + simple lights) * albedo +
    // self-illumination. It never evaluates the material model, bump mapping,
    // specular mask or environment mapping, so those options do not gate a sky
    // material. The renderer's coverage check (local-scene.js
    // LocalScene.materialCoverage) owns the albedo, self-illumination, blend,
    // parallax and animation decision for every exported sky material.
    if(SkyGroup(root,segment.Material.AlphaMode,out var refusal)){
     lighting.Materials.Add(segment.Material.Id);
     lighting.RequiredTextures[segment.Material.Id]=SkyRequirements(options).Distinct().ToArray();
     continue;
    }
    if(refusal!=null){warnings.Add("Sky material unsupported: "+segment.Material.Name+" ("+refusal+")");continue;}
   }
   var placement=new ObjectPlacement(model);var sceneGroup=new SceneGroup{Name="Native scenario sky"};sceneGroup.ChildObjects.Add(placement);scene.ChildGroups.Add(sceneGroup);result[placement]=lighting;
  }catch(Exception e){warnings.Add("Sky extraction: "+e.Message);}
  return result;
 }
 // Shader and halogram skies have renderer colour paths; other render_method
 // groups (or a parameter layout MaterialLighting could not prove) are refused.
 static bool SkyGroup(JsonElement root,string alphaMode,out string? refusal){
  refusal=null;
  if(root.TryGetProperty("unsupported",out var reason)){refusal=reason.GetString();return false;}
  var group=root.GetProperty("sourceGroup").GetString();
  if(group is "rmsh" or "rmhg")return true;
  refusal="render_method group "+group+" has no sky colour path";return false;
 }
 // Authored samplers the albedo/self-illumination functions cannot run without
 // (H3EK albedo_fx / self_illumination_fx / parallax_fx). Program.cs drops a sky
 // material whose required slot did not export.
 static IEnumerable<string> SkyRequirements(Dictionary<string,string?> options){
  var albedo=options.GetValueOrDefault("albedo");var illumination=options.GetValueOrDefault("self_illumination");
  if(albedo!="constant_color")yield return "base";
  if(albedo is "default" or "two_detail" or "two_detail_overlay" or "two_detail_black_point" or "detail_blend" or "three_detail_blend")yield return "detail";
  if(albedo is "two_detail" or "two_detail_overlay" or "two_detail_black_point" or "detail_blend" or "three_detail_blend")yield return "detail2";
  if(albedo=="two_detail_overlay")yield return "detailOverlay";
  if(options.GetValueOrDefault("parallax") is "simple" or "interpolated")yield return "height";
  if(illumination is "simple" or "simple_with_alpha_mask" or "illum_detail" or "3_channel_self_illum" or "self_illum_times_diffuse" or "multilayer_additive" or "scope_blur")yield return "emissive";
  if(illumination=="illum_detail")yield return "emissiveDetail";
  if(options.GetValueOrDefault("alpha_test")=="simple")yield return "opacity";
 }
 public sealed class Lighting {
  public Dictionary<int,byte[]> Streams {get;}=new();
  public HashSet<int> UnlitMeshes {get;}=new();
  public IEnumerable<int> DrawableMeshes => Streams.Keys.Concat(UnlitMeshes);
  public Dictionary<int,object> RawSections {get;}=new();
  public HashSet<int> Materials {get;}=new();
  public Dictionary<int,string[]> RequiredTextures {get;}=new();
  public Lighting(ICacheFile cache,IIndexItem tag,string? output=null){
   var metadata=tag.ReadMetadata<SkyRenderMetadata>();
   var zone=cache.TagIndex.GetGlobalTag("zone").ReadMetadata<CacheFileResourceGestaltTag>();
   var entry=zone.ResourceEntries[metadata.Resource.ResourceIndex];
   using var reader=cache.CreateReader(cache.DefaultAddressTranslator);
   using var fixups=reader.CreateVirtualReader(zone.FixupDataPointer.Address);
   fixups.Seek(entry.FixupOffset+entry.FixupSize-24,SeekOrigin.Begin);var count=fixups.ReadInt32();
   if(count<1||count>100000)throw new InvalidDataException("Invalid sky resource count");
   fixups.Seek(entry.FixupOffset,SeekOrigin.Begin);var buffers=fixups.ReadArray<VertexBufferInfo>(count);
   var bytes=metadata.Resource.ReadData(PageType.Auto);
   for(int i=0;i<metadata.Sections.Count;i++){
    int index=metadata.Sections[i].Lighting;
    if(index<0){RawSections[i]=new{index,vertices=0,bytes=0};UnlitMeshes.Add(i);continue;}
    if(index>=count)throw new InvalidDataException("Invalid sky vertex light index");
    var buffer=buffers[index];RawSections[i]=new{index,vertices=buffer.VertexCount,bytes=buffer.DataLength};int offset=entry.ResourceFixups[index].MaskedOffset;
    if(buffer.VertexCount<1||offset<0||(long)offset+buffer.DataLength>bytes.Length)throw new InvalidDataException("Invalid sky light buffer bounds");
    if(buffer.DataLength!=buffer.VertexCount*12)continue;
    var data=bytes.AsSpan(offset,buffer.DataLength).ToArray();Streams[i]=data;
    if(output!=null)File.WriteAllBytes(Path.Combine(output,$"sky-light-{tag.Id}-{i}.bin"),data);
   }
  }
  public (int,int,byte[]) Bind(int mesh,int count){
   if(UnlitMeshes.Contains(mesh))return(-1,0,Array.Empty<byte>());
   if(!Streams.TryGetValue(mesh,out var data)||data.Length!=count*12)throw new InvalidDataException("Sky vertex light stream does not match mesh");
   return(-1,3,data);
  }
 }
 public static void Inspect(string input,string output){
  var cache=CacheFactory.ReadCacheFile(input);
  var scenario=cache.TagIndex.GetGlobalTag("scnr").ReadMetadata<ScenarioTag>();
  var rows=new List<object>();
  foreach(var reference in scenario.Skies){
   var tag=reference.SkyReference.Tag;
   if(tag==null)continue;
   var scenery=tag.ReadMetadata<SceneryTag>();
   var renderTag=scenery.Model.Tag.ReadMetadata<ModelTag>().RenderModel.Tag;
   var lights=new Lighting(cache,renderTag,Path.GetDirectoryName(Path.GetFullPath(output)));
   var render=scenery.ReadRenderModel();
   var model=((IContentProvider<Model>)render).GetContent();
   var points=model.Regions.SelectMany(r=>r.Permutations).SelectMany(p=>p.MeshIndices.SelectMany(id=>model.Meshes[id].GetPositions().Select(v=>Vector3.Transform(v,model.Meshes[id].PositionBounds.CreateExpansionMatrix()*p.GetFinalTransform())))).ToArray();
   using var reader=cache.CreateReader(cache.DefaultAddressTranslator);reader.Seek(tag.MetaPointer.Address,SeekOrigin.Begin);
   rows.Add(new{meshInfo=model.Meshes.Select(m=>new{m.VertexCount,colors=m.VertexBuffer.ColorChannels.Select(c=>new{c.Count,first=c.Count>0?new[]{c[0].X,c[0].Y,c[0].Z,c[0].W}:null}),segments=m.Segments.Select(s=>new{s.IndexLength,material=s.Material?.Name})}),lightingSections=lights.RawSections,tag=tag.TagName,id=tag.Id,defaultVariant=scenery.DefaultVariant.Value,rawHeader=Convert.ToBase64String(reader.ReadBytes(128)),bounds=new[]{new[]{points.Min(p=>p.X),points.Max(p=>p.X)},new[]{points.Min(p=>p.Y),points.Max(p=>p.Y)},new[]{points.Min(p=>p.Z),points.Max(p=>p.Z)}},regions=model.Regions.Select(r=>new{r.Name,permutations=r.Permutations.Select(p=>new{p.Name,meshes=p.MeshIndices.ToArray()})}),materials=model.EnumerateMaterials().Select(m=>{var compiled=m.Id>=0?cache.TagIndex[m.Id].ReadMetadata<AnimatedShader>().Properties[0]:null;return new{m.Name,m.Id,m.AlphaMode,native=MaterialLighting.Extract(cache,m.Id),animationRoutes=compiled==null?null:new{passes=compiled.Passes.Select(p=>new{p.Texture,p.Vertex,p.Pixel}),routes=compiled.Routes.Select(r=>new{r.Register,r.Function,r.Source})}};})});
  }
  File.WriteAllText(output,JsonSerializer.Serialize(new{source=input,skies=rows},new JsonSerializerOptions{WriteIndented=true}));
 }
}
internal class SkyRenderMetadata {
 [Offset(104)] public BlockCollection<SkySection> Sections{get;set;}=null!;
 [Offset(224)] public ResourceIdentifier Resource{get;set;}
}
[FixedSize(76)]internal class SkySection{[Offset(28)] public short Lighting{get;set;}}
internal class SkyScenarioReferences{
 [Offset(48,MaxVersion=(int)CacheType.MccHalo3U12)]
 [Offset(52,MinVersion=(int)CacheType.MccHalo3U12)]
 public BlockCollection<SkyReferenceBinding> Skies{get;set;}=null!;
}
[FixedSize(20)]internal class SkyReferenceBinding{[Offset(18)]public ushort ActiveBsps{get;set;}}


