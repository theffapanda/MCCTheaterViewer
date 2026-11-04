using System.Security.Cryptography;
using System.Text.Json;

static void Check(bool condition,string message){if(!condition)throw new Exception(message);}
static object Flag(int value)=>new{value};
var geometry=new {
    Bsp3dNodes=new[]{new{Value=ulong.MaxValue}},
    Planes=new[]{new{Value=new{I=-0.0f,J=1.25f,K=-3.5f,D=0.03125f}}},
    Leaves=new[]{new{Flags=Flag(255),Flags2=Flag(128),Bsp2dReferenceCount=-1,FirstBsp2dReference=uint.MaxValue}},
    Bsp2dReferences=new[]{new{PlaneIndex=-1,Bsp2dNodeIndex=32767}},
    Bsp2dNodes=new[]{new{Plane=new{I=1f,J=0f,D=-2f},LeftChild=-1,RightChild=-32768}},
    Surfaces=new[]{new{Plane=-1,FirstEdge=2,MaterialIndex=3,BreakableSurfaceSet=-1,BreakableSurfaceIndex=-1,Flags=Flag(255),BestPlaneCalculationVertex=(byte)2}},
    Edges=new[]{new{StartVertex=1,EndVertex=2,ForwardEdge=-1,ReverseEdge=4,LeftSurface=5,RightSurface=-1}},
    Vertices=new[]{new{Point=new{X=1.25f,Y=-2f,Z=.5f},FirstEdge=-1,Sink=-1}}
};
var root=Path.Combine(Path.GetTempPath(),"mcc-collision-cache-test-"+Guid.NewGuid().ToString("N"));Directory.CreateDirectory(root);
var path=Path.Combine(root,"collision.json");
var source=JsonSerializer.SerializeToUtf8Bytes(new{CollisionBsps=new[]{geometry},LargeCollisionBsps=Array.Empty<object>(),InstancedGeometry=new[]{new{
    CollisionInfo=geometry,CollisionMoppCodes=new[]{new{Info=new{Offset=new{I=1f,J=2f,K=3f,W=.125f}},Data=new byte[]{0,1,127,255}.Select(b=>(int)b).ToArray()}}
}}});
File.WriteAllBytes(path,source);
var hash=Convert.ToHexString(SHA256.HashData(source));var entry=JsonSerializer.SerializeToElement(new{file="collision.json",sha256=hash});
var cache=Path.Combine(root,"collision-v1-"+hash.ToLowerInvariant()+".bin");
void Equal(NativeCollisionResource a,NativeCollisionResource b){
    for(int i=0;i<8;i++){Check(a.Geometry[i].SequenceEqual(b.Geometry[i]),"geometry roundtrip");Check(a.Definitions[0].Geometry[i].SequenceEqual(b.Definitions[0].Geometry[i]),"instance roundtrip");}
    Check(a.Definitions[0].Code!.Offset.SequenceEqual(b.Definitions[0].Code!.Offset),"MOPP offset");Check(a.Definitions[0].Code!.Instructions.SequenceEqual(b.Definitions[0].Code!.Instructions),"MOPP data");
}
try{
    var cold=NativeCollisionResource.Load(root,entry);Check(!cold.CacheHit,"cold compile");
    var warm=NativeCollisionResource.Load(root,entry);Check(warm.CacheHit,"cache reuse");Equal(cold,warm);
    Check(cold.Geometry.Select(b=>b.Length).SequenceEqual(NativeCollisionResource.Strides),"packed strides");
    Check(BitConverter.ToUInt64(cold.Geometry[0])==ulong.MaxValue,"unsigned node bits");Check(BitConverter.ToInt32(cold.Geometry[1])==unchecked((int)0x80000000),"negative zero preserved");
    Check(cold.Geometry[2][0]==255&&cold.Geometry[2][1]==128&&BitConverter.ToUInt32(cold.Geometry[2],4)==uint.MaxValue,"flags and unsigned leaf index");
    Check(BitConverter.ToInt16(cold.Geometry[3])==-1&&BitConverter.ToInt16(cold.Geometry[4],14)==short.MinValue,"signed indices");
    var valid=File.ReadAllBytes(cache);
    foreach(var damage in new[]{"truncated","header","checksum","bounds","trailing"}){
        var bytes=(byte[])valid.Clone();
        if(damage=="truncated")bytes=bytes[..10];
        else if(damage=="header")bytes[0]^=1;
        else if(damage=="checksum")bytes[^1]^=1;
        else{
            if(damage=="bounds")BitConverter.GetBytes(int.MaxValue).CopyTo(bytes,76);
            else {Array.Resize(ref bytes,bytes.Length+1);BitConverter.GetBytes(bytes.Length-76).CopyTo(bytes,40);}
            SHA256.HashData(bytes.AsSpan(76)).CopyTo(bytes,44);
        }
        File.WriteAllBytes(cache,bytes);var recovered=NativeCollisionResource.Load(root,entry);Check(!recovered.CacheHit,damage+" must rebuild");Equal(cold,recovered);
        Check(NativeCollisionResource.Load(root,entry).CacheHit,"repaired cache");
    }
    File.WriteAllBytes(path,source.Concat(new byte[]{32}).ToArray());
    try{NativeCollisionResource.Load(root,entry);throw new Exception("changed source accepted");}catch(InvalidDataException e) when(e.Message=="Collision asset identity changed."){}
    File.WriteAllBytes(path,source);
    File.Delete(cache);Directory.CreateDirectory(cache);
    Equal(cold,NativeCollisionResource.Load(root,entry));Check(Directory.Exists(cache),"unwritable cache fallback");Directory.Delete(cache);
    await Task.WhenAll(Enumerable.Range(0,8).Select(_=>Task.Run(()=>Equal(cold,NativeCollisionResource.Load(root,entry)))));
    Check(NativeCollisionResource.Load(root,entry).CacheHit,"concurrent writers publish complete cache");
    Check(!Directory.EnumerateFiles(root,"*.tmp").Any(),"temporary files cleaned");
    Console.WriteLine("Collision cache: exact binary roundtrip, signed/unsigned values, corruption recovery, source verification, unwritable cache and concurrent writers passed.");
}finally{
    string resolved=Path.GetFullPath(root),parent=Path.GetFullPath(Path.GetTempPath()).TrimEnd(Path.DirectorySeparatorChar);
    if(!string.Equals(Path.GetDirectoryName(resolved),parent,StringComparison.OrdinalIgnoreCase)||!Path.GetFileName(resolved).StartsWith("mcc-collision-cache-test-",StringComparison.Ordinal))throw new IOException("Unsafe test cleanup path.");
    Directory.Delete(resolved,true);
}
