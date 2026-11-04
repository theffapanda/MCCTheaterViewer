// SPDX-License-Identifier: GPL-3.0-or-later
using System.IO;
using System.Text.Json;
using Reclaimer.Blam.Common;
using Reclaimer.Blam.Utilities;
using Reclaimer.IO;

// Assembly Halo3 skya and Halo3MCC scnr/sbsp layouts. This preserves authored
// settings and cluster indices, not a guessed camera-cluster blend result.
internal static class AtmosphereData
{
 public static void Inspect(string input,string output){var c=CacheFactory.ReadCacheFile(input);File.WriteAllText(output,JsonSerializer.Serialize(Read(c),new JsonSerializerOptions{WriteIndented=true}));}
 // Patchy fog bitmap transport, identical to decorator textures (DecoratorAssets.cs): the source
 // DDS through the surface prototype, else the PNG conversion. PatchyFogPS samples it at stage 0
 // (tag_test 1408FC41F/1408FC42B: address 0 = wrap, filter 2) and reads channel .x.
 public static Func<IIndexItem,object?> FogTextureExporter(TexturePreparation textures,SurfaceTexturePrototype surfaces,Dictionary<int,string> textureFiles,Dictionary<string,string> textureIdentities,string output,List<string> warnings)=>tag=>{
  try{
   var bitmap=tag.ReadMetadata<Reclaimer.Blam.Halo3.BitmapTag>();
   var texture=new Reclaimer.Geometry.Texture{Id=tag.Id,ContentProvider=bitmap,Gamma=((Reclaimer.Drawing.IBitmap)bitmap).GetSubmapGamma(0)};
   if(!textureFiles.TryGetValue(texture.Id,out var file)){
    var nativeFile=surfaces.TryExport(texture);
    if(nativeFile!=null){file=nativeFile;textureIdentities[file]=SurfaceTexturePrototype.Hash(Path.Combine(output,file));}
    else{file=$"texture-{texture.Id}.png";textureIdentities[file]=textures.Export(texture,Path.Combine(output,file));}
    textureFiles.Add(texture.Id,file);
   }
   return new{url=file,gamma=texture.Gamma,tag=tag.TagName,format=bitmap.Bitmaps.Count>0?bitmap.Bitmaps[0].BitmapFormat.ToString():null};
  }catch(Exception e){warnings.Add("Patchy fog bitmap "+tag.TagName+": "+e.Message);return null;}
 };
 public static object Read(ICacheFile c,Func<IIndexItem,object?>? fogTexture=null){
  if(!c.Metadata.IsMcc||c.CacheType<CacheType.MccHalo3U4)throw new InvalidDataException("MCC Halo 3 atmosphere layout required");
  var scnr=c.TagIndex.GetGlobalTag("scnr").ReadMetadata<AtmosphereScenario>();
  // Native 1c4a24 follows the BSP's scenario sky to the render model and
  // takes the final LightgenLights entry. Missing authored lights use the
  // native white/downward defaults; these are not camera-cluster sky indices.
  object Sun(AtmosphereScenarioBsp b,int index){
   float[] color={1,1,1},direction={0,0,-1};string? source=null;
   if(b.SkyIndex>=0&&b.SkyIndex<scnr.Skies.Count){var skyRef=scnr.Skies[b.SkyIndex].Reference;
    if(skyRef.IsValid){var model=skyRef.Tag.ReadMetadata<AtmosphereSkyObject>().Model;
     if(model.IsValid){var render=model.Tag.ReadMetadata<AtmosphereSkyModel>().RenderModel;
      if(render.IsValid){var lights=render.Tag.ReadMetadata<AtmosphereRenderModel>().Lights;
       if(lights.Count>0){var light=lights[^1];color=new[]{(light.R*light.Magnitude)*.2f,(light.G*light.Magnitude)*.2f,(light.B*light.Magnitude)*.2f};direction=new[]{light.X,light.Y,light.Z};source=render.Tag.TagName;}
      }
     }
    }
   }
   if(!color.Concat(direction).All(float.IsFinite))throw new InvalidDataException("Nonfinite native sky light");
   return new{bsp=index,skyIndex=b.SkyIndex,color,direction,source,resolved=true};
  }
  var realSuns=scnr.StructureBsps.Select(Sun).ToArray();
  var settings=new List<object>();object? controls=null;
  if(scnr.Sky.IsValid){
   if(scnr.Sky.Tag.ClassCode!="skya")throw new InvalidDataException("Sky parameters reference is not skya");
   var sky=scnr.Sky.Tag.ReadMetadata<AtmosphereSky>();
   // Patchy fog sky-level inputs (tag_test 1408FC2E0 / halo3.dll 18029CF98): skya +0x04 fog bitmap
   // (gate: bitmap set), +0x14 texture repeat rate, +0x18 distance between sheets, +0x1C depth fade
   // factor; +0x2C/+0x30 transparent sort distance/layer place the pass (1408DAF16..1408DB001).
   controls=new{flags=sky.Flags,clusterSearchRadius=sky.ClusterSearchRadius,falloffStartDistance=sky.FalloffStartDistance,distanceFalloffPower=sky.DistanceFalloffPower,
    patchyFog=new{bitmap=sky.FogBitmap.IsValid?sky.FogBitmap.Tag.TagName:null,texture=sky.FogBitmap.IsValid&&fogTexture!=null?fogTexture(sky.FogBitmap.Tag):null,
     textureRepeatRate=sky.TextureRepeatRate,distanceBetweenSheets=sky.DistanceBetweenSheets,depthFadeFactor=sky.DepthFadeFactor,
     transparentSortDistance=sky.TransparentSortDistance,transparentSortLayer=sky.TransparentSortLayer}};
   for(int i=0;i<sky.Settings.Count;i++){var a=sky.Settings[i];using var r=c.CreateReader(c.DefaultAddressTranslator);r.Seek(sky.SettingsPointer.Address+i*0xa4,SeekOrigin.Begin);var b=r.ReadBytes(0xa4);
    float F(int o)=>BitConverter.ToSingle(b,o);float[] V(int o)=>new[]{F(o),F(o+4),F(o+8)};
    for(int o=8;o<=0x88;o+=4)if(!float.IsFinite(F(o)))throw new InvalidDataException("Nonfinite atmosphere coefficient");
    settings.Add(new{index=i,name=a.Name.Value,flags=BitConverter.ToUInt16(b,0),sunPitch=F(8),sunHeading=F(12),sunColor=V(16),sunIntensity=F(28),seaLevel=F(32),rayleighHeight=F(36),mieHeight=F(40),rayleighMultiplier=F(44),mieMultiplier=F(48),sunPhase=F(52),desaturation=F(56),distanceBias=F(60),maxThickness=F(64),betaM=V(68),betaP=V(80),betaMTheta=V(92),betaPTheta=V(104),sheetDensity=F(116),fullIntensityHeight=F(120),halfIntensityHeight=F(124),wind=V(128),weatherEffect=a.WeatherEffect.IsValid?a.WeatherEffect.Tag.TagName:null,raw=Convert.ToBase64String(b)});
   }
  }
  object Palette(BlockCollection<AtmospherePalette> p)=>p.Select(a=>new{name=a.Name.Value,setting=a.Setting}).ToArray();
  // halo3.dll 2b7914: the object minimum-lighting scalar is
  // chmt[objectType] from scenario+0x690, unless the current zone set
  // (scenario+0x58, stride 0x28) has a non-negative short at +0x24 selecting
  // scenario+0x6A0[index] (stride 0x10) whose tag datum is not NONE.
  // chmt+0 is a block of 4-byte reals indexed by object type (H3EK:
  // per_object_type_relative_min_luminance_block, "min luminance").
  object? Mountain(TagReference r){
   if(!r.IsValid)return null;if(r.Tag.ClassCode!="chmt")throw new InvalidDataException("Chocolate mountain reference is not chmt");
   var m=r.Tag.ReadMetadata<AtmosphereChocolateMountain>().Settings.Select(s=>s.MinLuminance).ToArray();
   if(!m.All(float.IsFinite))throw new InvalidDataException("Nonfinite chmt min luminance");return new{tag=r.Tag.TagName,minLuminance=m};
  }
  var minimumLuminance=new{schema="halo3-min-luminance/v1",source="halo3.dll 2b7914",defaultMountain=Mountain(scnr.ChocolateMountain),
   mountains=scnr.ChocolateMountains.Select((m,i)=>new{index=i,mountain=Mountain(m.Reference)}).ToArray(),
   zoneSets=scnr.ZoneSets.Select((z,i)=>new{index=i,mountainIndex=z.MountainIndex}).ToArray()};
  var bsps=c.TagIndex.Where(t=>t.ClassCode=="sbsp").Select(t=>{var b=t.ReadMetadata<AtmosphereBsp>();return new{tag=t.TagName,palette=Palette(b.Palette),clusters=b.Clusters.Select((x,i)=>new{index=i,sky=x.Sky,atmosphere=x.Atmosphere,cameraFx=x.CameraFx})};}).ToArray();
  return new{schema="mcc-atmosphere-authored/v1",resolvedFrameState=false,skyTag=scnr.Sky.IsValid?scnr.Sky.Tag.TagName:null,controls,settings,realSuns,scenarioPalette=Palette(scnr.Palette),bsps,minimumLuminance,limitations="Native camera cluster and weighted aerial atmosphere are implemented for seam-free BSPs. Active BSP masks are required for multi-BSP scenes. Patchy fog uses controls.patchyFog (halo3-patchy-fog.js); weather remains a separate pass."};
 }
}
internal class AtmosphereScenario{[Offset(0x18)]public BlockCollection<AtmosphereScenarioBsp> StructureBsps{get;set;}=null!;[Offset(0x58)]public BlockCollection<AtmosphereZoneSet> ZoneSets{get;set;}=null!;[Offset(0x690)]public TagReference ChocolateMountain{get;set;}[Offset(0x6a0)]public BlockCollection<AtmosphereMountainReference> ChocolateMountains{get;set;}=null!;[Offset(0x34)]public BlockCollection<AtmosphereScenarioSky> Skies{get;set;}=null!;[Offset(0x680)]public TagReference Sky{get;set;}[Offset(0x4f0)]public BlockCollection<AtmospherePalette> Palette{get;set;}=null!;}
[FixedSize(0x28)]internal class AtmosphereZoneSet{[Offset(0x24)]public short MountainIndex{get;set;}}
[FixedSize(0x10)]internal class AtmosphereMountainReference{[Offset(0)]public TagReference Reference{get;set;}}
internal class AtmosphereChocolateMountain{[Offset(0)]public BlockCollection<AtmosphereMinLuminance> Settings{get;set;}=null!;}
[FixedSize(4)]internal class AtmosphereMinLuminance{[Offset(0)]public float MinLuminance{get;set;}}
[FixedSize(0x6c)]internal class AtmosphereScenarioBsp{[Offset(0x42)]public short SkyIndex{get;set;}}
[FixedSize(0x14)]internal class AtmosphereScenarioSky{[Offset(0)]public TagReference Reference{get;set;}}
internal class AtmosphereSkyObject{[Offset(0x34)]public TagReference Model{get;set;}}
internal class AtmosphereSkyModel{[Offset(0)]public TagReference RenderModel{get;set;}}
internal class AtmosphereRenderModel{[Offset(0xe8)]public BlockCollection<AtmosphereLightgen> Lights{get;set;}=null!;}
[FixedSize(0x1c)]internal class AtmosphereLightgen{
 [Offset(0)]public float X{get;set;}[Offset(4)]public float Y{get;set;}[Offset(8)]public float Z{get;set;}
 [Offset(12)]public float R{get;set;}[Offset(16)]public float G{get;set;}[Offset(20)]public float B{get;set;}[Offset(24)]public float Magnitude{get;set;}
}
internal class AtmosphereSky{[Offset(0)]public ushort Flags{get;set;}[Offset(4)]public TagReference FogBitmap{get;set;}[Offset(0x14)]public float TextureRepeatRate{get;set;}[Offset(0x18)]public float DistanceBetweenSheets{get;set;}[Offset(0x1c)]public float DepthFadeFactor{get;set;}
 [Offset(0x20)]public float ClusterSearchRadius{get;set;}[Offset(0x24)]public float FalloffStartDistance{get;set;}[Offset(0x28)]public float DistanceFalloffPower{get;set;}
 [Offset(0x2c)]public float TransparentSortDistance{get;set;}[Offset(0x30)]public sbyte TransparentSortLayer{get;set;}
 [Offset(0x34)]public BlockCollection<AtmosphereSetting> Settings{get;set;}=null!;[Offset(0x38)]public Pointer SettingsPointer{get;set;}}
[FixedSize(0xa4)]internal class AtmosphereSetting{[Offset(4)]public StringId Name{get;set;}[Offset(0x8c)]public TagReference WeatherEffect{get;set;}}
[FixedSize(8)]internal class AtmospherePalette{[Offset(0)]public StringId Name{get;set;}[Offset(4)]public short Setting{get;set;}}
internal class AtmosphereBsp{[Offset(0x94)]public BlockCollection<AtmospherePalette> Palette{get;set;}=null!;[Offset(0xc4)]public BlockCollection<AtmosphereCluster> Clusters{get;set;}=null!;}
[FixedSize(0x118)]internal class AtmosphereCluster{[Offset(0x18)]public sbyte Sky{get;set;}[Offset(0x19)]public sbyte Atmosphere{get;set;}[Offset(0x1a)]public sbyte CameraFx{get;set;}}
