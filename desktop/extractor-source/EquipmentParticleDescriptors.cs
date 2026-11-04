// SPDX-License-Identifier: GPL-3.0-or-later
// MCC H3 layout independently checked with TagTool. Preserve native functions,
// inputs, random ranges and compiled GPU properties instead of a mean profile.
using System.IO;
using System.Numerics;
using Reclaimer.Blam.Common;
using Reclaimer.Geometry.Vectors;
using Reclaimer.Geometry;
using Reclaimer.Blam.Halo3;
using Reclaimer.Blam.Utilities;
using Reclaimer.Utilities;
using System.Reflection;
using Reclaimer.IO;

internal sealed class EquipmentParticleDescriptors {
 readonly ICacheFile cache;
 readonly Func<FxTexture,string> texture;
 public EquipmentParticleDescriptors(ICacheFile cache,Func<FxTexture,string> texture){this.cache=cache;this.texture=texture;}
 internal object Property(FxProperty p){
  if(p.Count<0||p.Count>65536)throw new InvalidDataException("Invalid native equipment property size");
  byte[] bytes=Array.Empty<byte>();
  if(p.Count>0){using var r=cache.CreateReader(cache.DefaultAddressTranslator);r.Seek(p.Pointer.Address,SeekOrigin.Begin);bytes=r.ReadBytes(p.Count);}
  return new{input=p.Input,range=p.Range,modifier=p.Modifier,modifierInput=p.ModifierInput,constant=p.Constant,data=Convert.ToBase64String(bytes)};
 }
 static float[] Vector(RealVector3 v)=>new[]{v.X,v.Y,v.Z};
 public object Layer(IIndexItem effect,int eventIndex,int systemIndex,int emitterIndex,FxEvent ev,FxSystem system,FxEmitter e,FxParticle p,Matrix4x4 basis,float delay,float duration,string texture){
  var gpu=new{properties=e.Gpu.Properties.Select(v=>v.Values).ToArray(),functions=e.Gpu.Functions.Select(v=>v.Values).ToArray(),colors=e.Gpu.Colors.Select(v=>v.Values).ToArray(),usedStates=e.Gpu.UsedStates};
  if(gpu.properties.Length!=13||gpu.functions.Any(f=>f.Length!=16))throw new InvalidDataException("Invalid native particle GPU properties");
  return new{schema="halo3-native-equipment-layer/v1",effectTag=effect.Id,effectFlags=effect.ReadMetadata<FxEffect>().Flags,eventIndex,systemIndex,emitterIndex,eventDelay=new[]{ev.DelayLow,ev.DelayHigh},eventDuration=new[]{ev.DurationLow,ev.DurationHigh},delay,duration,timed=effect.ReadMetadata<FxEffect>().Loop<0,
   source=system.Particle.Tag.TagName,particleTag=system.Particle.TagId,emitter=e.Name.Value,shape=e.Shape,coordinateSystem=system.Coordinates,systemFlags=system.Flags,appearanceFlags=p.AppearanceFlags,animationFlags=p.AnimationFlags,nearRange=system.NearRange,nearCutoff=system.NearCutoff,edgeRange=p.EdgeRange,edgeCutoff=p.EdgeCutoff,curvature=p.Curvature,style=p.Style,particleModel=p.ParticleModel.IsValid?p.ParticleModel.TagId:(int?)null,
   basis=new[]{basis.M11,basis.M12,basis.M13,basis.M14,basis.M21,basis.M22,basis.M23,basis.M24,basis.M31,basis.M32,basis.M33,basis.M34,basis.M41,basis.M42,basis.M43,basis.M44},
   properties=new{count=Property(e.Count),maxCount=Property(e.MaxCount),rate=Property(e.Rate),life=Property(e.Life),velocity=Property(e.Velocity),radius=Property(e.Radius),angle=Property(e.Angle),axisAngle=Property(e.AxisAngle),translation=Property(e.Translation),direction=Property(e.DirectionMapping),rotation=Property(e.Rotation),rotationRate=Property(e.RotationRate),animationRate=Property(p.AnimationRate)},
   translationStart=Vector(e.Start),translationEnd=Vector(e.End),directionStart=new[]{e.Yaw,e.Pitch,0f},directionEnd=Vector(e.DirectionEnd),accelerationStart=Vector(e.AccelerationStart),accelerationEnd=Vector(e.AccelerationEnd),acceleration=Property(e.Acceleration),
   movement=new{flags=e.Movement.Flags,controllers=e.Movement.Controllers.Select(m=>new{type=m.Type,flags=m.Flags,parameters=m.Parameters.Select(v=>new{id=v.Id,property=Property(v.Property)})})},
   gpu,model=p.ParticleModel.IsValid?Model(p.ParticleModel.Tag):null,texture,blend=p.Shaders.FirstOrDefault()?.Blend??9,shaderOptions=p.ShaderOptions.Select(o=>o.OptionIndex).ToArray(),shaderConstants=p.Shaders.First().Template.Tag.ReadMetadata<RenderMethodTemplateTag>().Arguments.Zip(p.Shaders.First().Constants).ToDictionary(v=>v.First.Value,v=>v.Second.Values),shaderTextures=p.Shaders.First().Textures.Select(t=>t.Bitmap.IsValid?new{file=this.texture(t),transform=t.TransformIndex>=0?p.Shaders.First().Constants[t.TransformIndex].Values:new[]{1f,1f,0f,0f}}:null).ToArray(),uvScroll=new[]{e.ScrollU,e.ScrollV},frames=p.Frames.Skip(1).Select(v=>v.Values).ToArray(),spriteBounds=p.Sprites.Select(v=>v.Values).ToArray()};
 }
 object Model(IIndexItem tag){try{return ReadModel(tag);}catch(Exception ex){throw new InvalidDataException("Particle model "+tag.Id+": "+ex.ToString());}}
 object ReadModel(IIndexItem tag){
  var data=tag.ReadMetadata<EquipmentParticleModel>();
  var meshes=ReadParticleMeshes(data);
  var model=new Model();model.Meshes.AddRange(meshes);
  if(data.Bounds.Count>0){var b=data.Bounds[0];model.SetCompressionBounds(new RealBounds3D(b.XBounds,b.YBounds,b.ZBounds),new RealBounds2D(b.UBounds,b.VBounds));}
  return new{tagIndex=tag.Id,variants=data.Variants.Select(v=>v.Values).ToArray(),parts=model.Meshes.Select(mesh=>{
   var points=mesh.GetPositions().ToArray();var uvs=mesh.GetTexCoords()?.ToArray();var normals=mesh.GetNormals()?.ToArray();
   using var vertices=new MemoryStream();using(var w=new BinaryWriter(vertices,System.Text.Encoding.UTF8,true))for(int i=0;i<points.Length;i++){
    var pos=Vector3.Transform(points[i],mesh.PositionBounds.CreateExpansionMatrix());var uv=uvs==null?Vector2.Zero:Vector2.Transform(uvs[i],mesh.TextureBounds.CreateExpansionMatrix());var n=normals==null?Vector3.UnitZ:(Vector3)normals[i];
    foreach(var f in new[]{pos.X,pos.Y,pos.Z,n.X,n.Y,n.Z,uv.X,uv.Y})w.Write(f);
   }
   var indices=mesh.Segments.SelectMany(s=>mesh.GetTriangleIndicies(s)).ToArray();using var buffer=new MemoryStream();using(var w=new BinaryWriter(buffer,System.Text.Encoding.UTF8,true))foreach(var i in indices)w.Write((uint)i);
   return new{vertices=Convert.ToBase64String(vertices.ToArray()),indices=Convert.ToBase64String(buffer.ToArray()),vertexCount=points.Length,indexCount=indices.Length};
  }).ToArray()};
 }
 List<Mesh> ReadParticleMeshes(EquipmentParticleModel data){
  // Existing Reclaimer resource addressing/index decoding. MCC particle-model
  // vertices are Float3/Float2/Float3 (32 bytes), independently verified against
  // TagTool VertexStreamHalo3RetailMCC.ReadParticleModelVertex.
  var gestalt=cache.TagIndex.GetGlobalTag("zone").ReadMetadata<CacheFileResourceGestaltTag>();
  var entry=gestalt.ResourceEntries[data.Resource.ResourceIndex];VertexBufferInfo[] vertices;IndexBufferInfo[] indices;
  using(var cr=cache.CreateReader(cache.DefaultAddressTranslator))using(var r=cr.CreateVirtualReader(gestalt.FixupDataPointer.Address)){
   r.Seek(entry.FixupOffset+entry.FixupSize-24,SeekOrigin.Begin);int vc=r.ReadInt32();r.Seek(8,SeekOrigin.Current);int ic=r.ReadInt32();
   r.Seek(entry.FixupOffset,SeekOrigin.Begin);vertices=r.ReadArray<VertexBufferInfo>(vc);r.Seek(vc*12,SeekOrigin.Current);indices=r.ReadArray<IndexBufferInfo>(ic);
  }
  var builder=new XmlVertexBuilder("<VertexDefinitions><vertex type='0x03' name='s_particle_model_vertex'><value stream='0' offset='0x0' type='Float32_3' usage='position' usageIndex='0'/><value stream='0' offset='0xC' type='Float32_2' usage='texcoords' usageIndex='0'/><value stream='0' offset='0x14' type='Float32_3' usage='normal' usageIndex='0'/></vertex></VertexDefinitions>");
  var result=new List<Mesh>();using var stream=new MemoryStream(data.Resource.ReadData(PageType.Auto));using var reader=new EndianReader(stream,cache.ByteOrder);
  foreach(var section in data.Sections){
   if(section.VertexFormat!=3)throw new InvalidDataException("Unsupported native particle model format");
   var v=vertices[section.VertexBufferIndex];if(v.DataLength!=v.VertexCount*32)throw new InvalidDataException("Invalid MCC particle vertex stride");
   reader.Seek(entry.ResourceFixups[section.VertexBufferIndex].MaskedOffset,SeekOrigin.Begin);var vb=builder.CreateVertexBuffer(3,v.VertexCount,reader.ReadBytes(v.DataLength));
   IndexBuffer ib;
   if(section.IndexBufferIndex<0||section.Flags.HasFlag(Reclaimer.Blam.Halo3.MeshFlags.MeshIsUnindexed)){using var bytes=new MemoryStream();using(var w=new BinaryWriter(bytes,System.Text.Encoding.UTF8,true))for(int i=0;i<v.VertexCount;i++)w.Write((uint)i);ib=new IndexBuffer(bytes.ToArray(),typeof(int)){Layout=section.IndexFormat};}
   else{var idx=indices[section.IndexBufferIndex];reader.Seek(entry.ResourceFixups[vertices.Length*2+section.IndexBufferIndex].MaskedOffset,SeekOrigin.Begin);ib=new IndexBuffer(reader.ReadBytes(idx.DataLength),v.VertexCount>ushort.MaxValue?typeof(int):typeof(ushort)){Layout=idx.IndexFormat};}
   var mesh=new Mesh{VertexBuffer=vb,IndexBuffer=ib};
   if(section.Submeshes.Any(s=>s.IndexLength>0))mesh.Segments.AddRange(section.Submeshes.Select(s=>new MeshSegment{IndexStart=s.IndexStart,IndexLength=s.IndexLength}));
   else{foreach(var variant in data.Variants.Skip(1)){var vtx=variant.Values;mesh.Segments.Add(new MeshSegment{IndexStart=(int)vtx[0],IndexLength=(int)(vtx[1]-vtx[0])+1});}}
   result.Add(mesh);
  }return result;
 }
}
[FixedSize(144)]internal class EquipmentParticleModel{
 [Offset(4)]public BlockCollection<SectionBlock> Sections{get;set;}=null!;
 [Offset(16)]public BlockCollection<BoundingBoxBlock> Bounds{get;set;}=null!;
 [Offset(76)]public BlockCollection<NodeMapBlock> NodeMaps{get;set;}=null!;
 [Offset(124)]public ResourceIdentifier Resource{get;set;}
 [Offset(132)]public BlockCollection<FxParticleRectangle> Variants{get;set;}=null!;
}
[FixedSize(32)]internal class EquipmentParticleMovement{
 [Offset(16)]public uint Flags{get;set;}[Offset(20)]public BlockCollection<EquipmentMovementController> Controllers{get;set;}=null!;
}
[FixedSize(24)]internal class EquipmentMovementController{
 [Offset(0)]public short Type{get;set;}[Offset(2)]public byte Flags{get;set;}[Offset(4)]public BlockCollection<EquipmentMovementParameter> Parameters{get;set;}=null!;
}
[FixedSize(36)]internal class EquipmentMovementParameter{
 [Offset(0)]public int Id{get;set;}[Offset(4)]public FxProperty Property{get;set;}=null!;
}
[FixedSize(48)]internal class EquipmentGpuData{
 [Offset(8)]public uint UsedStates{get;set;}
 [Offset(12)]public BlockCollection<FxParticleRectangle> Properties{get;set;}=null!;
 [Offset(24)]public BlockCollection<EquipmentGpuFunction> Functions{get;set;}=null!;
 [Offset(36)]public BlockCollection<FxParticleRectangle> Colors{get;set;}=null!;
}
[FixedSize(64)]internal class EquipmentGpuFunction{
 [Offset(0)]public FxParticleRectangle A{get;set;}=null!;[Offset(16)]public FxParticleRectangle B{get;set;}=null!;
 [Offset(32)]public FxParticleRectangle C{get;set;}=null!;[Offset(48)]public FxParticleRectangle D{get;set;}=null!;
 public float[] Values=>A.Values.Concat(B.Values).Concat(C.Values).Concat(D.Values).ToArray();
}
