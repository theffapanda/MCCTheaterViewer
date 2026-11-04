// SPDX-License-Identifier: GPL-3.0-or-later
// Rigid machine bindings refer to the existing scene vertex ranges/materials.
// Animation resources retain their sparse native channels for NativeBodyEvaluator.
using System.IO;
using System.Numerics;
using System.Text.Json;
using TagTool.Animations.Data;
using TagTool.Cache;
using TagTool.IO;
using TagTool.Tags.Definitions;
using Reclaimer.Blam.Common;
using Reclaimer.Geometry;
using Reclaimer.Utilities;
using RModel = Reclaimer.Geometry.Model;
using TModel = TagTool.Tags.Definitions.Model;

internal static class MachineAssets
{
    internal static float[] Matrix(Matrix4x4 m) => new[] { m.M11,m.M12,m.M13,m.M14,m.M21,m.M22,m.M23,m.M24,m.M31,m.M32,m.M33,m.M34,m.M41,m.M42,m.M43,m.M44 };
    internal static Dictionary<int,float[]> Placements(ICacheFile cache)
    {
        var scenario=cache.TagIndex.GetGlobalTag("scnr").ReadMetadata<Reclaimer.Blam.Halo3.ScenarioTag>();
        return scenario.Machines.Select((p,i)=> { var item=new ObjectPlacement(new RModel());item.SetTransform(p.Scale,p.Position.ToVector3(),(Quaternion)p.Rotation);return (i,m:Matrix(item.Transform)); }).ToDictionary(p=>p.i,p=>p.m);
    }
    internal static object Export(GameCache cache,Stream stream,ICacheFile geometryCache,TagTool.Cache.CachedTag modelTag,string[]? labels=null)
    {
        var definition=cache.Deserialize<TModel>(stream,modelTag);
        if(definition.RenderModel==null||definition.Animation==null)throw new InvalidDataException("Machine model/render animation graph missing");
        var renderTag=geometryCache.TagIndex.Single(t=>t.ClassCode=="mode"&&t.TagName==definition.RenderModel.Name);
        var render=renderTag.ReadMetadata<Reclaimer.Blam.Halo3.RenderModelTag>();
        var model=((IContentProvider<RModel>)render).GetContent();
        var graph=cache.Deserialize<ModelAnimationGraph>(stream,definition.Animation);
        string S(TagTool.Common.StringId id)=>cache.StringTable.GetString(id);
        var names=graph.SkeletonNodes.Select(n=>S(n.Name)).ToArray();
        if(names.Distinct().Count()!=names.Length||model.Bones.Select(n=>n.Name).Distinct().Count()!=model.Bones.Count)throw new InvalidDataException("Machine node names must be unique");
        var graphToModel=names.Select(name=>model.Bones.FindIndex(n=>n.Name==name)).ToArray();
        if(graphToModel.Any(i=>i<0))throw new InvalidDataException("Machine graph node is absent from render model");
        for(var i=0;i<names.Length;i++) { var gp=graph.SkeletonNodes[i].ParentNodeIndex;var mp=model.Bones[graphToModel[i]].ParentIndex;if(mp!=(gp<0?-1:graphToModel[gp]))throw new InvalidDataException("Machine graph/render parent mismatch"); }
        var nodes=model.Bones.Select((b,i)=>new {index=i,name=b.Name,parent=b.ParentIndex,local=Matrix(b.LocalTransform),world=Matrix(model.GetBoneWorldTransform(i))}).ToArray();
        var bindings=new List<object>();
        foreach(var permutation in model.Regions.SelectMany(r=>r.Permutations.Where(p=>p.IsInstanced).Concat(r.Permutations.Where(p=>!p.IsInstanced).Take(1))))
        foreach(var meshIndex in permutation.MeshIndices) {
            var mesh=model.Meshes[meshIndex];if(mesh==null||mesh.VertexCount==0)continue;
            int? bone=mesh.BoneIndex;int[]? vertexNodes=null;int[]? skinNodes=null;float[]? skinWeights=null;
            if(bone is null) {
                var indices=mesh.GetBlendIndices()?.ToArray()??throw new InvalidDataException($"Machine mesh {meshIndex} has no node binding");
                var weights=mesh.GetBlendWeights()?.ToArray();vertexNodes=new int[mesh.VertexCount];
                var n4=new int[mesh.VertexCount*4];var w4=new float[mesh.VertexCount*4];var weighted=false;
                for(var v=0;v<mesh.VertexCount;v++) {
                    var ids=new[]{indices[v].X,indices[v].Y,indices[v].Z,indices[v].W};var ws=weights==null?new[]{1f,0,0,0}:new[]{weights[v].X,weights[v].Y,weights[v].Z,weights[v].W};
                    var active=Enumerable.Range(0,4).Where(i=>ws[i]!=0).ToArray();
                    if(active.Length==0||ws.Any(w=>!float.IsFinite(w)||w<0))throw new InvalidDataException($"Machine mesh {meshIndex} has invalid skin weights at vertex {v}");
                    foreach(var i in active){var node=ids[i];if(node!=(int)node||node<0||node>=model.Bones.Count)throw new InvalidDataException("Machine vertex node out of range");}
                    // Native skinned deform (deform.fx deform_skinned) blends all four slots after
                    // 1-norm weight normalization; zero-weight slots contribute nothing.
                    for(var i=0;i<4;i++){n4[v*4+i]=ws[i]!=0?(int)ids[i]:0;w4[v*4+i]=ws[i];}
                    if(active.Length!=1||Math.Abs(ws[active[0]]-1)>0.000001f)weighted=true;
                    vertexNodes[v]=(int)ids[active[0]];
                }
                if(weighted){vertexNodes=null;skinNodes=n4;skinWeights=w4;}
            } else if(bone<0||bone>=model.Bones.Count||mesh.VertexBuffer.HasBlendWeights)throw new InvalidDataException("Machine mesh rigid node conflicts with skin weights");
            var transform=permutation.GetFinalTransform();
            bindings.Add(new {meshIndex,permutation=permutation.Name,nodeIndex=bone,vertexNodes,skinNodes,skinWeights,vertexCount=mesh.VertexCount,
                space=bone.HasValue?"node-local":skinNodes!=null?"model-bind-skinned":"model-bind",permutationTransform=Matrix(transform),bakeTransform=Matrix((bone.HasValue?model.GetBoneWorldTransform(bone.Value):Matrix4x4.Identity)*transform),
                segments=mesh.Segments.Select((s,i)=>new {index=i,materialTagIndex=s.Material?.Id??-1,material=s.Material?.Name,indices=mesh.GetTriangleIndicies(s).Count()}).ToArray()});
        }
        if(bindings.Count==0)throw new InvalidDataException("Machine model has no default mesh bindings");
        var routes=new Dictionary<string,object>();var resources=new Dictionary<string,object>();
        foreach(var label in labels??new[]{"position","power"}) {
            var entries=(graph.Modes??new()).Where(m=>S(m.Name)=="any").SelectMany(m=>m.WeaponClass??new()).Where(c=>S(c.Label)=="any")
                .SelectMany(c=>c.WeaponType??new()).Where(t=>S(t.Label)=="any").SelectMany(t=>(t.Set?.Overlays??new()).Concat(t.Set?.Actions??new())).Where(e=>S(e.Label)==label).ToArray();
            if(entries.Length==0)continue;
            if(entries.Length!=1||entries[0].GraphIndex!=-1)throw new InvalidDataException("Machine animation route is ambiguous or inherited: "+label);
            var index=entries[0].Animation;if(index<0||index>=graph.Animations.Count)throw new InvalidDataException("Machine animation route index invalid");
            var animation=graph.Animations[index];var data=animation.AnimationData??throw new InvalidDataException("Machine animation data missing");
            if(data.NodeCount!=names.Length||data.FrameCount<1||data.FrameInfoType.ToString()!="None")throw new InvalidDataException("Machine animation topology/root movement unsupported");
            resources[index.ToString()]=DecodeAnimation(cache,graph,index,"Machine").Decoded;
            routes[label]=new {index,name=S(animation.Name),frames=data.FrameCount,type=data.AnimationType.ToString(),graphIndex=entries[0].GraphIndex};
        }
        if(routes.Count==0)throw new InvalidDataException("Machine has no resolved "+string.Join("/",labels??new[]{"position","power"})+" animation route");
        return new {schema="halo3-machine-bindings/v1",modelTagIndex=modelTag.Index,renderModelTagIndex=definition.RenderModel.Index,renderModel=definition.RenderModel.Name,
            graphTagIndex=definition.Animation.Index,nodes,bindings,graphToModel,routes,resources,
            graph=new {SkeletonNodes=graph.SkeletonNodes.Select(n=>new {Name=S(n.Name),n.ParentNodeIndex}).ToArray(),Animations=graph.Animations.Select(a=>new {Name=S(a.Name),AnimationData=new {FrameCount=a.AnimationData?.FrameCount??0}}).ToArray()},
            limitations="Default render permutations; rigid mesh bindings. Native accepted channel/collision/scripted state is supplied separately."};
    }
    // Sparse native channels of one installed animation, decoded from its resource
    // group member. Callers check topology/root movement for their own consumers.
    internal static (JsonElement Decoded,byte[] Resource) DecodeAnimation(GameCache cache,ModelAnimationGraph graph,int index,string owner)
    {
        string S(TagTool.Common.StringId id)=>cache.StringTable.GetString(id);
        var animation=graph.Animations[index];var data=animation.AnimationData??throw new InvalidDataException(owner+" animation data missing");
        var resource=cache.ResourceCache.GetModelAnimationTagResource(graph.ResourceGroups[data.ResourceGroupIndex].ResourceReference)
            ??throw new InvalidDataException(owner+" animation resource is not readable from this map");
        var member=resource.GroupMembers[data.ResourceGroupMemberIndex];var bytes=member.AnimationData?.Data??Array.Empty<byte>();
        if(member.NodeCount!=data.NodeCount||member.FrameCount!=data.FrameCount)throw new InvalidDataException(owner+" animation resource dimensions mismatch");
        using var input=new MemoryStream(bytes);using var reader=new EndianReader(input,cache.Endianness);
        var decoded=new AnimationResourceData(data.FrameCount,data.NodeCount,data.NodeListChecksum,(TagTool.Animations.FrameInfoType)data.FrameInfoType,member.PackedDataSizes.StaticNodeFlags,member.PackedDataSizes.AnimatedNodeFlags,member.PackedDataSizes.StaticDataSize);
        if(!decoded.Read(reader)||reader.Position!=bytes.Length)throw new InvalidDataException(owner+" animation resource parse incomplete");
        bool[] Bits(System.Collections.BitArray? b)=>b?.Cast<bool>().ToArray()??new bool[data.NodeCount];
        var raw=new {schema="installed-animation-decoded/v1",name=S(animation.Name),index,animationType=data.AnimationType.ToString(),frameInfoType=data.FrameInfoType.ToString(),frames=data.FrameCount,nodes=data.NodeCount,nodeListChecksum=data.NodeListChecksum,
            staticFlags=new {rotation=Bits(decoded.StaticRotatedNodeFlags),translation=Bits(decoded.StaticTranslatedNodeFlags),scale=Bits(decoded.StaticScaledNodeFlags)},
            animatedFlags=new {rotation=Bits(decoded.AnimatedRotatedNodeFlags),translation=Bits(decoded.AnimatedTranslatedNodeFlags),scale=Bits(decoded.AnimatedScaledNodeFlags)},
            staticData=decoded.Static_Data,animationData=decoded.Animation_Data,movementData=decoded.Movement_Data};
        return (JsonDocument.Parse(Newtonsoft.Json.JsonConvert.SerializeObject(raw)).RootElement.Clone(),bytes);
    }
}
