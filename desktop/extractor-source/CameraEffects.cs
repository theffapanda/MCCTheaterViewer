// SPDX-License-Identifier: GPL-3.0-or-later
using System.IO;
using System.Text.Json;
using Reclaimer.Blam.Common;
using Reclaimer.Blam.Halo3;
using Reclaimer.IO;
using System.Security.Cryptography;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using Reclaimer.Geometry;
using Reclaimer.Blam.Utilities;

internal static class CameraEffects
{
 public static object ExportMeter(ICacheFile cache,string output){
  // Native 0x29af9e..0x29aff8: matg rasterizer reference, default bitmap
  // slot7 when count>7, otherwise slot0. Retail slot numbers differ from
  // the cross-version enum names; do not choose a bitmap by its tag name.
  var globals=cache.TagIndex.GetGlobalTag("matg").ReadMetadata<CameraGlobals>();
  if(!globals.Rasterizer.IsValid)throw new InvalidDataException("Missing native rasterizer globals");
  var defaults=globals.Rasterizer.Tag.ReadMetadata<CameraRaster>().Defaults;
  if(defaults.Count==0)throw new InvalidDataException("Missing native meter default bitmap");
  var slot=defaults.Count>7?7:0;var reference=defaults[slot].Reference;
  if(!reference.IsValid||reference.Tag.ClassCode!="bitm")throw new InvalidDataException("Invalid native meter bitmap reference");
  var bitmap=reference.Tag.ReadMetadata<BitmapTag>();
  if(bitmap.Bitmaps.Count!=1)throw new InvalidDataException("Unsupported native meter bitmap submaps");
  var image=new FormatConvertedBitmap(bitmap.ToDds(0).ToBitmapSource(),PixelFormats.Bgra32,null,0);
  var pixels=new byte[checked(image.PixelWidth*image.PixelHeight*4)];image.CopyPixels(pixels,image.PixelWidth*4,0);
  for(int i=0;i<pixels.Length;i+=4)(pixels[i],pixels[i+2])=(pixels[i+2],pixels[i]);
  var file="exposure-weight.bin";File.WriteAllBytes(Path.Combine(output,file),pixels);
  return new{schema="mcc-exposure-weight/v1",file,width=image.PixelWidth,height=image.PixelHeight,format="RGBA8_UNORM",channel="green",slot,tag=reference.Tag.TagName,id=reference.TagId,sha256=Convert.ToHexString(SHA256.HashData(pixels)).ToLowerInvariant(),source="halo3.dll RVA29af9e-29aff8"};
 }
 // Authored motion blur inputs, unmodified. halo3.dll 18028D416..18028D47A (tag_test
 // 1408D59EC..1408D5A50) resolve the matg +0x4BC rasterizer reference (index +0x4C8) and
 // read that rasg at +0x88 taps, +0x8C/+0x90 max
 // blur, +0x94/+0x98 blur scale, +0x9C center falloff, +0xA0 expected time per tick;
 // the runtime clamp (taps 2..20), y-scale negation and dt ratio are left to playback.
 public static object ReadMotionBlur(ICacheFile cache){
  var globals=cache.TagIndex.GetGlobalTag("matg").ReadMetadata<CameraGlobals>();
  if(!globals.Rasterizer.IsValid||globals.Rasterizer.Tag.ClassCode!="rasg")throw new InvalidDataException("Missing native rasterizer globals");
  var r=globals.Rasterizer.Tag.ReadMetadata<CameraRaster>();
  return new{schema="halo3-motion-blur-parameters/v1",tag=globals.Rasterizer.Tag.TagName,id=globals.Rasterizer.TagId,taps=r.MotionBlurTaps,maxBlur=new[]{r.MaxBlurX,r.MaxBlurY},blurScale=new[]{r.BlurScaleX,r.BlurScaleY},centerFalloff=r.CenterFalloff,expectedTimePerTick=r.ExpectedTimePerTick,source="rasg +0x88..+0xA0 (halo3.dll 18028D416)"};
 }
 public static void Inspect(string input,string output){
  var cache=CacheFactory.ReadCacheFile(input);
  File.WriteAllText(output,JsonSerializer.Serialize(Read(cache),new JsonSerializerOptions{WriteIndented=true}));
 }
 // Authored controls are needed by the runtime state producer, but are not a
 // resolved frame exposure. Preserve flags and palette overrides for that step.
 public static object Read(ICacheFile cache){
  if(!cache.Metadata.IsMcc||cache.CacheType<CacheType.MccHalo3U4)throw new InvalidDataException("MCC Halo 3 layout required");
  var tags=new List<object>();
  foreach(var tag in cache.TagIndex.Where(t=>t.ClassCode=="cfxs")){
   using var r=cache.CreateReader(cache.DefaultAddressTranslator);
   // Nested MCC tag pointers are contracted, just like the tag's root pointer.
   // Match ReadMetadata's reader setup before decoding grading block references.
   if(cache is Reclaimer.Blam.Common.Gen3.IMccCacheFile mcc)r.RegisterInstance<IPointerExpander>(mcc.PointerExpander);
   r.Seek(tag.MetaPointer.Address,SeekOrigin.Begin);var b=r.ReadBytes(0x170);
   object Strength(int o)=>new{flags=BitConverter.ToUInt16(b,o),strength=BitConverter.ToSingle(b,o+4),maximumChange=BitConverter.ToSingle(b,o+8),blendSpeed=BitConverter.ToSingle(b,o+12)};
   object Value(int o)=>new{flags=BitConverter.ToUInt16(b,o),value=BitConverter.ToSingle(b,o+4)};
   var fields=new Dictionary<string,object>{{"exposure",Strength(0)},{"autoExposureSensitivity",Value(32)},{"autoExposureAntiBloom",Value(40)},{"bloomPoint",Strength(48)},{"inherentBloom",Strength(64)},{"bloomIntensity",Strength(80)},{"selfIllumPreferred",Strength(196)},{"selfIllumScale",Strength(212)}};
   foreach(var (name,offset) in new[]{("highlightBloomTint",0x60),("inherentBloomTint",0x70),("lightingBloomTint",0x80)})
    fields[name]=new{flags=BitConverter.ToUInt16(b,offset),color=Enumerable.Range(0,3).Select(i=>BitConverter.ToSingle(b,offset+4+i*4)).ToArray()};
   var gradingBlocks=new Dictionary<string,object>();
   var layouts=new[]{("curves",0x58),("brightnessContrast",0xC),("hslv",0x14),("colorize",0x14),("selectiveColor",0x94),("colorBalance",0x28)};
   for(int block=0;block<layouts.Length;block++){
    r.Seek(tag.MetaPointer.Address+0xFC+block*12,SeekOrigin.Begin);var reference=r.ReadObject<CameraGradingBlockReference>();
    if(reference.Count<0||reference.Count>4096)throw new InvalidDataException("Invalid camera grading block count");
    var entries=new List<object>();var (name,stride)=layouts[block];
    for(int i=0;i<reference.Count;i++){
     long address=reference.Pointer.Address+i*stride;r.Seek(address,SeekOrigin.Begin);var bytes=r.ReadBytes(stride);
     if(bytes.Length!=stride)throw new EndOfStreamException("Truncated camera grading block");
     var curves=new List<string>();
     if(block==0)for(int curve=0;curve<4;curve++){
      r.Seek(address+8+curve*0x14,SeekOrigin.Begin);var mapping=r.ReadObject<CameraGradingFunctionReference>();
      if(mapping.Count<0||mapping.Count>65536)throw new InvalidDataException("Invalid grading mapping size");
      byte[] data=Array.Empty<byte>();if(mapping.Count>0){r.Seek(mapping.Pointer.Address,SeekOrigin.Begin);data=r.ReadBytes(mapping.Count);if(data.Length!=mapping.Count)throw new EndOfStreamException("Truncated grading mapping");}
      curves.Add(Convert.ToBase64String(data));
     }
     entries.Add(new{flags=BitConverter.ToUInt32(bytes,0),mode=block==0?(int?)BitConverter.ToInt32(bytes,4):null,values=block==0?Array.Empty<float>():Enumerable.Range(1,stride/4-1).Select(j=>BitConverter.ToSingle(bytes,j*4)).ToArray(),curves,raw=Convert.ToBase64String(bytes)});
    }
    gradingBlocks[name]=entries;
   }
   var grading=new{schema="mcc-camera-grading/v1",flags=BitConverter.ToUInt32(b,244),blendTime=BitConverter.ToSingle(b,248),blocks=gradingBlocks};
   tags.Add(new{tag=tag.TagName,id=tag.Id,fields,exposureRange=new[]{BitConverter.ToSingle(b,16),BitConverter.ToSingle(b,20)},autoBrightness=BitConverter.ToSingle(b,24),autoBrightnessDelay=BitConverter.ToSingle(b,28),gradingFlags=BitConverter.ToUInt32(b,244),gradingCounts=Enumerable.Range(0,6).Select(i=>BitConverter.ToInt32(b,252+i*12)).ToArray(),grading,raw=Convert.ToBase64String(b)});
  }
  var scnr=cache.TagIndex.GetGlobalTag("scnr").ReadMetadata<CameraScenario>();
  var globals=cache.TagIndex.GetGlobalTag("matg").ReadMetadata<CameraGlobals>();
  object Ref(TagReference t)=>new{valid=t.IsValid,id=t.TagId,name=t.IsValid?t.Tag.TagName:null};
  object[] Palette(BlockCollection<CameraPalette> values)=>values.Select(p=>(object)new{reference=Ref(p.Reference),p.Flags,p.Exposure,p.AutoBrightness,p.Min,p.Max,p.Inherent,p.Intensity}).ToArray();
  var bsps=cache.TagIndex.Where(t=>t.ClassCode=="sbsp").Select(t=>new{tag=t.TagName,palette=Palette(t.ReadMetadata<CameraBsp>().Palette)}).ToArray();
  return new{schema="mcc-camera-fx-audit/v1",resolvedFrameState=false,globalDefault=Ref(globals.Default),scenarioDefault=Ref(scnr.Default),scenarioPalette=Palette(scnr.Palette),bspPalette=bsps.First().palette,bsps,tags};
 }
}
[FixedSize(12)]internal class CameraGradingBlockReference{[Offset(0)]public int Count{get;set;}[Offset(4)]public Pointer Pointer{get;set;}}
[FixedSize(20)]internal class CameraGradingFunctionReference{[Offset(0)]public int Count{get;set;}[Offset(12)]public Pointer Pointer{get;set;}}
internal class CameraScenario{[Offset(0x660)]public TagReference Default{get;set;}[Offset(0x4fc)]public BlockCollection<CameraPalette> Palette{get;set;}=null!;}
internal class CameraGlobals{[Offset(0x4bc)]public TagReference Rasterizer{get;set;}[Offset(0x4cc)]public TagReference Default{get;set;}}
internal class CameraRaster{[Offset(0)]public BlockCollection<CameraDefaultBitmap> Defaults{get;set;}=null!;
 // rasg motion blur parameters (TagTool RasterizerGlobals.MotionBlurParametersLegacy, MCC Halo3Retail).
 [Offset(0x88)]public int MotionBlurTaps{get;set;}[Offset(0x8C)]public float MaxBlurX{get;set;}[Offset(0x90)]public float MaxBlurY{get;set;}
 [Offset(0x94)]public float BlurScaleX{get;set;}[Offset(0x98)]public float BlurScaleY{get;set;}[Offset(0x9C)]public float CenterFalloff{get;set;}[Offset(0xA0)]public float ExpectedTimePerTick{get;set;}}
[FixedSize(0x14)]internal class CameraDefaultBitmap{[Offset(4)]public TagReference Reference{get;set;}}
internal class CameraBsp{[Offset(0xa0)]public BlockCollection<CameraPalette> Palette{get;set;}=null!;}
[FixedSize(0x30)]internal class CameraPalette{
 [Offset(4)]public TagReference Reference{get;set;}[Offset(20)]public byte Flags{get;set;}
 [Offset(24)]public float Exposure{get;set;}[Offset(28)]public float AutoBrightness{get;set;}[Offset(32)]public float Min{get;set;}[Offset(36)]public float Max{get;set;}[Offset(40)]public float Inherent{get;set;}[Offset(44)]public float Intensity{get;set;}
}
