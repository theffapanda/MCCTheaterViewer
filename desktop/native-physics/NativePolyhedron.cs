using System.Runtime.InteropServices;
using System.Text.Json;

// Installed game's convex-vertices class, with untouched authored SIMD vertices
// and planes. Layout established by 3F4380/3F43A0/3F4520/3F4A40.
internal static class NativePolyhedron
{
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate nint Initialize(nint self);
    internal static nint Create(NativeImage image,JsonElement model,int index,NativeContactMaterials? materials=null)
    {
        var polys=model.GetProperty("Polyhedra");var poly=polys[index];
        int startV=0,startP=0;
        for(int i=0;i<index;i++){startV+=polys[i].GetProperty("FourVectorsSize").GetInt32();startP+=polys[i].GetProperty("PlaneEquationsSize").GetInt32();}
        int countV=poly.GetProperty("FourVectorsSize").GetInt32(),countP=poly.GetProperty("PlaneEquationsSize").GetInt32(),vertices=poly.GetProperty("NumVertices").GetInt32();
        var vectors=model.GetProperty("PolyhedronFourVectors");var planes=model.GetProperty("PolyhedronPlaneEquations");
        if(countV<=0||countP<=0||vertices<=0||countV!=(vertices+3)/4||startV+countV>vectors.GetArrayLength()||startP+countP>planes.GetArrayLength()||poly.GetProperty("Connectivity").GetInt32()!=0)
            throw new InvalidDataException("Unsupported authored convex storage");
        nint shape=image.Allocate(0x80),v=image.Allocate(countV*48),p=image.Allocate(countP*16);
        image.Function<Initialize>(0x16e8d8)(shape);
        NativeImage.Float(shape+0x20,poly.GetProperty("ShapeBase").GetProperty("Radius").GetSingle());
        void Write(nint to,IEnumerable<float> values){int i=0;foreach(float value in values){if(!float.IsFinite(value))throw new InvalidDataException("Nonfinite authored convex data");NativeImage.Float(to+i++*4,value);}}
        Write(shape+0x30,AuthoredPhysicsModels.Vector(poly.GetProperty("AabbHalfExtents")).Append(poly.GetProperty("AabbHalfExtentsRadius").GetSingle()));
        Write(shape+0x40,AuthoredPhysicsModels.Vector(poly.GetProperty("AabbCenter")).Append(poly.GetProperty("AabbCenterRadius").GetSingle()));
        for(int i=0;i<countV;i++)foreach(var (axis,j) in new[]{("X",0),("Y",1),("Z",2)}){
            var row=vectors[startV+i];Write(v+i*48+j*16,AuthoredPhysicsModels.Vector(row.GetProperty("FourVectors"+axis)).Append(row.GetProperty("FourVectors"+axis+"W").GetSingle()));
        }
        for(int i=0;i<countP;i++){var row=planes[startP+i].GetProperty("PlaneEquation");Write(p+i*16,new[]{"I","J","K","D"}.Select(k=>row.GetProperty(k).GetSingle()));}
        Marshal.WriteIntPtr(shape+0x50,v);Marshal.WriteInt32(shape+0x58,countV);Marshal.WriteInt32(shape+0x5c,unchecked((int)0x80000000)|countV);
        Marshal.WriteInt32(shape+0x60,vertices);Marshal.WriteIntPtr(shape+0x68,p);Marshal.WriteInt32(shape+0x70,countP);Marshal.WriteInt32(shape+0x74,unchecked((int)0x80000000)|countP);
        materials?.RegisterAuthored(shape,poly);
        return shape;
    }
}
