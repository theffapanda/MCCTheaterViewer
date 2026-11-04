using System.Runtime.InteropServices;
using System.Text.Json;

// The authored hierarchy is retained, including transformed primitive children
// and per-child collision filters. No hull or primitive substitutes a mesh.
internal static class NativeAuthoredShapes
{
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate nint Init(nint self);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate nint Transform(nint self,nint child,nint transform);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate nint List(nint self,nint children,int count);
    internal static string ArrayName(string type)=>type switch {"Sphere"=>"Spheres","Pill"=>"Pills","Box"=>"Boxes","Triangle"=>"Triangles","Polyhedron"=>"Polyhedra","List"=>"Lists","TriangleMesh"=>"Phantoms",_=>throw new NotSupportedException("Authored "+type+" shape storage requires its native runtime producer")};
    internal static nint Create(NativeImage image,JsonElement model,string type,int index,HashSet<string>? active=null,NativePhantoms? phantoms=null,int tag=0,NativeContactMaterials? materials=null)
    {
        active??=new();string key=type+":"+index;
        if(active.Count>=32||!active.Add(key))throw new InvalidDataException("Cyclic or excessively deep authored shape hierarchy");
        try{
            var array=model.GetProperty(ArrayName(type));if(index<0||index>=array.GetArrayLength())throw new InvalidDataException("Authored shape index outside PHMO");var source=array[index];
            if(type=="Polyhedron")return NativePolyhedron.Create(image,model,index,materials);
            if(type=="TriangleMesh"){
                if(phantoms==null)throw new NotSupportedException("Authored TriangleMesh shape storage requires its native runtime producer; select observe-native-overlaps explicitly for phantom observation");
                return phantoms.Create(tag,index,Create(image,model,source.GetProperty("ShapeType").GetProperty("name").GetString()!,source.GetProperty("ShapeIndex").GetInt32(),active,phantoms,tag,materials));
            }
            nint shape=image.Allocate(0x90);
            void Write(nint p,JsonElement vector,float w=0){var values=AuthoredPhysicsModels.Vector(vector);for(int i=0;i<3;i++){if(!float.IsFinite(values[i]))throw new InvalidDataException("Nonfinite authored shape vector");NativeImage.Float(p+i*4,values[i]);}NativeImage.Float(p+12,w);}
            if(type=="List"){
                int start=0;for(int i=0;i<index;i++)start+=array[i].GetProperty("ChildShapesSize").GetInt32();
                int count=source.GetProperty("ChildShapesSize").GetInt32();var rows=model.GetProperty("ListShapes");
                if(count<=0||count>1024||start+count>rows.GetArrayLength())throw new InvalidDataException("Authored list children outside storage");
                nint children=image.Allocate(count*8);
                for(int i=0;i<count;i++){var child=rows[start+i].GetProperty("Shape");Marshal.WriteIntPtr(children+i*8,Create(image,model,child.GetProperty("Type").GetProperty("name").GetString()!,child.GetProperty("Index").GetInt32(),active,phantoms,tag,materials));}
                image.Function<List>(0x3f12c0)(shape,children,count);
                nint childInfo=Marshal.ReadIntPtr(shape+0x30);
                for(int i=0;i<count;i++)Marshal.WriteInt32(childInfo+i*32+8,unchecked((int)rows[start+i].GetProperty("CollisionFilter").GetUInt32()));
                Marshal.WriteByte(shape+0x28,source.GetProperty("DisableWelding").GetByte());
                return shape;
            }
            float radius=source.GetProperty("ShapeBase").GetProperty("Radius").GetSingle();
            if(!float.IsFinite(radius)||radius<0)throw new InvalidDataException("Invalid authored shape radius");
            if(type=="Sphere"){
                image.Function<Init>(0x141488)(shape);NativeImage.Float(shape+0x20,radius);materials?.RegisterAuthored(shape,source);
                nint translated=image.Allocate(0x50);image.Function<Init>(0x140fcc)(translated);
                Marshal.WriteIntPtr(translated+0x30,shape);NativeImage.Float(translated+0x20,radius);Write(translated+0x40,source.GetProperty("Translation"),source.GetProperty("TranslationRadius").GetSingle());return translated;
            }
            if(type=="Box"){
                image.Function<Init>(0x16e988)(shape);NativeImage.Float(shape+0x20,radius);Write(shape+0x30,source.GetProperty("HalfExtents"),source.GetProperty("HalfExtentsRadius").GetSingle());materials?.RegisterAuthored(shape,source);
                nint transform=image.Allocate(64),wrapper=image.Allocate(0x80);
                string[] fields=["RotationI","RotationJ","RotationK","Translation"];
                for(int i=0;i<4;i++)Write(transform+i*16,source.GetProperty(fields[i]),source.GetProperty(fields[i]+"Radius").GetSingle());
                image.Function<Transform>(0x3f2000)(wrapper,shape,transform);return wrapper;
            }
            if(type=="Pill"){
                // 3EB120 copies XYZ then writes its radius into both endpoint W
                // lanes. Serialized endpoint W can differ by float32 rounding.
                if(source.GetProperty("BottomRadius").GetSingle()!=source.GetProperty("TopRadius").GetSingle())throw new NotSupportedException("Unequal authored pill radii require a different native shape");
                nint ends=image.Allocate(32);Write(ends,source.GetProperty("Bottom"));Write(ends+16,source.GetProperty("Top"));image.Function<Capsule>(0x3eb120)(shape,ends,ends+16,radius);materials?.RegisterAuthored(shape,source);return shape;
            }
            throw new NotSupportedException("Authored "+type+" native construction is not bound");
        }finally{active.Remove(key);}
    }
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate nint Capsule(nint self,nint a,nint b,float radius);
}
