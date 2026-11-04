using System.IO;
using System.Security.Cryptography;
using System.Text.Json;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using Reclaimer.Blam.Common;
using Reclaimer.Blam.Halo3;
using Reclaimer.Drawing;

if(args.Length!=2) throw new ArgumentException("Usage: emblem-exporter MCC_HALO3_MAPS OUTPUT_ASSETS");
var output=Path.GetFullPath(args[1]);Directory.CreateDirectory(output);
var entries=new Dictionary<string,object>();
var files=new HashSet<string>();
foreach(var map in Directory.GetFiles(args[0],"*.map")) {
 if(new[]{"shared","mainmenu","campaign"}.Contains(Path.GetFileNameWithoutExtension(map)))continue;
 var cache=CacheFactory.ReadCacheFile(map);
 var tag=cache.TagIndex.FirstOrDefault(t=>t.ClassCode=="bitm"&&t.TagName==@"ui\halox\common\common_bitmaps\emblems");
 if(tag==null)continue;
 var bitmap=tag.ReadMetadata<BitmapTag>();
 var images=new BitmapSource[bitmap.Bitmaps.Count];
 Parallel.For(0,images.Length,new ParallelOptions { MaxDegreeOfParallelism=8 },i=>{var image=new FormatConvertedBitmap(bitmap.ToDds(i).ToBitmapSource(),PixelFormats.Bgra32,null,0);image.Freeze();images[i]=image;});
 if(images.Length==0||images.Any(i=>i.PixelWidth!=images[0].PixelWidth||i.PixelHeight!=images[0].PixelHeight))throw new InvalidDataException("Inconsistent emblem submaps");
 int width=images[0].PixelWidth,height=images[0].PixelHeight,columns=8,rows=(images.Length+columns-1)/columns;
 // One texel gutter prevents linear sampling from leaking adjacent emblems.
 int cellW=width+2,cellH=height+2,atlasW=cellW*columns,atlasH=cellH*rows;
 var pixels=new byte[atlasW*atlasH*4];
 for(int i=0;i<images.Length;i++) {
  var source=new byte[width*height*4];images[i].CopyPixels(source,width*4,0);
  for(int y=0;y<cellH;y++)for(int x=0;x<cellW;x++)Buffer.BlockCopy(source,(Math.Clamp(y-1,0,height-1)*width+Math.Clamp(x-1,0,width-1))*4,pixels,(((i/columns)*cellH+y)*atlasW+(i%columns)*cellW+x)*4,4);
 }
 var image=BitmapSource.Create(atlasW,atlasH,96,96,PixelFormats.Bgra32,null,pixels,atlasW*4);
 var encoder=new PngBitmapEncoder();encoder.Frames.Add(BitmapFrame.Create(image));using var memory=new MemoryStream();encoder.Save(memory);var bytes=memory.ToArray();
 var digest=Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();var file="emblems-"+digest+".png";
 if(files.Add(file))File.WriteAllBytes(Path.Combine(output,file),bytes);
 using var input=File.OpenRead(map);var hash=Convert.ToHexString(SHA256.HashData(input)).ToLowerInvariant();
 entries.Add(hash,new{file,sha256=digest,count=images.Length,width,height,columns,rows,sourceFile=Path.GetFileName(map),tagId=tag.Id});
 Console.WriteLine($"{Path.GetFileName(map)}: {images.Length} emblem submaps, {width}x{height}");
}
File.WriteAllText(Path.Combine(output,"emblems-index.json"),JsonSerializer.Serialize(new{schema="halo3-emblems/v1",sourceTag=@"ui\halox\common\common_bitmaps\emblems",entries}));
Console.WriteLine($"{entries.Count} maps, {files.Count} unique atlases");

