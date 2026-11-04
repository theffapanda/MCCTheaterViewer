// SPDX-License-Identifier: GPL-3.0-or-later
using System.IO;
using System.Security.Cryptography;
using System.Text.Json;
using Reclaimer.Blam.Common;
using Reclaimer.Blam.Halo3;
using Reclaimer.Geometry;
using Reclaimer.IO;
internal static class CookTorranceAssets{
 public static void Inspect(string input,string output){
  var c=CacheFactory.ReadCacheFile(input);Directory.CreateDirectory(output);File.WriteAllText(Path.Combine(output,"manifest.json"),JsonSerializer.Serialize(Export(c,output),new JsonSerializerOptions{WriteIndented=true})); } public static object Export(ICacheFile c,string output){
  var rasterTag=c.TagIndex.FirstOrDefault(t=>t.ClassCode=="rasg")??throw new InvalidDataException("No rasg in map. Lookup candidates: "+string.Join(";",c.TagIndex.Where(t=>t.TagName.Contains("glossy")||t.TagName.Contains("rasterizer")).Select(t=>t.ClassCode+":"+t.TagName)));var raster=rasterTag.ReadMetadata<CookRaster>();var names=new[]{"cc0236","c78d78","dd0236"};var resources=new List<object>();
  if(raster.MaterialTextures.Count<3)throw new InvalidDataException("Missing native Cook-Torrance lookup textures");
  for(int i=0;i<3;i++){
   var reference=raster.MaterialTextures[i].Reference;if(!reference.IsValid||reference.Tag.ClassCode!="bitm")throw new InvalidDataException("Invalid material lookup bitmap");
   var bitmap=reference.Tag.ReadMetadata<BitmapTag>();if(bitmap.Bitmaps.Count!=1)throw new InvalidDataException("Unexpected lookup submaps");
   var image=bitmap.Bitmaps[0];if((int)image.BitmapFormat!=25||bitmap.InterleavedResources.Count!=0)throw new InvalidDataException("Unsupported native lookup resource format");if(image.MipmapCount!=0||image.BitmapType.ToString()!="Texture2D")throw new InvalidDataException("Unsupported lookup topology");var bytes=bitmap.Resources[0].ResourcePointer.ReadData(PageType.Auto,image.Width*image.Height*8);if(bytes.Length!=image.Width*image.Height*8)throw new InvalidDataException("Truncated FP16 lookup resource");var file="cook-"+names[i]+".bin";File.WriteAllBytes(Path.Combine(output,file),bytes);
   resources.Add(new{slot=i,name=names[i],tag=reference.Tag.TagName,id=reference.TagId,file,width=image.Width,height=image.Height,format="ABGRFP16",formatCode=(int)image.BitmapFormat,mips=image.MipmapCount+1,bytes=bytes.Length,sha256=Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant()});
  }
  return new{schema="mcc-cook-torrance-inputs/v1",resources,scope="Native rasg FP16 material lookup textures"};
 }
}
internal class CookRaster{[Offset(12)]public BlockCollection<CookBitmap> MaterialTextures{get;set;}=null!;}
[FixedSize(16)]internal class CookBitmap{[Offset(0)]public TagReference Reference{get;set;}}
