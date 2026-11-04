using System.Security.Cryptography;
using System.IO;
using TagTool.Cache;
using TagTool.Tags.Definitions;
using TagTool.Animations;
using TagTool.Animations.Data;
using TagTool.IO;
using System.Text.Json;

if(args.FirstOrDefault()=="--effects"){MissileEffects.Export(args);return;}
if(args.FirstOrDefault()=="--camera"){MissileCamera.Export(args);return;}
if(args.FirstOrDefault()=="--hud"){MissileHud.Export(args);return;}
if(args.FirstOrDefault()=="--elite-turret"){EliteTurret.Export(args);return;}
if(args.FirstOrDefault()=="--elite-turret-audit"){EliteTurret.Export(args);return;}
if(args.FirstOrDefault()=="--seat-resources"){SeatResources.Export(args);return;}
if(args.FirstOrDefault()=="--support-animations"){SupportAnimations.Export(args);return;}
if(args.FirstOrDefault()=="--elite-actions"){EliteActions.Export(args);return;}
// Usage: MAP GRAPH_TAG_ID CLIP_IDS_CSV OUTPUT_JSON
if(args.Length!=4)throw new ArgumentException("Usage: MAP GRAPH_TAG_ID CLIP_IDS_CSV OUTPUT_JSON");
var map = args[0];
var tagId = int.Parse(args[1]);
var clipIds = args[2].Split(',').Select(int.Parse).ToArray();
var outputJson = Path.GetFullPath(args[3]);
var outputDir = Path.GetDirectoryName(outputJson)!;
Directory.CreateDirectory(outputDir);
using var mapStream = File.OpenRead(map);
var mapHash = Convert.ToHexString(SHA256.HashData(mapStream)).ToLowerInvariant();
if(mapHash!="ec5a29b9427388e45ec6dbe6bd9239eb13c635342ebaacd991fd2320b06c80c6")throw new InvalidDataException("Expected the documented Cyberdyne map identity for weapon tag 5146");
var cache = GameCache.Open(map);
using var stream = cache.OpenCacheRead();
var tag = cache.TagCache.NonNull().Single(item => item.Index == tagId && item.Group.Tag.ToString() == "jmad");
var graph = cache.Deserialize<ModelAnimationGraph>(stream, tag);
Console.WriteLine($"graph={tag.Name} nodes={graph.SkeletonNodes.Count} groups={graph.ResourceGroups.Count}");
var skeletonNames = graph.SkeletonNodes.Select(n=>cache.StringTable.GetString(n.Name)).ToArray();
if (skeletonNames.Length == 0 || skeletonNames.Distinct().Count() != skeletonNames.Length) throw new InvalidDataException("Expected unique graph nodes");
for (int n=0;n<graph.SkeletonNodes.Count;n++) {
    var p=graph.SkeletonNodes[n].ParentNodeIndex;
    if (p>=skeletonNames.Length || p==n) throw new InvalidDataException($"Invalid parent {n}:{p}");
}
var defaults = AnimationDefaultNodeHelper.GetNodeDefaultValues(cache,graph);
Console.WriteLine($"default nodes={defaults.Count}, first={defaults[0].Name}");
if (defaults.Count != skeletonNames.Length || !defaults.Select(n=>n.Name).SequenceEqual(skeletonNames)) throw new InvalidDataException("Default node names differ from graph");
var output = new List<object>();
File.WriteAllText(Path.Combine(outputDir,"screens.json"),JsonSerializer.Serialize(graph.BlendScreens.Select(b=>new {b.RightFrameCount,b.LeftFrameCount,b.DownPitchFrameCount,b.UpPitchFrameCount,RightYawPerFrame=new{radians=b.RightYawPerFrame.Radians},LeftYawPerFrame=new{radians=b.LeftYawPerFrame.Radians},DownPitchPerFrame=new{radians=b.DownPitchPerFrame.Radians},UpPitchPerFrame=new{radians=b.UpPitchPerFrame.Radians}})));
var weaponTag = cache.TagCache.NonNull().Single(item => item.Index == 5146);
var weapon = cache.Deserialize<Weapon>(stream, weaponTag);
File.WriteAllText(Path.Combine(outputDir,"weapon-evidence.json"),JsonSerializer.Serialize(new { mapHash,tagId=weaponTag.Index,tagPath=weaponTag.Name,weaponClass=cache.StringTable.GetString(weapon.WeaponClass),weaponName=cache.StringTable.GetString(weapon.WeaponName),flags=weapon.WeaponFlags.NewFlagsMCC.ToString(),cameraRange=new[]{weapon.SupportThirdPersonCameraRange.Lower,weapon.SupportThirdPersonCameraRange.Upper},capacity=weapon.Magazines[0].RoundsLoadedMaximum }));
File.WriteAllText(Path.Combine(outputDir,"weapon.json"), Newtonsoft.Json.JsonConvert.SerializeObject(weapon,new Newtonsoft.Json.JsonSerializerSettings { ContractResolver=new SourceResolver() }));
foreach (var i in clipIds) {
    var a = graph.Animations[i]; var d = a.AnimationData;
    Console.WriteLine($"animation={i} name={cache.StringTable.GetString(a.Name)} frames={d.FrameCount} nodes={d.NodeCount} checksum={d.NodeListChecksum} group={d.ResourceGroupIndex} member={d.ResourceGroupMemberIndex}");
    var resource = cache.ResourceCache.GetModelAnimationTagResource(graph.ResourceGroups[d.ResourceGroupIndex].ResourceReference);
    Console.WriteLine($"resource memberCount={resource.GroupMembers.Count}");
    var member = resource.GroupMembers[d.ResourceGroupMemberIndex];
    Console.WriteLine($"member frames={member.FrameCount} nodes={member.NodeCount} checksum={member.Checksum} movement={member.MovementDataType} static={member.PackedDataSizes.StaticDataSize} compressed={member.PackedDataSizes.CompressedDataSize} bytes={member.AnimationData.Data?.Length}");
    var data = member.AnimationData.Data ?? [];
    Console.WriteLine($"head={Convert.ToHexString(data.AsSpan(0,Math.Min(data.Length,96)))} sha256={Convert.ToHexString(SHA256.HashData(data)).ToLowerInvariant()}");
    File.WriteAllBytes(Path.Combine(outputDir,$"{i}.bin"),data);
    if (d.NodeCount != skeletonNames.Length || member.NodeCount != skeletonNames.Length || d.FrameCount != member.FrameCount) throw new InvalidDataException("Clip/graph topology mismatch");
    using var ms = new MemoryStream(data);
    using var reader = new EndianReader(ms,cache.Endianness);
    var decoded = new AnimationResourceData(d.FrameCount,d.NodeCount,d.NodeListChecksum,(TagTool.Animations.FrameInfoType)d.FrameInfoType,member.PackedDataSizes.StaticNodeFlags,member.PackedDataSizes.AnimatedNodeFlags,member.PackedDataSizes.StaticDataSize);
    if (!decoded.Read(reader) || reader.Position != data.Length) throw new InvalidDataException("Animation resource parse did not consume member");
    Console.WriteLine($"decode=True position={reader.Position} staticCodec={decoded.Static_Data?.Codec} animationCodec={decoded.Animation_Data?.Codec}");
    var nativeResource = new { schema="installed-animation-decoded/v1",name=cache.StringTable.GetString(a.Name),index=i,animationType=d.AnimationType.ToString(),frameInfoType=d.FrameInfoType.ToString(),frames=d.FrameCount,nodes=d.NodeCount,nodeListChecksum=d.NodeListChecksum,
staticFlags=new {rotation=decoded.StaticRotatedNodeFlags?.Cast<bool>().ToArray() ?? new bool[d.NodeCount],translation=decoded.StaticTranslatedNodeFlags?.Cast<bool>().ToArray() ?? new bool[d.NodeCount],scale=decoded.StaticScaledNodeFlags?.Cast<bool>().ToArray() ?? new bool[d.NodeCount]},
animatedFlags=new {rotation=decoded.AnimatedRotatedNodeFlags?.Cast<bool>().ToArray() ?? new bool[d.NodeCount],translation=decoded.AnimatedTranslatedNodeFlags?.Cast<bool>().ToArray() ?? new bool[d.NodeCount],scale=decoded.AnimatedScaledNodeFlags?.Cast<bool>().ToArray() ?? new bool[d.NodeCount]},
staticData=decoded.Static_Data,animationData=decoded.Animation_Data,movementData=decoded.Movement_Data};
File.WriteAllText(Path.Combine(outputDir,$"resource-{i}.json"),Newtonsoft.Json.JsonConvert.SerializeObject(nativeResource));
var animation = new TagTool.Animations.Animation(defaults,decoded);
    Console.WriteLine($"frames={animation.Frames.Length} nodes={animation.Nodes.Length} firstframe={animation.Frames[0].Nodes.Length}");
    if (animation.Frames.Length != d.FrameCount || animation.Frames.Any(f=>f.Nodes.Length!=skeletonNames.Length)) throw new InvalidDataException("Decoded frame count/topology mismatch");
    bool Flag(System.Collections.BitArray? bits, int n) => bits != null && n < bits.Length && bits[n];
    var channels=Enumerable.Range(0,skeletonNames.Length).Select(n=>new {staticRotation=Flag(decoded.StaticRotatedNodeFlags,n),animatedRotation=Flag(decoded.AnimatedRotatedNodeFlags,n),staticTranslation=Flag(decoded.StaticTranslatedNodeFlags,n),animatedTranslation=Flag(decoded.AnimatedTranslatedNodeFlags,n),staticScale=Flag(decoded.StaticScaledNodeFlags,n),animatedScale=Flag(decoded.AnimatedScaledNodeFlags,n)}).ToArray();
    var poses = animation.Frames.Select((f,fi)=>f.Nodes.Select((n,ni)=>{
      var q=n.Rotation; var t=n.Translation; var norm=Math.Sqrt(q.X*q.X+q.Y*q.Y+q.Z*q.Z+q.W*q.W);
      if (!double.IsFinite(norm) || (norm > 0.01 && Math.Abs(norm-1)>0.01) || !float.IsFinite(t.X) || !float.IsFinite(t.Y) || !float.IsFinite(t.Z) || !float.IsFinite(n.Scale)) throw new InvalidDataException($"Bad transform frame={fi} node={ni} norm={norm}");
      if (norm <= 0.01 && (channels[ni].staticRotation || channels[ni].animatedRotation)) throw new InvalidDataException($"Flagged rotation absent frame={fi} node={ni}");
      return new {r=norm <= 0.01 ? null : new[]{q.X,q.Y,q.Z,q.W},t=new[]{t.X,t.Y,t.Z},s=n.Scale};
    }).ToArray()).ToArray();
    var root = poses.Select(f=>f[0].t).ToArray();
    Console.WriteLine($"root first={string.Join(',',root[0])} last={string.Join(',',root[^1])}; movement samples={decoded.Movement_Data?.Translations?.Length}");
    var movement=decoded.Movement_Data?.Translations?.Select(t=>new[]{t.X,t.Y,t.Z}).ToArray();
    if (d.FrameInfoType.ToString()=="DxDy" && movement?.Length != d.FrameCount) throw new InvalidDataException("Missing per frame root movement");
    output.Add(new {animationIndex=i,name=cache.StringTable.GetString(a.Name),graphTagId=tag.Index,graphTag=tag.Name,nodeListChecksum=d.NodeListChecksum,resourceGroupIndex=d.ResourceGroupIndex,resourceGroupMemberIndex=d.ResourceGroupMemberIndex,resourceMemberChecksum=member.Checksum,frameCount=d.FrameCount,nodeCount=d.NodeCount,frameInfoType=d.FrameInfoType.ToString(),staticCodec=decoded.Static_Data?.Codec.ToString(),animatedCodec=decoded.Animation_Data?.Codec.ToString(),rawBytes=data.Length,rawSha256=Convert.ToHexString(SHA256.HashData(data)).ToLowerInvariant(),rootMovement=movement,channels,poses});
}
File.WriteAllText(outputJson,JsonSerializer.Serialize(new {schema="halo3-decoded-poses/v1",sourceMapHash=mapHash,graphTagId=tag.Index,graphTag=tag.Name,skeleton=skeletonNames.Select((name,index)=>new {index,name,parentIndex=graph.SkeletonNodes[index].ParentNodeIndex}),clips=output},new JsonSerializerOptions{WriteIndented=false}));

sealed class SourceResolver : Newtonsoft.Json.Serialization.DefaultContractResolver {
 protected override IList<Newtonsoft.Json.Serialization.JsonProperty> CreateProperties(Type type, Newtonsoft.Json.MemberSerialization mode) => base.CreateProperties(type,mode).Where(p=>type.GetField(p.UnderlyingName!)!=null).ToList();
}
