using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using System.Security.Cryptography;
using System.Text.Json;
using TagTool.Animations;
using TagTool.Animations.Data;
using TagTool.Cache;
using TagTool.IO;
using TagTool.Tags.Definitions;

static class EliteTurret {
 public static void Export(string[] args) {
  if(args.Length!=4)throw new ArgumentException("Usage: --elite-turret MAP GRAPH_TAG_ID OUTPUT_JSON");
  var map=Path.GetFullPath(args[1]);
  var audit=args[0]=="--elite-turret-audit";
  var tagId=int.Parse(args[2]);
  using var mapStream=File.OpenRead(map);
  var mapHash=Convert.ToHexString(SHA256.HashData(mapStream)).ToLowerInvariant();
  var cache=GameCache.Open(map);
  using var stream=cache.OpenCacheRead();
  var tag=cache.TagCache.NonNull().Single(item=>item.Index==tagId&&item.Group.Tag.ToString()=="jmad");
  var graph=cache.Deserialize<ModelAnimationGraph>(stream,tag);
  string Name(TagTool.Common.StringId id)=>cache.StringTable.GetString(id);
  var skeleton=graph.SkeletonNodes.Select(node=>new {name=Name(node.Name),parent=node.ParentNodeIndex}).ToArray();
  if(skeleton.Length!=55)throw new InvalidDataException("Expected 55-node Elite graph");
  var defaults=AnimationDefaultNodeHelper.GetNodeDefaultValues(cache,graph);
  if(!defaults.Select(node=>node.Name).SequenceEqual(skeleton.Select(node=>node.name)))
   throw new InvalidDataException("Elite graph default node mismatch");
  var routes=new Dictionary<string,string>{
   ["idle"]="combat:turret:mp:idle:var1",
   ["moveFront"]="combat:turret:move_front",
   ["moveBack"]="combat:turret:move_back",
   ["moveLeft"]="combat:turret:move_left",
   ["moveRight"]="combat:turret:move_right",
   ["airborneArc"]="combat:turret:airborne_arc"
  };
  var clips=new Dictionary<string,object>();
  foreach(var (key,sourceName) in routes) {
   var index=graph.Animations.FindIndex(animation=>Name(animation.Name)==sourceName);
   if(index<0)throw new InvalidDataException($"Missing Elite turret animation {sourceName}");
   var animation=graph.Animations[index];
   var data=animation.AnimationData;
   if(data.AnimationType.ToString()!="Base"||data.NodeCount!=skeleton.Length)
    throw new InvalidDataException($"Expected full Elite base clip {sourceName}");
   var group=graph.ResourceGroups[data.ResourceGroupIndex];
   var resource=cache.ResourceCache.GetModelAnimationTagResource(group.ResourceReference);
   var member=resource.GroupMembers[data.ResourceGroupMemberIndex];
   var bytes=member.AnimationData.Data??[];
   if(member.FrameCount!=data.FrameCount||member.NodeCount!=skeleton.Length)
    throw new InvalidDataException($"Elite turret resource identity mismatch: {sourceName}");
   if(audit){
    clips[key]=new {name=sourceName,animationIndex=index,sourceGraphTagId=tag.Index,
     frameCount=data.FrameCount,resourceGroupIndex=data.ResourceGroupIndex,
     resourceGroupMemberIndex=data.ResourceGroupMemberIndex,
     resourceSha256=Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant()};
    continue;
   }
   using var reader=new EndianReader(new MemoryStream(bytes),cache.Endianness);
   var decoded=new AnimationResourceData(data.FrameCount,data.NodeCount,data.NodeListChecksum,
    (TagTool.Animations.FrameInfoType)data.FrameInfoType,member.PackedDataSizes.StaticNodeFlags,
    member.PackedDataSizes.AnimatedNodeFlags,member.PackedDataSizes.StaticDataSize);
   if(!decoded.Read(reader)||reader.Position!=bytes.Length)
    throw new InvalidDataException($"Elite turret resource parse failed: {sourceName}");
   var frames=new Animation(defaults,decoded).Frames;
   if(frames.Length!=data.FrameCount||frames.Any(frame=>frame.Nodes.Length!=skeleton.Length))
    throw new InvalidDataException($"Elite turret decoded frames mismatch: {sourceName}");
   var values=new float[frames.Length*skeleton.Length*8];
   for(var frame=0;frame<frames.Length;frame++)for(var bone=0;bone<skeleton.Length;bone++){
    var pose=frames[frame].Nodes[bone];
    var offset=(frame*skeleton.Length+bone)*8;
    values[offset]=pose.Translation.X*.01f;values[offset+1]=pose.Translation.Y*.01f;values[offset+2]=pose.Translation.Z*.01f;
    values[offset+3]=pose.Rotation.X;values[offset+4]=pose.Rotation.Y;values[offset+5]=pose.Rotation.Z;values[offset+6]=pose.Rotation.W;
    values[offset+7]=pose.Scale;
    if(!float.IsFinite(values[offset])||!float.IsFinite(values[offset+6]))
     throw new InvalidDataException($"Nonfinite Elite turret pose: {sourceName}");
   }
   var stride=data.FrameInfoType.ToString()=="DxDy"&&decoded.Movement_Data?.Translations!=null
    ?decoded.Movement_Data.Translations.Sum(delta=>Math.Sqrt(delta.X*delta.X+delta.Y*delta.Y))*.01:(double?)null;
   clips[key]=new {name=sourceName,animationIndex=index,sourceGraphTagId=tag.Index,
    frameCount=data.FrameCount,sourceStrideMeters=stride,
    resourceGroupIndex=data.ResourceGroupIndex,resourceGroupMemberIndex=data.ResourceGroupMemberIndex,
    resourceSha256=Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant(),
    values=Convert.ToBase64String(System.Runtime.InteropServices.MemoryMarshal.AsBytes(values.AsSpan()))};
  }
  var output=new {schema=audit?"halo3-elite-turret-audit/v1":"halo3-elite-turret-poses/v1",sourceMapHash=mapHash,sourceFile=Path.GetFileName(map),
   graphTagId=tag.Index,skeleton,clips};
  Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(args[3]))!);
  File.WriteAllText(args[3],JsonSerializer.Serialize(output));
  Console.WriteLine($"Elite turret {Path.GetFileName(map)}: {clips.Count} authored clips from graph {tag.Index}");
 }
}
