using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using System.Security.Cryptography;
using TagTool.Animations;
using TagTool.Animations.Data;
using TagTool.Cache;
using TagTool.IO;
using TagTool.Tags.Definitions;

// Decode map-local seat clips that the Armory baseline cannot supply (for
// example Shrine's Elephant). Each resource is written in the same
// installed-animation-decoded/v1 form as the existing seat profile resources.
static class SeatResources {
 public static void Export(string[] args) {
  if(args.Length!=5)throw new ArgumentException("Usage: --seat-resources MAP GRAPH_TAG_ID CLIP_NAMES_CSV OUTPUT_JSON");
  var map=Path.GetFullPath(args[1]);
  var tagId=int.Parse(args[2]);
  var names=args[3].Split(',');
  using var mapStream=File.OpenRead(map);
  var mapHash=Convert.ToHexString(SHA256.HashData(mapStream)).ToLowerInvariant();
  var cache=GameCache.Open(map);
  using var stream=cache.OpenCacheRead();
  var tag=cache.TagCache.NonNull().Single(item=>item.Index==tagId&&item.Group.Tag.ToString()=="jmad");
  var graph=cache.Deserialize<ModelAnimationGraph>(stream,tag);
  string Name(TagTool.Common.StringId id)=>cache.StringTable.GetString(id);
  var records=new List<object>();
  var resources=new Dictionary<string,object>();
  foreach(var name in names) {
   var matches=graph.Animations.Select((a,i)=>(a,i)).Where(x=>Name(x.a.Name)==name).ToArray();
   if(matches.Length!=1)throw new InvalidDataException($"Expected one {name} animation, found {matches.Length}");
   var (a,i)=matches[0];var d=a.AnimationData;
   var resource=cache.ResourceCache.GetModelAnimationTagResource(graph.ResourceGroups[d.ResourceGroupIndex].ResourceReference);
   var member=resource.GroupMembers[d.ResourceGroupMemberIndex];
   var data=member.AnimationData.Data??[];
   if(d.NodeCount!=graph.SkeletonNodes.Count||member.NodeCount!=d.NodeCount||member.FrameCount!=d.FrameCount)throw new InvalidDataException($"{name}: clip/graph topology mismatch");
   using var ms=new MemoryStream(data);
   using var reader=new EndianReader(ms,cache.Endianness);
   var decoded=new AnimationResourceData(d.FrameCount,d.NodeCount,d.NodeListChecksum,(TagTool.Animations.FrameInfoType)d.FrameInfoType,member.PackedDataSizes.StaticNodeFlags,member.PackedDataSizes.AnimatedNodeFlags,member.PackedDataSizes.StaticDataSize);
   if(!decoded.Read(reader)||reader.Position!=data.Length)throw new InvalidDataException($"{name}: animation resource parse did not consume member");
   var sha=Convert.ToHexString(SHA256.HashData(data)).ToLowerInvariant();
   records.Add(new {name,index=i,status="decoded",bytes=data.Length,sha256=sha,resourceGroup=d.ResourceGroupIndex,member=d.ResourceGroupMemberIndex,
    animationType=d.AnimationType.ToString(),frameInfoType=d.FrameInfoType.ToString(),frames=d.FrameCount,nodes=d.NodeCount,codec=decoded.Animation_Data?.Codec.ToString()??decoded.Static_Data?.Codec.ToString()});
   resources[i.ToString()]=new {schema="installed-animation-decoded/v1",name,index=i,animationType=d.AnimationType.ToString(),frameInfoType=d.FrameInfoType.ToString(),frames=d.FrameCount,nodes=d.NodeCount,nodeListChecksum=d.NodeListChecksum,
    staticFlags=new {rotation=decoded.StaticRotatedNodeFlags?.Cast<bool>().ToArray()??new bool[d.NodeCount],translation=decoded.StaticTranslatedNodeFlags?.Cast<bool>().ToArray()??new bool[d.NodeCount],scale=decoded.StaticScaledNodeFlags?.Cast<bool>().ToArray()??new bool[d.NodeCount]},
    animatedFlags=new {rotation=decoded.AnimatedRotatedNodeFlags?.Cast<bool>().ToArray()??new bool[d.NodeCount],translation=decoded.AnimatedTranslatedNodeFlags?.Cast<bool>().ToArray()??new bool[d.NodeCount],scale=decoded.AnimatedScaledNodeFlags?.Cast<bool>().ToArray()??new bool[d.NodeCount]},
    staticData=decoded.Static_Data,animationData=decoded.Animation_Data,movementData=decoded.Movement_Data};
   Console.WriteLine($"{name}: index={i} frames={d.FrameCount} nodes={d.NodeCount} bytes={data.Length} sha256={sha}");
  }
  File.WriteAllText(Path.GetFullPath(args[4]),Newtonsoft.Json.JsonConvert.SerializeObject(new {schema="installed-animation-seat-resources/v1",mapSha256=mapHash,graphTagId=tag.Index,graphTag=tag.Name,records,resources}));
 }
}
