using System.Reflection;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using System.IO;
using TagTool.Animations;
using TagTool.Animations.Data;
using TagTool.Cache;
using TagTool.IO;
using TagTool.Tags.Definitions;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

// Elite body action and gait resources for desktop/tools/build-elite-body-actions.cjs. The graph is the
// map's own: globals PlayerRepresentation[elite_multiplayer].ThirdPersonUnit -> biped Model -> model
// Animation (the dervish child graph) and that graph's parent (elite). Both graphs keep their own indices.
// --records-only writes names and resource hashes for the map audit; --expect-sha256 takes the map hash
// from the caller (the audited Elite index) instead of hashing the whole map again.
static class EliteActions {
 static object Member(object owner,string name){
  var t=owner.GetType();
  var f=t.GetField(name,BindingFlags.Public|BindingFlags.Instance);if(f!=null)return f.GetValue(owner)!;
  var p=t.GetProperty(name,BindingFlags.Public|BindingFlags.Instance);if(p!=null)return p.GetValue(owner)!;
  throw new MissingMemberException(t.FullName,name);
 }
 public static void Export(string[] args){
  if(args.Length<4)throw new ArgumentException("Usage: --elite-actions MAP NAME_REGEX OUTPUT_JSON [--records-only] [--expect-sha256 HASH]");
  var mapPath=Path.GetFullPath(args[1]);var pattern=new Regex(args[2]);var output=Path.GetFullPath(args[3]);
  var options=args.Skip(4).ToList();var recordsOnly=options.Remove("--records-only");string? expected=null;
  var at=options.IndexOf("--expect-sha256");if(at>=0){expected=options[at+1].ToLowerInvariant();options.RemoveRange(at,2);}
  if(options.Count>0)throw new ArgumentException("Unknown option "+options[0]);
  string hash;if(expected!=null)hash=expected;else{using var map=File.OpenRead(mapPath);hash=Convert.ToHexString(SHA256.HashData(map)).ToLowerInvariant();}
  var cache=GameCache.Open(mapPath);using var stream=cache.OpenCacheRead();
  var tags=cache.TagCache.NonNull().ToArray();
  var globals=cache.Deserialize<Globals>(stream,tags.Single(t=>t.Group.Tag.ToString()=="matg"));
  CachedTag? bipedTag=null;
  foreach(var r in (System.Collections.IEnumerable)Member(globals,"PlayerRepresentation"))
   if(Member(r,"Name") is TagTool.Common.StringId id&&cache.StringTable.GetString(id)=="elite_multiplayer")bipedTag=(CachedTag)Member(r,"ThirdPersonUnit");
  if(bipedTag==null)throw new InvalidDataException("elite_multiplayer representation missing");
  var biped=cache.Deserialize<Biped>(stream,bipedTag);var modelTag=(CachedTag)Member(biped,"Model");
  var model=cache.Deserialize<Model>(stream,modelTag);var childTag=(CachedTag)Member(model,"Animation");
  var child=cache.Deserialize<ModelAnimationGraph>(stream,childTag);
  var parentTag=child.ParentAnimationGraph??throw new InvalidDataException("Elite graph has no parent");
  var parent=cache.Deserialize<ModelAnimationGraph>(stream,parentTag);
  string Name(TagTool.Common.StringId id)=>cache.StringTable.GetString(id);
  var settings=new JsonSerializerSettings{ContractResolver=new SourceResolver()};
  settings.Converters.Add(new SupportAnimations.Strings(cache));settings.Converters.Add(new SupportAnimations.Angles());settings.Converters.Add(new SupportAnimations.Enums());
  var serializer=JsonSerializer.Create(settings);
  object Entry(ModelAnimationGraph.Mode.WeaponClassBlock.WeaponTypeBlock.Entry e)=>new {label=Name(e.Label),graphIndex=(int)e.GraphIndex,animation=(int)e.Animation};
  int[]? Inheritance(ModelAnimationGraph graph){
   try{return ((System.Collections.IEnumerable)Member(graph,"InheritanceList")).Cast<object>().Select(x=>((CachedTag)Member(x,"InheritedGraph")).Index).ToArray();}
   catch(MissingMemberException){return null;}
  }
  object Graph(CachedTag tag,ModelAnimationGraph graph){
   var selected=graph.Animations.Select((a,i)=>(a,i,name:Name(a.Name))).Where(x=>pattern.IsMatch(x.name)).ToArray();
   var records=new List<object>();var resources=new Dictionary<int,object>();
   foreach(var (animation,index,name) in selected){
    var d=animation.AnimationData;
    if(d.ResourceGroupIndex<0){records.Add(new {index,name,status="no-resource"});continue;}
    var member=cache.ResourceCache.GetModelAnimationTagResource(graph.ResourceGroups[d.ResourceGroupIndex].ResourceReference).GroupMembers[d.ResourceGroupMemberIndex];
    var bytes=member.AnimationData.Data??[];
    if(d.NodeCount!=graph.SkeletonNodes.Count||member.NodeCount!=d.NodeCount||member.FrameCount!=d.FrameCount)throw new InvalidDataException($"{name}: clip/graph topology mismatch");
    records.Add(new {index,name,status="decoded",animationType=d.AnimationType.ToString(),frames=d.FrameCount,sha256=Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant()});
    if(recordsOnly)continue;
    using var reader=new EndianReader(new MemoryStream(bytes),cache.Endianness);
    var decoded=new AnimationResourceData(d.FrameCount,d.NodeCount,d.NodeListChecksum,(TagTool.Animations.FrameInfoType)d.FrameInfoType,member.PackedDataSizes.StaticNodeFlags,member.PackedDataSizes.AnimatedNodeFlags,member.PackedDataSizes.StaticDataSize);
    if(!decoded.Read(reader)||reader.Position!=bytes.Length)throw new InvalidDataException($"{name}: incomplete resource decode");
    resources[index]=new {schema="installed-animation-decoded/v1",name,index,animationType=d.AnimationType.ToString(),frameInfoType=d.FrameInfoType.ToString(),frames=d.FrameCount,nodes=d.NodeCount,nodeListChecksum=d.NodeListChecksum,
     staticFlags=new {rotation=decoded.StaticRotatedNodeFlags?.Cast<bool>().ToArray()??new bool[d.NodeCount],translation=decoded.StaticTranslatedNodeFlags?.Cast<bool>().ToArray()??new bool[d.NodeCount],scale=decoded.StaticScaledNodeFlags?.Cast<bool>().ToArray()??new bool[d.NodeCount]},
     animatedFlags=new {rotation=decoded.AnimatedRotatedNodeFlags?.Cast<bool>().ToArray()??new bool[d.NodeCount],translation=decoded.AnimatedTranslatedNodeFlags?.Cast<bool>().ToArray()??new bool[d.NodeCount],scale=decoded.AnimatedScaledNodeFlags?.Cast<bool>().ToArray()??new bool[d.NodeCount]},
     staticData=decoded.Static_Data,animationData=decoded.Animation_Data,movementData=decoded.Movement_Data};
   }
   // Mode/class/type tree in the shape the crouch-locomotion exporter writes (slice/native-graph-entry.mjs).
   var modes=(graph.Modes??new()).Select(m=>new {label=Name(m.Name),classes=(m.WeaponClass??new()).Select(c=>new {label=Name(c.Label),
    types=(c.WeaponType??new()).Select(t=>new {label=Name(t.Label),actions=(t.Set?.Actions??new()).Select(Entry).ToArray(),overlays=(t.Set?.Overlays??new()).Select(Entry).ToArray()}).ToArray()}).ToArray()}).ToArray();
   if(recordsOnly)return new {graphTagId=tag.Index,graphTag=tag.Name,animationCount=graph.Animations.Count,inheritance=Inheritance(graph),records,modes};
   var raw=JObject.FromObject(graph,serializer);
   var animations=new JArray(Enumerable.Repeat<JToken>(JValue.CreateNull(),graph.Animations.Count));
   foreach(var (_,i,_) in selected)animations[i]=raw["Animations"]![i]!.DeepClone();
   var minimal=new JObject{["SkeletonNodes"]=raw["SkeletonNodes"],["Animations"]=animations,["RightArmNodes"]=raw["RightArmNodes"],["LeftArmNodes"]=raw["LeftArmNodes"]};
   return new {graphTagId=tag.Index,graphTag=tag.Name,animationCount=graph.Animations.Count,inheritance=Inheritance(graph),graph=minimal,resources,records,modes};
  }
  var childOut=Graph(childTag,child);var parentOut=Graph(parentTag,parent);
  var defaults=recordsOnly?null:AnimationDefaultNodeHelper.GetNodeDefaultValues(cache,child);
  if(defaults!=null&&!defaults.Select(n=>n.Name).SequenceEqual(child.SkeletonNodes.Select(n=>Name(n.Name))))throw new InvalidDataException("Elite skeleton/default mismatch");
  Directory.CreateDirectory(Path.GetDirectoryName(output)!);
  File.WriteAllText(output,JsonConvert.SerializeObject(new {schema=recordsOnly?"halo3-elite-actions-audit/v1":"halo3-elite-actions-export/v1",sourceMapHash=hash,sourceMapHashVerified=expected==null,
   sourceFile=Path.GetFileName(mapPath),bipedTagId=bipedTag.Index,modelTagId=modelTag.Index,child=childOut,parent=parentOut,defaults}));
  Console.WriteLine($"{Path.GetFileName(mapPath)}: Elite graph {childTag.Index} (parent {parentTag.Index}) exported{(recordsOnly?" (records)":"")}");
 }
}
