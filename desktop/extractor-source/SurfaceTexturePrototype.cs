using Reclaimer.Drawing;
using System.IO;
using System.Security.Cryptography;
using Reclaimer.Blam.Common;
using Reclaimer.Blam.Halo3;
using Reclaimer.Geometry;

// PROTOTYPE D1. Unsupported formats and every array consumer retain PNG.
internal sealed partial class SurfaceTexturePrototype {
 readonly ICacheFile cache; readonly string output; readonly HashSet<int> blocked=new();
 readonly Dictionary<int,string?> tried=new();
 readonly Dictionary<int,string> skipped=new();
 readonly bool enabled=Environment.GetEnvironmentVariable("MCC_PROTOTYPE_SURFACE_DDS")=="1";
 CacheFileResourceGestaltTag? gestalt; CacheFileResourceLayoutTableTag? layout;
 public Dictionary<string,object> Manifest {get;}=new();
 public object Status=>new{schema="prototype-surface-dds/v1",enabled,skipped,scope="Eligible 2D surfaces; source mip chains; arrays retain PNG; GPU validation pending"};
 public static string Hash(string file){using var s=File.OpenRead(file);return Convert.ToHexString(SHA256.HashData(s)).ToLowerInvariant();}
 public SurfaceTexturePrototype(ICacheFile cache,IEnumerable<Material> materials,string output){
  this.cache=cache;this.output=output;if(!enabled)return;
  // Discover all array uses before selecting transport for any shared bitmap.
  foreach(var material in materials){
   foreach(var name in new[]{"material_texture","alpha_mask_map"})if(MaterialLighting.Map(cache,material.Id,name)?.Texture is Texture texture)blocked.Add(texture.Id);
   TerrainMaterials.Export(cache,material.Id,texture=>{blocked.Add(texture.Id);return new{excluded=true};});
  }
 }
 public string? TryExport(Texture texture){
  if(!enabled)return null;if(tried.TryGetValue(texture.Id,out var previous))return previous;
  tried[texture.Id]=null;
  if(blocked.Contains(texture.Id)){skipped[texture.Id]="Array consumer retains PNG";return null;}
  var file=$"query-surface-texture-{texture.Id}.dds";var destination=Path.Combine(output,file);
  try{
   gestalt??=cache.TagIndex.GetGlobalTag("zone").ReadMetadata<CacheFileResourceGestaltTag>();
   layout??=cache.TagIndex.GetGlobalTag("play").ReadMetadata<CacheFileResourceLayoutTableTag>();
   var plan=Plan.Create(cache,gestalt,layout,texture.Id,new());plan.Write(destination);
   Manifest[file]=plan.Meta(destination);tried[texture.Id]=file;return file;
  }catch(Exception e){if(File.Exists(destination))File.Delete(destination);skipped[texture.Id]=e.Message;return null;}
 }
}

internal sealed partial class SurfaceTexturePrototype {
 sealed class Plan {
  public int Id,Format,Primary,Secondary;public BitmapTag Bitmap=null!;public string Tag="";public List<object> Uses=new();
  public Texture Texture=>new(){Id=Id,ContentProvider=Bitmap,Gamma=((IBitmap)Bitmap).GetSubmapGamma(0)};
  public static Plan Create(ICacheFile cache,CacheFileResourceGestaltTag gestalt,CacheFileResourceLayoutTableTag layout,int id,List<object> uses){
   var bitmap=cache.TagIndex[id].ReadMetadata<BitmapTag>();if(bitmap.Bitmaps.Count!=1||bitmap.Resources.Count!=1||bitmap.InterleavedResources.Count!=0)throw new Exception("submaps/interleaving unsupported");
   var b=bitmap.Bitmaps[0];int format=Convert.ToInt32(b.BitmapFormat);
   if(!cache.Metadata.IsMcc||b.BitmapType!=TextureType.Texture2D||b.Flags.HasFlag(BitmapFlags.Swizzled)||!new[]{11,14,15,16}.Contains(format))throw new Exception("source format outside BGRA/BC1/BC2/BC3");
   if(b.Width>2048||b.Height>2048)throw new Exception("resolution change excluded from first transport experiment");
   var entry=gestalt.ResourceEntries[bitmap.Resources[0].ResourcePointer.ResourceIndex];if(entry.SegmentIndex<0)throw new Exception("missing source segment");var segment=layout.Segments[entry.SegmentIndex];
   using var stream=File.OpenRead(cache.FileName);using var reader=new BinaryReader(stream);stream.Position=gestalt.FixupDataPointer.Address+entry.FixupOffset;var fixup=reader.ReadBytes(entry.FixupSize);if(fixup.Length<24)throw new Exception("short fixup");
   var primary=BitConverter.ToInt32(fixup,0);var secondary=BitConverter.ToInt32(fixup,20);long length=0;
   for(int mip=0;mip<=b.MipmapCount;mip++){int w=Math.Max(1,b.Width>>mip),h=Math.Max(1,b.Height>>mip);length+=format==11?w*h*4:((w+3)/4)*((h+3)/4)*(format==14?8:16);}
   if(primary<0||secondary<0||(long)primary+secondary!=length)throw new Exception("source split does not match complete mip chain");
   if(primary>0&&(segment.PrimaryPageIndex<0||segment.PrimaryPageOffset<0)||secondary>0&&(segment.SecondaryPageIndex<0||segment.SecondaryPageOffset<0))throw new Exception("missing source page");
   return new(){Id=id,Format=format,Primary=primary,Secondary=secondary,Bitmap=bitmap,Tag=cache.TagIndex[id].TagName,Uses=uses};
  }
  public void Write(string file){
   var b=Bitmap.Bitmaps[0];var pointer=Bitmap.Resources[0].ResourcePointer;
   var primary=Primary>0?pointer.ReadData(PageType.Primary,Primary):Array.Empty<byte>();var secondary=Secondary>0?pointer.ReadData(PageType.Secondary,Secondary):Array.Empty<byte>();
   if(primary.Length!=Primary||secondary.Length!=Secondary)throw new Exception("Truncated source page");
   var established=Bitmap.ToDds(0).CopyPixelData();var first=Secondary>0?secondary:primary;if(established.Length>first.Length||!first.AsSpan(0,established.Length).SequenceEqual(established))throw new Exception("Base level differs from established source decoder");
   var dds=new DdsImage(b.Height,b.Width,(DxgiFormat)(Format switch{11=>87,14=>71,15=>74,16=>77,_=>throw new Exception()}),Array.Empty<byte>()){MipmapCount=b.MipmapCount+1};
   using var dest=File.Create(file);dds.WriteToStream(dest);dest.Write(secondary);dest.Write(primary);
  }
  public object Meta(string file){var b=Bitmap.Bitmaps[0];return new{file=Path.GetFileName(file),tag=Tag,tagId=Id,width=b.Width,height=b.Height,formatValue=Format,sourceMipCount=b.MipmapCount,encoding="mcc-source-dds/v1",origin="top-left",bytes=new FileInfo(file).Length,sha256=Hash(file),primaryBytes=Primary,secondaryBytes=Secondary,gamma=((IBitmap)Bitmap).GetSubmapGamma(0)};}
 }
}
