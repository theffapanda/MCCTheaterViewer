// SPDX-License-Identifier: GPL-3.0-or-later
// Local equipment meshes and versioned Halo 3 MCC tag metadata; no game assets are embedded.
using System.IO;
using System.Numerics;
using System.Windows.Media.Imaging;
using Reclaimer.Blam.Common;
using Reclaimer.Blam.Halo3;
using Reclaimer.Blam.Utilities;
using Reclaimer.Geometry;
using Reclaimer.Geometry.Vectors;
using Reclaimer.IO;
using Reclaimer.Utilities;

internal sealed class EquipmentAssets
{
    readonly ICacheFile cache;readonly string output;readonly List<string> warnings;
    public EquipmentAssets(ICacheFile cache,string output,List<string> warnings){this.cache=cache;this.output=output;this.warnings=warnings;}
    public object Export(){
        if(!cache.Metadata.IsMcc || cache.CacheType<CacheType.MccHalo3U4)throw new InvalidDataException("Unsupported equipment layout");
        var definitions=new List<object>();
        foreach(var tag in cache.TagIndex.Where(t=>t.ClassCode=="eqip"&&Supported(t.TagName))){
            try{
                var data=tag.ReadMetadata<EquipmentTagData>();var parts=new List<object>();
                var render=data.ReadRenderModel();
                // Object-lighting binding identity: the render_model (mode) tag path exactly as
                // NativeLightingAssets writes query-object-bindings models[].tag (same cache tag name table).
                var renderModelName=data.Model.Tag?.ReadMetadata<ModelTag>().RenderModel.Tag?.TagName;
                if(render!=null){var model=((IContentProvider<Model>)render).GetContent();
                    foreach(var permutation in model.Regions.SelectMany(r=>r.Permutations.Take(1)))foreach(var meshId in permutation.MeshIndices){
                        var mesh=model.Meshes[meshId];if(mesh==null)continue;var transform=permutation.GetFinalTransform();
                        // Mesh positions are already in model bind space, as in ModelExport. Applying
                        // the node world transform again buries the powerup globe in its platform.
                        var positionTransform=mesh.PositionBounds.CreateExpansionMatrix()*transform;var uvTransform=mesh.TextureBounds.CreateExpansionMatrix();
                        var positions=mesh.GetPositions().ToArray();var normals=mesh.GetNormals()?.ToArray();var uvs=mesh.GetTexCoords()?.ToArray();
                        using var bytes=new MemoryStream();using(var writer=new BinaryWriter(bytes,System.Text.Encoding.UTF8,true))for(int i=0;i<positions.Length;i++){
                            var p=Vector3.Transform(positions[i],positionTransform);var n=normals==null?Vector3.UnitZ:Vector3.Normalize(Vector3.TransformNormal(normals[i],transform));var uv=uvs==null?Vector2.Zero:Vector2.Transform(uvs[i],uvTransform);
                            foreach(var v in new[]{p.X,p.Y,p.Z,n.X,n.Y,n.Z,uv.X,uv.Y}){if(!float.IsFinite(v))throw new InvalidDataException("Invalid equipment vertex");writer.Write(v);}
                        }
                        foreach(var segment in mesh.Segments){
                            var indices=mesh.GetTriangleIndicies(segment).ToArray();if(indices.Length%3!=0||indices.Any(i=>i<0||i>=positions.Length))throw new InvalidDataException("Invalid equipment indices");
                            using var indexBytes=new MemoryStream();using(var writer=new BinaryWriter(indexBytes,System.Text.Encoding.UTF8,true))foreach(var i in indices)writer.Write((uint)i);
                            var material=segment.Material;
                            parts.Add(new{vertices=Convert.ToBase64String(bytes.ToArray()),indices=Convert.ToBase64String(indexBytes.ToArray()),vertexCount=positions.Length,indexCount=indices.Length,baseMap=Texture(material,TextureUsage.Diffuse),emissiveMap=Texture(material,TextureUsage.SelfIllumination),alphaMode=material?.AlphaMode??"opaque",halogram=Halogram(material),nativeShader=NativeShader(material),material=MaterialIdentity(material)});
                        }
                    }
                }
                var role=tag.TagName.Contains("_equipment\\")?"carried":tag.TagName.Contains("powerup_")?"powerup":"deployed";
                definitions.Add(new{tagIndex=tag.Id,name=tag.TagName,renderModel=renderModelName,kind=Kind(tag.TagName),role,charges=data.Charges,duration=data.Duration,boundingRadius=data.BoundingRadius,boundingOffset=new[]{data.BoundingOffset.X,data.BoundingOffset.Y,data.BoundingOffset.Z},selfDestruct=data.Mines.FirstOrDefault()?.SelfDestruct,spawnedTag=data.Spawners.FirstOrDefault()?.Spawn.TagId,camoDuration=data.Invisibility.FirstOrDefault()?.Duration,camoFade=data.Invisibility.FirstOrDefault()?.Fade,parts,effects=new MapEffects(cache,output,warnings).ExportObject(tag),lights=data.Attachments.Where(a=>a.Type.IsValid&&a.Type.Tag.ClassCode=="ligh").Select(a=>Light(a,modelForMarkers:render==null?null:(IContentProvider<Model>)render)).ToArray(),
                    attachments=data.Attachments.Select(a=>new{tagIndex=a.Type.TagId,group=a.Type.IsValid?a.Type.Tag.ClassCode:null,marker=a.Marker.Value,primary=a.Primary.Value,secondary=a.Secondary.Value})});
            }catch(Exception e){warnings.Add("Equipment "+tag.TagName+": "+e.Message);}
        }
        var scenario=cache.TagIndex.GetGlobalTag("scnr").ReadMetadata<EquipmentScenario>();var palette=scenario.Palette.ToArray();
        var placements=scenario.Placements.Select((p,i)=>new{index=i,tagIndex=p.PaletteIndex>=0&&p.PaletteIndex<palette.Length?palette[p.PaletteIndex].TagReference.TagId:-1,position=new[]{p.Position.X,p.Position.Y,p.Position.Z},rotation=new[]{p.Rotation.X,p.Rotation.Y,p.Rotation.Z},scale=p.Scale});
        return new{schema="mcc-equipment-assets/v1",definitions,placements,limitations="Native meshes, bitmaps, particle models, full property functions and compiled GPU particle data. Render-model first permutations and conventional material lighting. Engine particle RNG state, wind/collision inputs, soft depth/edge fades, local-light evaluation and lens/screen effects remain incomplete. Native active-camo factors and overshield shader uploads require verified player state; they are not inferred from pickups, shield health or object disappearance."};
    }
    // The yellow multiplayer powerup gets its traits from the game variant.
    // Export its authored world object without assigning it a fixed coating.
    // Flare (superflare): deployed like the bubble shield; its "active" attachment effect holds the
    // superflare_bloom sefc (life 5 s, maximum distance 20) consumed by equipment-scene.js.
    static bool Supported(string name)=>name.Contains("regenerator")||name.Contains("powerdrain")||name.Contains("powerup_")||name.Contains("invisibility_equipment")||name.Contains("bubbleshield")||name.Contains("superflare");
    static string Kind(string name)=>name.Contains("bubbleshield")?"bubble-shield":name.Contains("superflare")?"flare":name.Contains("regenerator")?"regenerator":name.Contains("powerdrain")?"power-drain":name.Contains("powerup_red")?"overshield":name.Contains("powerup_blue")||name.Contains("invisibility_equipment")?"active-camo":name.Contains("powerup_yellow")?"custom-powerup":"powerup";
    object Light(FxAttachment attachment,IContentProvider<Model>? modelForMarkers){
        var data=attachment.Type.Tag.ReadMetadata<EquipmentNativeLight>();
        var origin=Vector3.Zero;
        if(modelForMarkers!=null&&!string.IsNullOrEmpty(attachment.Marker.Value)&&attachment.Marker.Value!="invalid"){
            var model=((IContentProvider<Model>)modelForMarkers).GetContent();var marker=model.Markers.FirstOrDefault(m=>m.Name==attachment.Marker.Value)?.Instances.FirstOrDefault();
            // A marker the object lacks resolves to node 0 (tag_test 0x140A3ABE0, 0x140A3ADA7..AE21).
            if(marker==null){if(model.Bones.Count>0)origin=Vector3.Transform(Vector3.Zero,model.GetBoneWorldTransform(0));}
            else{origin=marker.Position;if(marker.BoneIndex>=0&&marker.BoneIndex<model.Bones.Count)origin=Vector3.Transform(origin,model.GetBoneWorldTransform(marker.BoneIndex));}
        }
        return new{tagIndex=attachment.Type.TagId,name=attachment.Type.Tag.TagName,marker=attachment.Marker.Value,origin=new[]{origin.X,origin.Y,origin.Z},primary=attachment.Primary.Value,secondary=attachment.Secondary.Value,flags=data.Flags,type=data.Type,maximumDistance=data.MaximumDistance,distanceDiffusion=data.Diffusion,angularSmoothness=data.Smoothness,percentSpherical=data.Spherical,destroyAfter=data.DestroyAfter,color=Function(data.Color,true),intensity=Function(data.Intensity,false)};
    }
    object Function(EquipmentLightFunction function,bool color){
        if(function.Count<32||function.Count>65536)throw new InvalidDataException("Invalid equipment light function");
        using var reader=cache.CreateReader(cache.DefaultAddressTranslator);reader.Seek(function.Pointer.Address,SeekOrigin.Begin);var data=reader.ReadBytes(function.Count);
        var colors=new[]{16,4}.Select(offset=>{uint argb=BitConverter.ToUInt32(data,offset);return new[]{16,8,0}.Select(shift=>((argb>>shift)&255)/255f).ToArray();}).ToArray();
        return new{input=function.Input.Value,range=function.Range.Value,modifier=function.Modifier,modifierInput=function.ModifierInput.Value,data=Convert.ToBase64String(data),opcode=data[0],colorBounds=color?colors:null,scalarBounds=color?null:new[]{BitConverter.ToSingle(data,4),BitConverter.ToSingle(data,8)},requiresNativeEvaluator=data[0]==3};
    }
    // Material identity as the object-lighting bindings key it (halo3-playback-probes
    // material(model,index,name)): tag id, authored basename, render method group.
    object? MaterialIdentity(Material? material){
        if(material==null)return null;var t=cache.TagIndex[material.Id];
        return new{tagId=material.Id,name=t.TagName.Split('\\').Last(),group=t.ClassCode};
    }
    object? Halogram(Material? material){
        if(material==null||cache.TagIndex[material.Id].ClassCode!="rmhg")return null;
        var shader=cache.TagIndex[material.Id].ReadMetadata<ShaderTag>();var p=shader.ShaderProperties.Single();
        var template=p.TemplateReference.Tag.ReadMetadata<RenderMethodTemplateTag>();
        return new{parameters=MaterialLighting.Extract(cache,material.Id),maps=template.Usages.Select(u=>u.Value).Distinct().ToDictionary(u=>u,u=>ExportTexture(MaterialLighting.Map(cache,material.Id,u))),options=shader.ShaderOptions.Select(o=>o.OptionIndex).ToArray(),constants=template.Arguments.Select((a,i)=>(a.Value,p.TilingData[i])).ToDictionary(a=>a.Value,a=>new[]{a.Item2.X,a.Item2.Y,a.Item2.Z,a.Item2.W})};
    }
    // Object shaders (rmsh) by their compiled template: every texture slot with the
    // sampler word the native binds (texture constant +0x12 packed address U/V, +0x13
    // filter, +0x16 transform index; TagTool RenderMethodPostprocessBlock.TextureConstant,
    // MCC Halo3Retail size 0x1C), plus compiled arguments, options and animated
    // functions (MaterialLighting.Extract). Regenerator gem: illum_detail self-illum,
    // self_illum_intensity animated by object function "active".
    // A shader this exporter cannot read is reported on its part, never fatal to the equipment.
    object? NativeShader(Material? material){try{return ReadNativeShader(material);}catch(Exception e){return new{unsupported=e.Message};}}
    object? ReadNativeShader(Material? material){
        if(material==null||cache.TagIndex[material.Id].ClassCode!="rmsh")return null;
        var tag=cache.TagIndex[material.Id];var shader=tag.ReadMetadata<ShaderTag>();if(shader.ShaderProperties.Count!=1)return null;
        var p=shader.ShaderProperties[0];var template=p.TemplateReference.Tag.ReadMetadata<RenderMethodTemplateTag>();
        var samplers=tag.ReadMetadata<EquipmentShaderSamplers>().Properties[0].Maps;
        if(template.Usages.Count!=p.ShaderMaps.Count||samplers.Count!=p.ShaderMaps.Count)throw new InvalidDataException("Equipment shader texture constants differ from its template: "+tag.TagName);
        var maps=new Dictionary<string,object?>();
        for(int i=0;i<template.Usages.Count;i++){
            object? texture;
            try{texture=ExportTexture(MaterialLighting.Map(cache,material.Id,template.Usages[i].Value));}
            catch(Exception e){texture=new{unsupported=e.Message};}
            maps[template.Usages[i].Value]=new{texture,addressUV=samplers[i].AddressUV,filterMode=samplers[i].FilterMode,transformIndex=samplers[i].TransformIndex};
        }
        return new{schema="halo3-native-equipment-shader/v1",tag=tag.TagName,parameters=MaterialLighting.Extract(cache,material.Id),maps};
    }
    object? Texture(Material? material,string usage){
        return ExportTexture(material?.TextureMappings.FirstOrDefault(t=>t.Usage==usage));
    }
    object? ExportTexture(TextureMapping? binding){
        if(binding?.Texture is not Texture texture)return null;
        var file="texture-"+texture.Id+".png";
        if(!File.Exists(Path.Combine(output,file))){var image=texture.GetDds().ToBitmapSource();var encoder=new PngBitmapEncoder();encoder.Frames.Add(BitmapFrame.Create(image));using var dest=File.Create(Path.Combine(output,file));encoder.Save(dest);}
        // PNG keeps stored texels; the native view (halo3.dll 1802A233C) says whether sampling decodes sRGB.
        var native=texture.ContentProvider is BitmapTag bitmap&&bitmap.Bitmaps.Count>0?NativeLightingAssets.NativeBitmapView(bitmap):null;
        return new{url=file,gamma=texture.Gamma,tiling=new[]{binding.Tiling.X,binding.Tiling.Y},formatValue=native?["formatValue"],curveValue=native?["curveValue"],view=native?["view"]};
    }
}
internal class EquipmentTagData:ObjectTag{
    [Offset(4)]public float BoundingRadius{get;set;}
    [Offset(8)]public RealVector3 BoundingOffset{get;set;}
    [Offset(396)]public float Duration{get;set;}
    [Offset(404)]public short Charges{get;set;}
    [Offset(188)]public BlockCollection<FxAttachment> Attachments{get;set;}=null!;
    [Offset(444)]public BlockCollection<EquipmentSpawn> Spawners{get;set;}=null!;
    [Offset(456)]public BlockCollection<EquipmentMine> Mines{get;set;}=null!;
    [Offset(492)]public BlockCollection<EquipmentInvisibility> Invisibility{get;set;}=null!;
}
internal class EquipmentShaderSamplers{[Offset(40)]public BlockCollection<EquipmentShaderProperties> Properties{get;set;}=null!;}
[FixedSize(132)]internal class EquipmentShaderProperties{[Offset(16)]public BlockCollection<EquipmentShaderSampler> Maps{get;set;}=null!;}
[FixedSize(28)]internal class EquipmentShaderSampler{[Offset(18)]public byte AddressUV{get;set;}[Offset(19)]public byte FilterMode{get;set;}[Offset(22)]public sbyte TransformIndex{get;set;}}
internal class EquipmentNativeLight{
    [Offset(0)]public uint Flags{get;set;} [Offset(4)]public short Type{get;set;}
    [Offset(8)]public float MaximumDistance{get;set;}
    [Offset(24)]public EquipmentLightFunction Color{get;set;}=null!;
    [Offset(60)]public EquipmentLightFunction Intensity{get;set;}=null!;
    [Offset(112)]public float Diffusion{get;set;} [Offset(116)]public float Smoothness{get;set;}
    [Offset(120)]public float Spherical{get;set;} [Offset(124)]public float DestroyAfter{get;set;}
}
[FixedSize(36)]internal class EquipmentLightFunction{
    [Offset(0)]public StringId Input{get;set;} [Offset(4)]public StringId Range{get;set;}
    [Offset(8)]public short Modifier{get;set;} [Offset(12)]public StringId ModifierInput{get;set;}
    [Offset(16)]public int Count{get;set;} [Offset(28)]public Pointer Pointer{get;set;}
}
[FixedSize(52)]internal class EquipmentSpawn{[Offset(0)]public TagReference Spawn{get;set;}}
[FixedSize(48)]internal class EquipmentMine{[Offset(36)]public float SelfDestruct{get;set;}}
[FixedSize(8)]internal class EquipmentInvisibility{[Offset(0)]public float Duration{get;set;}[Offset(4)]public float Fade{get;set;}}
internal class EquipmentScenario{
    [Offset(252)]public BlockCollection<EquipmentPlacement> Placements{get;set;}=null!;
    [Offset(264)]public BlockCollection<ObjectPaletteBlock> Palette{get;set;}=null!;
}
[FixedSize(140)]internal class EquipmentPlacement{
    [Offset(0)]public short PaletteIndex{get;set;}
    [Offset(8)]public RealVector3 Position{get;set;}
    [Offset(20)]public RealVector3 Rotation{get;set;}
    [Offset(32)]public float Scale{get;set;}
}
