using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

// Only immutable, authored geometry is cached. Native shapes, pointers, worlds,
// contacts and simulation state are still constructed fresh for each death.
internal sealed class NativeCollisionResource
{
    internal static readonly int[] Strides=[8,16,8,4,16,12,12,16];
    static readonly string[] Fields=["Bsp3dNodes","Planes","Leaves","Bsp2dReferences","Bsp2dNodes","Surfaces","Edges","Vertices"];
    const int MaxBytes=64*1024*1024;
    static readonly byte[] Magic=Encoding.ASCII.GetBytes("MCCCOL01");
    internal sealed record Mopp(float[] Offset,byte[] Instructions);
    internal sealed record Definition(byte[][] Geometry,Mopp? Code);
    internal readonly byte[][] Geometry;
    internal readonly Definition[] Definitions;
    internal readonly bool CacheHit;
    NativeCollisionResource(byte[][] geometry,Definition[] definitions,bool cacheHit){Geometry=geometry;Definitions=definitions;CacheHit=cacheHit;}

    internal static NativeCollisionResource Load(string directory,JsonElement entry)
    {
        string name=entry.GetProperty("file").GetString()!;
        if(Path.GetFileName(name)!=name)throw new InvalidDataException("Asset path must be local.");
        byte[] source=File.ReadAllBytes(Path.Combine(directory,name)),sourceHash=SHA256.HashData(source);
        if(!Convert.ToHexString(sourceHash).Equals(entry.GetProperty("sha256").GetString(),StringComparison.OrdinalIgnoreCase))throw new InvalidDataException("Collision asset identity changed.");
        string cache=Path.Combine(directory,"collision-v1-"+Convert.ToHexString(sourceHash).ToLowerInvariant()+".bin");
        try {
            using var input=File.OpenRead(cache);using var reader=new BinaryReader(input);
            if(input.Length<80||input.Length>MaxBytes+80||!reader.ReadBytes(8).SequenceEqual(Magic)||!reader.ReadBytes(32).SequenceEqual(sourceHash))throw new InvalidDataException("Collision cache header.");
            int size=reader.ReadInt32();byte[] expected=reader.ReadBytes(32);
            if(size<0||size>MaxBytes||input.Length-input.Position!=size)throw new InvalidDataException("Collision cache length.");
            byte[] payload=reader.ReadBytes(size);
            if(!SHA256.HashData(payload).SequenceEqual(expected))throw new InvalidDataException("Collision cache checksum.");
            return Unpack(payload);
        }catch(Exception error) when(error is IOException or InvalidDataException or UnauthorizedAccessException or ArgumentException or OverflowException) { }
        // Missing, corrupt, old or read-only caches retain the original source
        // route. Source hash verification above is mandatory even on a hit.
        var compiled=Compile(source);
        string temporary=cache+"."+Guid.NewGuid().ToString("N")+".tmp";
        try {
            byte[] payload=compiled.Pack();
            using(var output=File.Create(temporary))using(var writer=new BinaryWriter(output)){
                writer.Write(Magic);writer.Write(sourceHash);writer.Write(payload.Length);writer.Write(SHA256.HashData(payload));writer.Write(payload);
            }
            File.Move(temporary,cache,true);
        }catch(Exception error) when(error is IOException or UnauthorizedAccessException) { }
        finally{try{if(File.Exists(temporary))File.Delete(temporary);}catch(IOException){}catch(UnauthorizedAccessException){}}
        return compiled;
    }
    static NativeCollisionResource Compile(byte[] source)
    {
        using var doc=JsonDocument.Parse(source);var root=doc.RootElement;
        var bsps=root.GetProperty("CollisionBsps");
        if(bsps.GetArrayLength()!=1||root.GetProperty("LargeCollisionBsps").GetArrayLength()!=0)throw new NotSupportedException("Only a single small BSP is currently supported.");
        var geometry=CompileGeometry(bsps[0]);
        var definitions=root.GetProperty("InstancedGeometry").EnumerateArray().Select(row=>{
            var codes=row.GetProperty("CollisionMoppCodes");
            if(codes.GetArrayLength()>1)throw new NotSupportedException("Multiple instance MOPPs.");
            Mopp? code=null;
            if(codes.GetArrayLength()==1){var entry=codes[0];var offset=entry.GetProperty("Info").GetProperty("Offset");
                code=new Mopp(new[]{"I","J","K","W"}.Select(axis=>offset.GetProperty(axis).GetSingle()).ToArray(),entry.GetProperty("Data").EnumerateArray().Select(b=>b.GetByte()).ToArray());}
            return new Definition(CompileGeometry(row.GetProperty("CollisionInfo")),code);
        }).ToArray();
        return new NativeCollisionResource(geometry,definitions,false);
    }
    static byte[][] CompileGeometry(JsonElement source)
    {
        var blocks=new byte[8][];
        for(int block=0;block<8;block++){
            var rows=source.GetProperty(Fields[block]);int length=checked(rows.GetArrayLength()*Strides[block]);
            if(length>MaxBytes)throw new InvalidDataException("Collision block size.");
            using var output=new MemoryStream(length);using var w=new BinaryWriter(output);
            foreach(var row in rows.EnumerateArray()){
                void S(string f)=>w.Write(unchecked((short)row.GetProperty(f).GetInt32()));
                void Enum(string f)=>w.Write(unchecked((byte)row.GetProperty(f).GetProperty("value").GetInt32()));
                void V(string f,params string[] axes){var v=row.GetProperty(f);foreach(var axis in axes)w.Write(v.GetProperty(axis).GetSingle());}
                switch(block){
                    case 0:w.Write(row.GetProperty("Value").GetUInt64());break;
                    case 1:V("Value","I","J","K","D");break;
                    case 2:Enum("Flags");Enum("Flags2");S("Bsp2dReferenceCount");w.Write(row.GetProperty("FirstBsp2dReference").GetUInt32());break;
                    case 3:S("PlaneIndex");S("Bsp2dNodeIndex");break;
                    case 4:V("Plane","I","J","D");S("LeftChild");S("RightChild");break;
                    case 5:S("Plane");S("FirstEdge");S("MaterialIndex");S("BreakableSurfaceSet");S("BreakableSurfaceIndex");Enum("Flags");w.Write(row.GetProperty("BestPlaneCalculationVertex").GetByte());break;
                    case 6:foreach(var f in new[]{"StartVertex","EndVertex","ForwardEdge","ReverseEdge","LeftSurface","RightSurface"})S(f);break;
                    case 7:V("Point","X","Y","Z");S("FirstEdge");S("Sink");break;
                }
            }
            blocks[block]=output.ToArray();if(blocks[block].Length!=length)throw new InvalidDataException("Collision block stride.");
        }
        return blocks;
    }
    byte[] Pack()
    {
        using var output=new MemoryStream();using var w=new BinaryWriter(output);
        void GeometryRows(byte[][] geometry){foreach(var block in geometry){w.Write(block.Length);w.Write(block);}}
        GeometryRows(Geometry);w.Write(Definitions.Length);
        foreach(var definition in Definitions){GeometryRows(definition.Geometry);w.Write(definition.Code!=null);if(definition.Code is {} code){foreach(var value in code.Offset)w.Write(value);w.Write(code.Instructions.Length);w.Write(code.Instructions);}}
        if(output.Length>MaxBytes)throw new InvalidDataException("Collision cache size.");return output.ToArray();
    }
    static NativeCollisionResource Unpack(byte[] payload)
    {
        using var input=new MemoryStream(payload,false);using var r=new BinaryReader(input);
        byte[] Bytes(int stride){int length=r.ReadInt32();if(length<0||length%stride!=0||length>input.Length-input.Position)throw new InvalidDataException("Collision cache block bounds.");return r.ReadBytes(length);}
        byte[][] GeometryRows()=>Strides.Select(Bytes).ToArray();
        var geometry=GeometryRows();int count=r.ReadInt32();
        if(count<0||count>32768)throw new InvalidDataException("Collision cache definition count.");
        var definitions=new Definition[count];
        for(int i=0;i<count;i++){var rows=GeometryRows();Mopp? code=null;if(r.ReadBoolean()){float[] offset=[r.ReadSingle(),r.ReadSingle(),r.ReadSingle(),r.ReadSingle()];code=new Mopp(offset,Bytes(1));}definitions[i]=new Definition(rows,code);}
        if(input.Position!=input.Length)throw new InvalidDataException("Collision cache trailing bytes.");
        return new NativeCollisionResource(geometry,definitions,true);
    }
}
