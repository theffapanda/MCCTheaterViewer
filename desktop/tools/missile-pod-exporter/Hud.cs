using TagTool.Cache;
using Newtonsoft.Json;
using System.IO;
using System.Security.Cryptography;

internal static class MissileHud {
 public static void Export(string[] args) {
  if(args.Length!=3&&args.Length!=4)throw new ArgumentException("--hud MAP [TAG_ID] OUTPUT_JSON");
  using var mapStream=File.OpenRead(args[1]);var mapHash=Convert.ToHexString(SHA256.HashData(mapStream)).ToLowerInvariant();
  if(mapHash!="ec5a29b9427388e45ec6dbe6bd9239eb13c635342ebaacd991fd2320b06c80c6")throw new InvalidDataException("Expected Cyberdyne map identity");
  var cache=GameCache.Open(args[1]);using var stream=cache.OpenCacheRead();
  var tagId=args.Length==4?int.Parse(args[2]):5164;
  var tag=cache.TagCache.NonNull().Single(t=>t.Index==tagId&&t.Group.Tag.ToString()=="chdt");
  var hud=cache.Deserialize<TagTool.Tags.Definitions.ChudDefinition>(stream,tag);
  var output=new {sourceMapHash=mapHash,sourceTag=tag.Name,sourceTagId=tag.Index,ammo=hud.HudAmmunitionInfo,widgets=hud.HudWidgets.Select(widget=>new {name=cache.StringTable.GetString(widget.Name),placement=widget.PlacementData.Select(p=>new{p.Anchor,origin=new[]{p.Origin.X,p.Origin.Y},offset=new[]{p.Offset.X,p.Offset.Y},scale=new[]{p.Scale.X,p.Scale.Y}}),bitmaps=widget.BitmapWidgets.Select(bitmap=>new {
   name=cache.StringTable.GetString(bitmap.Name),tag=bitmap.Bitmap?.Name,sequence=bitmap.BitmapSequenceIndex,
   placement=bitmap.PlacementData.Select(p=>new{p.Anchor,origin=new[]{p.Origin.X,p.Origin.Y},offset=new[]{p.Offset.X,p.Offset.Y},scale=new[]{p.Scale.X,p.Scale.Y}}),
   state=bitmap.StateData.Select(s=>new{s.WeaponKudosFlags,s.Weapon_SpecialFlags,s.WeaponTargetFlags,s.WeaponTargetBFlags}),render=bitmap.RenderData.Select(r=>new{r.ShaderType,r.ExternalInput_H3MCC,r.OutputScalarB})
  }),texts=widget.TextWidgets.Select(text=>new {name=cache.StringTable.GetString(text.Name),input=cache.StringTable.GetString(text.InputString),font=text.Font_H3MCC,flags=text.TextFlags_H3MCC,
   placement=text.PlacementData.Select(p=>new{p.Anchor,origin=new[]{p.Origin.X,p.Origin.Y},offset=new[]{p.Offset.X,p.Offset.Y},scale=new[]{p.Scale.X,p.Scale.Y}}),render=text.RenderData.Select(r=>new{r.ExternalInput_H3MCC}),state=text.StateData.Select(s=>new{s.WeaponKudosFlags})
  })})};
  File.WriteAllText(args[^1],JsonConvert.SerializeObject(output,Formatting.Indented));
 }
}
