// SPDX-License-Identifier: GPL-3.0-or-later
// MCC Halo 3 layouts cross-checked against XboxChaos/Assembly Halo3MCC/Lbsp.xml.
using System.IO;
using System.Numerics;
using System.Text.Json;
using Reclaimer.Blam.Common;
using Reclaimer.Blam.Halo3;
using Reclaimer.IO;
using Reclaimer.Drawing;
using Reclaimer.Geometry;
using System.Windows.Media.Imaging;

public sealed class RetailLightmap
{
    [Offset(2)] public short BspIndex { get; set; }
    [Offset(8)] public float Range0 { get; set; }
    [Offset(32)] public float Range1 { get; set; }
    [Offset(56)] public float Range2 { get; set; }
    [Offset(80)] public float Range3 { get; set; }
    [Offset(104)] public float IntensityRange { get; set; }
    [Offset(224)] public TagReference Coefficients { get; set; }
    [Offset(240)] public TagReference Intensity { get; set; }
    [Offset(256)] public BlockCollection<ProbeBuffer> ProbeBuffers { get; set; } = null!;
    [Offset(268)] public BlockCollection<ClusterLight> Clusters { get; set; } = null!;
    [Offset(280)] public BlockCollection<InstanceLight> Instances { get; set; } = null!;
    [Offset(308)] public BlockCollection<LightMesh> Meshes { get; set; } = null!;
    [Offset(416)] public BlockCollection<InstanceUv> InstanceUvs { get; set; } = null!;
    [Offset(428)] public ResourceIdentifier Resource { get; set; }
}
[FixedSize(16)] public sealed class ProbeBuffer { [Offset(12)] public int Buffer { get; set; } }
[FixedSize(4)] public sealed class ClusterLight { [Offset(0)] public short Atlas { get; set; } [Offset(2)] public short Probe { get; set; } }
[FixedSize(8)] public sealed class InstanceLight { [Offset(0)] public short Atlas { get; set; } [Offset(2)] public short Probe { get; set; } [Offset(4)] public short Single { get; set; } }
[FixedSize(76)] public sealed class LightMesh { [Offset(0)] public BlockCollection<LightMeshPart> Parts { get; set; } = null!; [Offset(24)] public short Geometry { get; set; } [Offset(26)] public short Lighting { get; set; } [Offset(28)] public short Extra { get; set; } [Offset(30)] public short V3 { get; set; } [Offset(32)] public short V4 { get; set; } [Offset(34)] public short V5 { get; set; } [Offset(36)] public short V6 { get; set; } [Offset(38)] public short V7 { get; set; } }
// MCC Halo 3 render_geometry part TypeNew, separate from the flags at +13.
// Type 5 is a lightmap baking surface, not a visible plasma/emissive fixture.
[FixedSize(16)] public sealed class LightMeshPart { [Offset(4)] public ushort IndexStart { get; set; } [Offset(6)] public ushort IndexCount { get; set; } [Offset(12)] public byte Type { get; set; } }
[FixedSize(16)] public sealed class InstanceUv { [Offset(12)] public short Buffer { get; set; } }
public sealed class RetailBsp { [Offset(448)] public BlockCollection<InstanceBinding> Instances { get; set; } = null!; }
[FixedSize(120)] public sealed class InstanceBinding { [Offset(56)] public short UvIndex { get; set; } }

internal sealed class BakedLighting
{
    public RetailLightmap Data { get; }
    public VertexBufferInfo[] Buffers { get; }
    public int SingleProbe { get; private set; } = -1;
    private readonly byte[] resource;
    private readonly int[] offsets;
    private readonly ScenarioStructureBspTag structure;
    private readonly RetailBsp bindings;
    private readonly Dictionary<(string, int, Matrix4x4, float), Queue<int>> instanceIds = new();
    private readonly Dictionary<int, byte[]> bufferCache = new();
    private readonly List<object> atlasSets = new();
    private readonly HashSet<int> exportedAtlases = new();
    private readonly Dictionary<string,int> coverage = new() { ["atlas"] = 0, ["perVertex"] = 0, ["singleProbe"] = 0, ["fallback"] = 0, ["sky"] = 0 };
    public void RecordSky(int count) => coverage["sky"] += count;
    public bool IsLightmapOnly(int mesh, int part, MeshSegment segment)
    {
        var source = Data.Meshes[mesh].Parts[part];
        if (source.IndexStart != segment.IndexStart || source.IndexCount != segment.IndexLength)
            throw new InvalidDataException("Native render part does not match surface geometry.");
        return source.Type == 5;
    }
    public BakedLighting(ICacheFile cache, IIndexItem bsp)
    {
        if (!cache.Metadata.IsMcc || cache.CacheType < CacheType.MccHalo3U4) throw new InvalidDataException("Baked lighting requires a supported MCC Halo 3 cache.");
        var scenario = cache.TagIndex.GetGlobalTag("scnr").ReadMetadata<ScenarioTag>();
        var bspIndex = scenario.StructureBsps.ToList().FindIndex(b => b.BspReference.TagId == bsp.Id);
        var lightmap = scenario.ScenarioLightmapReference.Tag.ReadMetadata<ScenarioLightmapTag>();
        var tags = lightmap.LightmapRefs.Where(t => t.TagId >= 0).Select(t => t.Tag).ToList();
        var match = tags.FirstOrDefault(t => t.ReadMetadata<RetailLightmap>().BspIndex == bspIndex)
            ?? cache.TagIndex.First(t => t.ClassCode == "Lbsp" && t.TagName == bsp.TagName);
        Data = match.ReadMetadata<RetailLightmap>();
        structure = bsp.ReadMetadata<ScenarioStructureBspTag>(); bindings = bsp.ReadMetadata<RetailBsp>();
        if (Data.Clusters.Count != structure.Clusters.Count || Data.Instances.Count != structure.GeometryInstances.Count || bindings.Instances.Count != Data.Instances.Count) throw new InvalidDataException("Lighting placement counts differ from geometry.");
        for (int i=0;i<structure.GeometryInstances.Count;i++) {
            var instance=structure.GeometryInstances[i];var key=(instance.Name.Value,(int)instance.SectionIndex,instance.Transform,instance.TransformScale);
            if(!instanceIds.TryGetValue(key,out var ids))instanceIds[key]=ids=new Queue<int>();ids.Enqueue(i);
        }
        var zone = cache.TagIndex.GetGlobalTag("zone").ReadMetadata<CacheFileResourceGestaltTag>();
        var entry = zone.ResourceEntries[Data.Resource.ResourceIndex];
        using var cacheReader = cache.CreateReader(cache.DefaultAddressTranslator);
        using var reader = cacheReader.CreateVirtualReader(zone.FixupDataPointer.Address);
        reader.Seek(entry.FixupOffset + entry.FixupSize - 24, SeekOrigin.Begin);
        var count = reader.ReadInt32();
        if (count < 1 || count > 100000) throw new InvalidDataException("Invalid lighting resource buffer count.");
        reader.Seek(entry.FixupOffset, SeekOrigin.Begin); Buffers = reader.ReadArray<VertexBufferInfo>(count);
        offsets = entry.ResourceFixups.Take(count).Select(f => f.MaskedOffset).ToArray();
        resource = Data.Resource.ReadData(PageType.Auto);
    }
    public byte[] Buffer(int index)
    {
        if (bufferCache.TryGetValue(index, out var cached)) return cached;
        if (index < 0 || index >= Buffers.Length) throw new InvalidDataException("Invalid lighting buffer index.");
        var info = Buffers[index]; var offset = offsets[index];
        if (info.VertexCount < 1 || offset < 0 || info.DataLength < 1 || (long)offset + info.DataLength > resource.Length) throw new InvalidDataException("Invalid lighting buffer bounds.");
        return bufferCache[index] = resource.AsSpan(offset, info.DataLength).ToArray();
    }
    public (int atlas, int route, byte[] bytes) Bind(ModelPermutation permutation, int mesh, int count)
    {
        SingleProbe = -1;
        int atlas, probe, uvBuffer=-1;
        if (permutation.IsInstanced) {
            var key=(permutation.Name,mesh,permutation.Transform,permutation.UniformScale);
            if(!instanceIds.TryGetValue(key,out var ids)||ids.Count==0)throw new InvalidDataException("Cannot match geometry instance to its lighting.");
            var id=ids.Dequeue();var record=Data.Instances[id];atlas=record.Atlas;probe=record.Probe;
            if(atlas<0 && probe<0)SingleProbe=record.Single;
            if(atlas>=0){var uv=bindings.Instances[id].UvIndex;if(uv<0||uv>=Data.InstanceUvs.Count)throw new InvalidDataException("Invalid instance lighting UV binding.");uvBuffer=Data.InstanceUvs[uv].Buffer;}
        } else {
            var id=int.Parse(permutation.Name,System.Globalization.CultureInfo.InvariantCulture);
            if(id<0||id>=Data.Clusters.Count||structure.Clusters[id].SectionIndex!=mesh)throw new InvalidDataException("Invalid cluster lighting binding.");
            var record=Data.Clusters[id];atlas=record.Atlas;probe=record.Probe;
            if(atlas>=0)uvBuffer=Data.Meshes[mesh].Lighting;
        }
        var route=atlas>=0?1:probe>=0?2:SingleProbe>=0?4:0;
        int buffer=route==1?uvBuffer:route==2?Data.ProbeBuffers[probe].Buffer:-1;
        var bytes=route==0||route==4?Array.Empty<byte>():Buffer(buffer);
        if((route==1||route==2) && (Buffers[buffer].VertexCount!=count||bytes.Length!=count*(route==1?4:20)))throw new InvalidDataException("Lighting vertex stream does not match surface geometry.");
        coverage[route==1?"atlas":route==2?"perVertex":route==4?"singleProbe":"fallback"]+=count;
        return (atlas,route,bytes);
    }
    public (int atlas, int route, byte[] bytes) Fallback(int count)
    {
        SingleProbe = -1;
        coverage["fallback"] += count;
        return (-1, 0, Array.Empty<byte>());
    }
    public static void WriteVertex(BinaryWriter writer, (int atlas,int route,byte[] bytes) stream, int index)
    {
        writer.Write(stream.route==1?BitConverter.ToUInt16(stream.bytes,index*4)/65535f:0f);
        writer.Write(stream.route==1?BitConverter.ToUInt16(stream.bytes,index*4+2)/65535f:0f);
        writer.Write((float)stream.route);
        if(stream.route==3){
            for(int c=0;c<15;c++){var value=c<3?BitConverter.ToSingle(stream.bytes,index*12+c*4):0f;if(!float.IsFinite(value))throw new InvalidDataException("Non-finite sky lighting");writer.Write(value);}return;
        }
        // MCC PC stores five unsigned RGBA8 RGBE vectors: dominant intensity, SH0..SH3.
        // entry_points_fx static_per_vertex_vs: remap to signed, exponent *= 31.75.
        foreach(var vector in new[]{1,2,3,4,0})for(int channel=0;channel<3;channel++) {
            float value=0;
            if(stream.route==2){int p=index*20+vector*4;value=(stream.bytes[p+channel]/255f*2-1)*MathF.Pow(2,(stream.bytes[p+3]/255f*2-1)*31.75f);}
            if(!float.IsFinite(value))throw new InvalidDataException("Non-finite lighting coefficient.");writer.Write(value);
        }
    }
    public void ExportAtlas(int index,string output)
    {
        if(index<0||!exportedAtlases.Add(index))return;
        Console.WriteLine("Preparing original baked lighting atlas "+index);
        var coefficient=ExportLayers(Data.Coefficients.Tag.ReadMetadata<BitmapTag>(),index,8,"coeff",output);
        var intensity=ExportLayers(Data.Intensity.Tag.ReadMetadata<BitmapTag>(),index,2,"intensity",output);
        atlasSets.Add(new { index, coefficients=coefficient, intensity });
        Console.WriteLine("Original baked lighting atlas "+index+" ready; assembling map surfaces");
    }
    private static object ExportLayers(BitmapTag bitmap,int index,int expected,string kind,string output)
    {
        if(index>=bitmap.Bitmaps.Count)throw new InvalidDataException("Missing lighting atlas.");
        var info=bitmap.Bitmaps[index];var dds=bitmap.ToDds(index);var desc=dds.CreateDescriptor();
        if(info.Depth!=expected||info.MipmapCount!=0||desc.Width<1||desc.Height<1||desc.Width>4096||desc.Height>4096)throw new InvalidDataException("Unsupported lighting atlas dimensions or mip layout.");
        var bytes=dds.CopyPixelData();var layerSize=((desc.Width+desc.BlockWidth-1)/desc.BlockWidth)*((desc.Height+desc.BlockWidth-1)/desc.BlockWidth)*desc.BytesPerBlock;
        if(bytes.Length!=layerSize*expected)throw new InvalidDataException("Invalid lighting atlas byte count.");
        var files=new List<string>();
        for(int layer=0;layer<expected;layer++) {
            Console.WriteLine($"Preparing original baked lighting atlas {index}: {kind} layer {layer+1} / {expected}");
            var image=new DdsImage(desc.Height,desc.Width,desc.DxgiFormat,bytes.AsSpan(layer*layerSize,layerSize).ToArray()).ToBitmapSource();
            var file=$"lighting-{index}-{kind}-{layer}.png";var encoder=new PngBitmapEncoder();encoder.Frames.Add(BitmapFrame.Create(image));
            using var target=File.Create(Path.Combine(output,file));encoder.Save(target);files.Add(file);
        }
        return new{width=desc.Width,height=desc.Height,files};
    }
    public object Manifest() => new { schema="mcc-baked-diffuse/v1",vertices="lighting.bin",vertexStride=18,
        ranges=new[]{Data.Range0,Data.Range1,Data.Range2,Data.Range3,Data.IntensityRange},atlases=atlasSets,coverage,
        singleProbeBsp=Data.BspIndex,limitations="Original atlas/per-vertex lighting and authored instance SH9 probe bindings. Scenario object queries and complete materials/exposure/effects remain separate fidelity limits." };
    public static void Inspect(string input, string output)
    {
        Directory.CreateDirectory(output);var cache = CacheFactory.ReadCacheFile(input);var bsp = cache.TagIndex.Single(t => t.ClassCode == "sbsp");
        var light = new BakedLighting(cache, bsp);var d = light.Data;
        File.WriteAllText(Path.Combine(output, "inspect.json"), JsonSerializer.Serialize(new {
            cache = cache.CacheType.ToString(), ranges = new[]{d.Range0,d.Range1,d.Range2,d.Range3,d.IntensityRange},
            coefficients = d.Coefficients.Tag.TagName, intensity = d.Intensity.Tag.TagName,
            clusters = d.Clusters,instances = d.Instances,meshes = d.Meshes,probes = d.ProbeBuffers,uvs = d.InstanceUvs,
            instanceBindings=bsp.ReadMetadata<RetailBsp>().Instances,
            buffers = light.Buffers.Select((b,i)=>new{index=i,count=b.VertexCount,bytes=b.DataLength,stride=b.VertexCount==0?0:b.DataLength/b.VertexCount}),
            bitmaps=d.Coefficients.Tag.ReadMetadata<BitmapTag>().Bitmaps.Select(b=>new{b.Width,b.Height,b.Depth,b.BitmapFormat,b.MipmapCount})
        },new JsonSerializerOptions { WriteIndented = true }));
        foreach(var i in d.Meshes.SelectMany(m=>new[]{(int)m.Lighting,m.Extra,m.V3,m.V4,m.V5,m.V6,m.V7}).Concat(d.ProbeBuffers.Select(p=>p.Buffer)).Concat(d.InstanceUvs.Select(u=>(int)u.Buffer)).Where(i=>i>=0).Distinct())
            File.WriteAllBytes(Path.Combine(output,"buffer-"+i+".bin"),light.Buffer(i));
    }
}
