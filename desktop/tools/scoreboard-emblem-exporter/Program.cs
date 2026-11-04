// SPDX-License-Identifier: GPL-3.0-or-later
// Recorded scoreboard emblems: installed MCC artwork, palette and shader identities.
using System.IO;
using System.Security.Cryptography;
using System.Text.Json;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using Reclaimer.Blam.Common;
using Reclaimer.Blam.Halo3;
using Reclaimer.Drawing;
using TagTool.Cache;
using TagTool.Tags.Definitions;

if(args.Length!=2)throw new ArgumentException("Usage: ScoreboardEmblemExporter MCC_HALO3_MAPS OUTPUT_ASSETS");
const string bitmapPath=@"ui\halox\start_menu\panes\common\start_menu_emblems_ui";
const string shaderPath=@"rasterizer\shaders\player_emblem_screen";
Directory.CreateDirectory(args[1]);
var maps=new Dictionary<string,object>();
var profiles=new Dictionary<string,object>();
string Hash(byte[] bytes)=>Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
foreach(var map in Directory.GetFiles(args[0],"*.map").Order()){
 if(new[]{"shared","mainmenu","campaign"}.Contains(Path.GetFileNameWithoutExtension(map)))continue;
 var cache=CacheFactory.ReadCacheFile(map);
 var tag=cache.TagIndex.Single(t=>t.ClassCode=="bitm"&&t.TagName==bitmapPath);
 var bitmap=tag.ReadMetadata<BitmapTag>();
 var frames=Enumerable.Range(0,bitmap.Bitmaps.Count).Select(i=>new FormatConvertedBitmap(bitmap.ToDds(i).ToBitmapSource(),PixelFormats.Bgra32,null,0)).ToArray();
 int width=frames[0].PixelWidth,height=frames[0].PixelHeight,columns=10,rows=(frames.Length+columns-1)/columns;
 if(frames.Length!=80||frames.Any(f=>f.PixelWidth!=width||f.PixelHeight!=height))throw new InvalidDataException("Unexpected MCC scoreboard emblem atlas");
 var pixels=new byte[columns*width*rows*height*4];
 for(int i=0;i<frames.Length;i++){
  var cell=new byte[width*height*4];frames[i].CopyPixels(cell,width*4,0);
  for(int y=0;y<height;y++)Buffer.BlockCopy(cell,y*width*4,pixels,(((i/columns)*height+y)*columns*width+(i%columns)*width)*4,width*4);
 }
 var encoder=new PngBitmapEncoder();encoder.Frames.Add(BitmapFrame.Create(BitmapSource.Create(columns*width,rows*height,96,96,PixelFormats.Bgra32,null,pixels,columns*width*4)));
 using var png=new MemoryStream();encoder.Save(png);var bytes=png.ToArray();var sha=Hash(bytes);
 var file=$"scoreboard-recorded_emblems-{sha[..16]}.png";
 if(!File.Exists(Path.Combine(args[1],file)))File.WriteAllBytes(Path.Combine(args[1],file),bytes);
 var tags=GameCache.Open(map);using var input=tags.OpenCacheRead();
 var globalsTag=tags.TagCache.NonNull().Single(t=>t.Group.Tag.ToString()=="matg");
 var globals=tags.Deserialize<Globals>(input,globalsTag);
 var palette=globals.PlayerColors.Select(c=>new[]{c.Color.Red,c.Color.Green,c.Color.Blue}).ToArray();
 var shaderTag=tags.TagCache.NonNull().Single(t=>t.Group.Tag.ToString()=="pixl"&&t.Name==shaderPath);
 var shader=tags.Deserialize<PixelShader>(input,shaderTag);
 if(shader.Shaders.Count!=1)throw new InvalidDataException("Unexpected emblem shader count");
 var shaderSha256=Hash(shader.Shaders[0].PCShaderBytecode);
 var profile=new{file,sha256=sha,width,height,columns,rows,count=frames.Length,palette,shaderSha256};
 var profileId=Hash(JsonSerializer.SerializeToUtf8Bytes(profile));profiles.TryAdd(profileId,profile);
 using var source=File.OpenRead(map);var mapHash=Convert.ToHexString(SHA256.HashData(source)).ToLowerInvariant();
 maps.Add(mapHash,new{sourceFile=Path.GetFileName(map),bitmapTag=tag.Id,globalsTag=globalsTag.Index,shaderTag=shaderTag.Index,profile=profileId});
 Console.WriteLine($"{Path.GetFileName(map)}: {frames.Length} emblems, {palette.Length} colors, {profileId[..12]}");
}
File.WriteAllText(Path.Combine(args[1],"recorded-scoreboard-emblems.json"),JsonSerializer.Serialize(new{schema="halo3-recorded-scoreboard-emblems/v1",bitmapPath,shaderPath,maps,profiles},new JsonSerializerOptions{WriteIndented=true}));
Console.WriteLine($"Exported {maps.Count} maps, {profiles.Count} distinct recorded emblem profiles");
