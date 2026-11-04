using System.IO;
using System.Security.Cryptography;
using TagTool.Cache;
using TagTool.Tags.Definitions;
using Newtonsoft.Json;

internal static class MissileCamera {
 public static void Export(string[] args) {
  if(args.Length!=3)throw new ArgumentException("--camera MAP OUTPUT_JSON");
  using var input=File.OpenRead(args[1]);
  var hash=Convert.ToHexString(SHA256.HashData(input)).ToLowerInvariant();
  if(hash!="ec5a29b9427388e45ec6dbe6bd9239eb13c635342ebaacd991fd2320b06c80c6")throw new InvalidDataException("Expected the documented Cyberdyne map identity for the support camera");
  var cache=GameCache.Open(args[1]);using var stream=cache.OpenCacheRead();
  var results=new List<object>();
  foreach(var tag in cache.TagCache.NonNull()) {
   if(tag.Group.Tag.ToString()=="trak" && tag.Name.Contains("biped")) {
    var track=cache.Deserialize<CameraTrack>(stream,tag);
    results.Add(new {tagId=tag.Index,tagPath=tag.Name,data=(object)track});
   }
   if(tag.Group.Tag.ToString()=="bipd" && (tag.Name.Contains("mp_masterchief") || tag.Name.Contains("mp_elite"))) {
    var biped=cache.Deserialize<Biped>(stream,tag);
    var fields=biped.GetType().GetFields().Where(f=>f.Name.Contains("Camera")||f.Name.Contains("Height")).ToDictionary(f=>f.Name,f=>f.GetValue(biped));
    fields["CameraMarker"]=cache.StringTable.GetString(biped.UnitCamera.CameraMarkerName);
    results.Add(new {tagId=tag.Index,tagPath=tag.Name,data=(object)fields});
   }
  }
  File.WriteAllText(args[2],JsonConvert.SerializeObject(new {sourceMapHash=hash,results},Formatting.Indented,new JsonSerializerSettings {ContractResolver=new CameraResolver()}));
 }
}
internal sealed class CameraResolver : Newtonsoft.Json.Serialization.DefaultContractResolver {
 protected override IList<Newtonsoft.Json.Serialization.JsonProperty> CreateProperties(Type type, MemberSerialization mode) => base.CreateProperties(type,mode).Where(p=>p.PropertyName!="Length" && (type.Namespace!="TagTool.Common" || new[]{"X","Y","Z","W","I","J","K","Radians","Degrees","Lower","Upper","Value"}.Contains(p.PropertyName))).ToList();
}
