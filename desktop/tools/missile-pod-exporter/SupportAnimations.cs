using System.Security.Cryptography;
using System.IO;
using TagTool.Animations;
using TagTool.Animations.Data;
using TagTool.Cache;
using TagTool.IO;
using TagTool.Tags.Definitions;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

// Map-local body resources for mounted and carried support weapons, both species.
static class SupportAnimations {
 public static void Export(string[] args){
  if(args.Length!=3)throw new ArgumentException("Usage: --support-animations MAP OUTPUT_JSON");
  var cache=GameCache.Open(args[1]);using var stream=cache.OpenCacheRead();
  using var map=File.OpenRead(args[1]);var hash=Convert.ToHexString(SHA256.HashData(map)).ToLowerInvariant();
  var settings=new JsonSerializerSettings{ContractResolver=new SourceResolver()};
  settings.Converters.Add(new Strings(cache));settings.Converters.Add(new Angles());settings.Converters.Add(new Enums());
  var serializer=JsonSerializer.Create(settings);
  string Name(TagTool.Common.StringId id)=>cache.StringTable.GetString(id);
  var bodies=new Dictionary<string,object>();
  foreach(var tag in cache.TagCache.NonNull().Where(t=>t.Group.Tag.ToString()=="jmad"&&
   (t.Name==@"objects\characters\masterchief\masterchief"||t.Name==@"objects\characters\elite\elite"))){
   var graph=cache.Deserialize<ModelAnimationGraph>(stream,tag);
   var selected=graph.Animations.Select((a,i)=>(a,i,name:Name(a.Name))).Where(x=>x.name.StartsWith("combat:turret:")||x.name.StartsWith("turret_g:")).ToArray();
   if(selected.Length==0)continue;
   var defaults=AnimationDefaultNodeHelper.GetNodeDefaultValues(cache,graph);
   if(!defaults.Select(n=>n.Name).SequenceEqual(graph.SkeletonNodes.Select(n=>Name(n.Name))))throw new InvalidDataException("Support skeleton/default mismatch");
   var resources=new Dictionary<int,object>();var records=new List<object>();
   foreach(var (animation,index,name) in selected){
    var d=animation.AnimationData;var group=cache.ResourceCache.GetModelAnimationTagResource(graph.ResourceGroups[d.ResourceGroupIndex].ResourceReference);
    var member=group.GroupMembers[d.ResourceGroupMemberIndex];var bytes=member.AnimationData.Data??[];
    if(d.NodeCount!=graph.SkeletonNodes.Count||member.NodeCount!=d.NodeCount||d.FrameCount!=member.FrameCount)throw new InvalidDataException("Support clip topology mismatch");
    using var reader=new EndianReader(new MemoryStream(bytes),cache.Endianness);
    var decoded=new AnimationResourceData(d.FrameCount,d.NodeCount,d.NodeListChecksum,(TagTool.Animations.FrameInfoType)d.FrameInfoType,member.PackedDataSizes.StaticNodeFlags,member.PackedDataSizes.AnimatedNodeFlags,member.PackedDataSizes.StaticDataSize);
    if(!decoded.Read(reader)||reader.Position!=bytes.Length)throw new InvalidDataException("Incomplete support resource decode");
    resources[index]=new {schema="installed-animation-decoded/v1",name,index,animationType=d.AnimationType.ToString(),frameInfoType=d.FrameInfoType.ToString(),frames=d.FrameCount,nodes=d.NodeCount,nodeListChecksum=d.NodeListChecksum,
     staticFlags=new {rotation=decoded.StaticRotatedNodeFlags?.Cast<bool>().ToArray()??new bool[d.NodeCount],translation=decoded.StaticTranslatedNodeFlags?.Cast<bool>().ToArray()??new bool[d.NodeCount],scale=decoded.StaticScaledNodeFlags?.Cast<bool>().ToArray()??new bool[d.NodeCount]},
     animatedFlags=new {rotation=decoded.AnimatedRotatedNodeFlags?.Cast<bool>().ToArray()??new bool[d.NodeCount],translation=decoded.AnimatedTranslatedNodeFlags?.Cast<bool>().ToArray()??new bool[d.NodeCount],scale=decoded.AnimatedScaledNodeFlags?.Cast<bool>().ToArray()??new bool[d.NodeCount]},
     staticData=decoded.Static_Data,animationData=decoded.Animation_Data,movementData=decoded.Movement_Data};
    records.Add(new {index,name,frames=d.FrameCount,sha256=Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant()});
   }
   var raw=JObject.FromObject(graph,serializer);
   var animations=new JArray(Enumerable.Repeat<JToken>(JValue.CreateNull(),graph.Animations.Count));
   foreach(var (_,i,_) in selected)animations[i]=raw["Animations"]![i]!.DeepClone();
   var minimal=new JObject { ["SkeletonNodes"]=raw["SkeletonNodes"], ["Animations"]=animations,
    ["BlendScreens"]=raw["BlendScreens"], ["RightArmNodes"]=raw["RightArmNodes"], ["LeftArmNodes"]=raw["LeftArmNodes"] };
   var species=graph.SkeletonNodes.Count==51?"spartan":graph.SkeletonNodes.Count==55?"elite":throw new InvalidDataException("Unsupported support skeleton");
   bodies.Add(species,new {graphTagId=tag.Index,graphTag=tag.Name,graph=minimal,defaults,resources,records});
  }
  Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(args[2]))!);
  File.WriteAllText(args[2],JsonConvert.SerializeObject(new {schema="halo3-support-animations/v1",sourceMapHash=hash,bodies}));
  Console.WriteLine($"{Path.GetFileName(args[1])}: support animations for {string.Join(',',bodies.Keys)}");
 }
 internal sealed class Strings(GameCache cache):JsonConverter {
  public override bool CanConvert(Type type)=>type==typeof(TagTool.Common.StringId);
  public override void WriteJson(JsonWriter writer,object? value,JsonSerializer serializer)=>writer.WriteValue(cache.StringTable.GetString((TagTool.Common.StringId)value!));
  public override object ReadJson(JsonReader reader,Type type,object? existing,JsonSerializer serializer)=>throw new NotSupportedException();
 }
 internal sealed class Angles:JsonConverter {
  public override bool CanConvert(Type type)=>type==typeof(TagTool.Common.Angle);
  public override void WriteJson(JsonWriter writer,object? value,JsonSerializer serializer){writer.WriteStartObject();writer.WritePropertyName("radians");writer.WriteValue(((TagTool.Common.Angle)value!).Radians);writer.WriteEndObject();}
  public override object ReadJson(JsonReader reader,Type type,object? existing,JsonSerializer serializer)=>throw new NotSupportedException();
 }
 internal sealed class Enums:JsonConverter {
  public override bool CanConvert(Type type)=>type.IsEnum;
  public override void WriteJson(JsonWriter writer,object? value,JsonSerializer serializer){writer.WriteStartObject();writer.WritePropertyName("name");writer.WriteValue(value!.ToString());writer.WritePropertyName("value");writer.WriteValue(Convert.ToInt64(value));writer.WriteEndObject();}
  public override object ReadJson(JsonReader reader,Type type,object? existing,JsonSerializer serializer)=>throw new NotSupportedException();
 }
}
