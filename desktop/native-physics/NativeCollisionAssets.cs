using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text.Json;

// Restores the original 32-bit, quarter-addressed tag blocks into a private arena.
// The engine then constructs its own surface shapes, including edge ordering.
internal sealed class NativeCollisionAssets
{
    readonly NativeImage image;
    readonly nint arena;
    int used = 16;
    const int Capacity = 64 * 1024 * 1024;
    internal readonly nint Geometry;
    readonly nint mopp;
    readonly nint bspTag;
    internal readonly string MapSha256;
    internal readonly JsonElement BipedDefinitions;
    readonly nint materialGlobals;
    readonly int materialCount;
    internal object CharacterDefinitions()
    {
        var lookup = image.Function<MaterialLookup>(0x14b274);
        return new {
            mapSha256 = MapSha256, bipeds = BipedDefinitions,
            materials = Enumerable.Range(0, materialCount).Select(index => {
                short materialIndex = checked((short)index);
                nint row = lookup(ref materialIndex, materialGlobals);
                if (row == 0) throw new InvalidDataException("Native material lookup rejected an authored index.");
                return new { index, physicsFlags = Marshal.ReadInt32(row + 20), friction = NativeImage.Float(row + 24), restitution = NativeImage.Float(row + 28), density = NativeImage.Float(row + 32) };
            }).ToArray()
        };
    }
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate nint MaterialLookup(ref short index, nint globals);
    internal NativeCollisionAssets(NativeImage image, string directory)
    {
        this.image = image;
        using var manifest = JsonDocument.Parse(File.ReadAllBytes(Path.Combine(directory, "manifest.json")));
        MapSha256 = manifest.RootElement.GetProperty("mapSha256").GetString()!;
        BipedDefinitions = manifest.RootElement.GetProperty("bipeds").Clone();
        JsonDocument Read(JsonElement entry) {
            string name = entry.GetProperty("file").GetString()!;
            if (Path.GetFileName(name) != name) throw new InvalidDataException("Asset path must be local.");
            byte[] bytes = File.ReadAllBytes(Path.Combine(directory, name));
            if (!Convert.ToHexString(SHA256.HashData(bytes)).Equals(entry.GetProperty("sha256").GetString(), StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("Collision asset identity changed.");
            return JsonDocument.Parse(bytes);
        }
        arena = image.Allocate(Capacity);
        Marshal.WriteIntPtr(image.Base + 0x1fcf4c8, arena);
        // 14B274 resolves matg material indices through this original block.
        // Restore the authored physics prefix, not a shared fixture material.
        using var characterMaterials = Read(manifest.RootElement.GetProperty("characterMaterials"));
        var authoredMaterials = characterMaterials.RootElement.GetProperty("materials");
        materialCount = authoredMaterials.GetArrayLength();
        materialGlobals = Allocate(0x800);
        nint materialRows = Allocate(checked(materialCount * 0x170));
        Marshal.WriteInt32(materialGlobals + 0x464, materialCount);
        Marshal.WriteInt32(materialGlobals + 0x468, Compressed(materialRows));
        Marshal.WriteIntPtr(image.Base + 0xa46968, materialGlobals);
        for (int i = 0; i < materialCount; i++) {
            var row = authoredMaterials[i]; nint address = materialRows + i * 0x170;
            Marshal.WriteInt32(address, row.GetProperty("Name").GetProperty("value").GetInt32());
            Marshal.WriteInt32(address + 4, row.GetProperty("ParentName").GetProperty("value").GetInt32());
            Marshal.WriteInt16(address + 8, row.GetProperty("RuntimeMaterialIndex").GetInt16());
            Marshal.WriteInt16(address + 10, (short)row.GetProperty("Flags").GetProperty("value").GetInt32());
            Marshal.WriteInt32(address + 12, row.GetProperty("GeneralArmor").GetProperty("value").GetInt32());
            Marshal.WriteInt32(address + 16, row.GetProperty("SpecificArmor").GetProperty("value").GetInt32());
            Marshal.WriteInt32(address + 20, row.GetProperty("PhysicsFlags").GetInt32());
            NativeImage.Float(address + 24, row.GetProperty("Friction").GetSingle());
            NativeImage.Float(address + 28, row.GetProperty("Restitution").GetSingle());
            NativeImage.Float(address + 32, row.GetProperty("Density").GetSingle());
        }
        using var scenario = Read(manifest.RootElement.GetProperty("scenarioPhysics"));
        var softSurfaces = scenario.RootElement.GetProperty("softSurfaces");
        nint globals = Allocate(0x800), soft = Allocate(Math.Max(1, softSurfaces.GetArrayLength()) * 24);
        int si = 0;
        foreach (var s in softSurfaces.EnumerateArray()) {
            string[] fields = ["ClassBiped", "ClassDeadBiped", "ClassCratesVehicles", "ClassDebris"];
            for (int i=0;i<4;i++) NativeImage.Float(soft+si*24+(i+1)*4,s.GetProperty(fields[i]).GetSingle());
            si++;
        }
        Marshal.WriteInt32(globals+0x738,si); Marshal.WriteInt32(globals+0x73c,Compressed(soft));
        Marshal.WriteIntPtr(image.Base+0xa46a08,globals);
        var bsps=manifest.RootElement.GetProperty("bsps");
        if(bsps.GetArrayLength()!=1)throw new NotSupportedException("A single authored structure BSP is required.");
        var bsp = bsps[0];
        using var resource = Read(bsp.GetProperty("resource"));
        var geometries = resource.RootElement.GetProperty("CollisionBsps");
        if (geometries.GetArrayLength()!=1 || resource.RootElement.GetProperty("LargeCollisionBsps").GetArrayLength()!=0)
            throw new NotSupportedException("Only a single small BSP is currently supported.");
        Geometry = ReadGeometry(geometries[0]);
        using var physics = Read(bsp.GetProperty("physics"));
        var codes=physics.RootElement.GetProperty("CollisionMoppCodes");
        if(codes.GetArrayLength()!=1)throw new NotSupportedException("A single authored BSP MOPP is required.");
        mopp=ReadMopp(codes[0]);
        bspTag=Allocate(0x400);
        int tagIndex=bsp.GetProperty("tag").GetProperty("index").GetInt32();
        nint tags=Allocate((tagIndex+1)*8),scenarioBsps=Allocate(0x6c),resourceHeader=Allocate(0x30);
        Marshal.WriteIntPtr(image.Base+0xa49018,tags);
        Marshal.WriteInt32(tags+tagIndex*8+4,Compressed(bspTag));
        Marshal.WriteInt32(globals+0x18,1);Marshal.WriteInt32(globals+0x1c,Compressed(scenarioBsps));
        Marshal.WriteInt32(scenarioBsps+12,tagIndex);
        Marshal.WriteInt32(bspTag+0x384,Compressed(resourceHeader));
        Marshal.WriteInt32(resourceHeader,1);Marshal.WriteInt32(resourceHeader+4,Compressed(Geometry));
        Marshal.WriteInt32(bspTag+0x298,1);Marshal.WriteInt32(bspTag+0x29c,Compressed(mopp));
        string[] xyz=["X","Y","Z"];
        for(int i=0;i<3;i++) {
            NativeImage.Float(bspTag+0x2a8+i*4,physics.RootElement.GetProperty("MoppBoundsMin").GetProperty(xyz[i]).GetSingle());
            NativeImage.Float(bspTag+0x2b4+i*4,physics.RootElement.GetProperty("MoppBoundsMax").GetProperty(xyz[i]).GetSingle());
        }
        using var materialDoc=Read(bsp.GetProperty("materials"));
        var materials=materialDoc.RootElement;
        nint materialData=Allocate(materials.GetArrayLength()*24);
        Marshal.WriteInt32(bspTag+0x28,materials.GetArrayLength());Marshal.WriteInt32(bspTag+0x2c,Compressed(materialData));
        for(int i=0;i<materials.GetArrayLength();i++) {
            Marshal.WriteInt16(materialData+i*24+0x10,(short)materials[i].GetProperty("RuntimeGlobalMaterialIndex").GetInt32());
            Marshal.WriteInt16(materialData+i*24+0x12,(short)materials[i].GetProperty("ConveyorSurfaceIndex").GetInt32());
            Marshal.WriteInt16(materialData+i*24+0x14,(short)materials[i].GetProperty("SeamMappingIndex").GetInt32());
            Marshal.WriteInt16(materialData+i*24+0x16,(short)materials[i].GetProperty("Flags").GetProperty("value").GetInt32());
        }
        var definitions=resource.RootElement.GetProperty("InstancedGeometry");
        nint definitionData=Allocate(definitions.GetArrayLength()*0xc4);
        Marshal.WriteInt32(resourceHeader+0x18,definitions.GetArrayLength());Marshal.WriteInt32(resourceHeader+0x1c,Compressed(definitionData));
        var geometryPointers=new nint[definitions.GetArrayLength()];
        var moppPointers=new nint[definitions.GetArrayLength()];
        for(int i=0;i<definitions.GetArrayLength();i++) {
            nint geometry=ReadGeometry(definitions[i].GetProperty("CollisionInfo"));
            byte[] header=new byte[0x60];Marshal.Copy(geometry,header,0,header.Length);Marshal.Copy(header,0,definitionData+i*0xc4+0x14,header.Length);
            geometryPointers[i]=definitionData+i*0xc4+0x14;
            var instanceCodes=definitions[i].GetProperty("CollisionMoppCodes");
            if(instanceCodes.GetArrayLength()>1)throw new NotSupportedException("Multiple instance MOPPs.");
            if(instanceCodes.GetArrayLength()==1)moppPointers[i]=ReadMopp(instanceCodes[0]);
        }
        using var instanceDoc=Read(bsp.GetProperty("instances"));
        var instances=instanceDoc.RootElement;
        nint instanceData=Allocate(instances.GetArrayLength()*0x78);
        Marshal.WriteInt32(bspTag+0x1c0,instances.GetArrayLength());Marshal.WriteInt32(bspTag+0x1c4,Compressed(instanceData));
        for(int i=0;i<instances.GetArrayLength();i++) {
            var instance=instances[i];nint p=instanceData+i*0x78;
            NativeImage.Float(p,instance.GetProperty("Scale").GetSingle());
            var matrix=instance.GetProperty("Matrix");
            for(int row=0;row<4;row++)for(int col=0;col<3;col++)NativeImage.Float(p+4+(row*3+col)*4,matrix.GetProperty($"m{row+1}{col+1}").GetSingle());
            int definition=instance.GetProperty("DefinitionIndex").GetInt32();
            Marshal.WriteInt16(p+0x34,(short)definition);Marshal.WriteInt16(p+0x36,(short)instance.GetProperty("Flags").GetProperty("value").GetInt32());
            var shapes=instance.GetProperty("BspPhysics");
            if(shapes.GetArrayLength()==0)continue;
            if(shapes.GetArrayLength()!=1 || moppPointers[definition]==0)throw new NotSupportedException("Instance shape/MOPP binding.");
            var authored=shapes[0].GetProperty("GeometryShape");
            nint shape=Allocate(0xb0),descriptor=Allocate(16),center=Allocate(16),extent=Allocate(16);
            Marshal.WriteIntPtr(descriptor,geometryPointers[definition]);
            string[] axes=["I","J","K","W"];
            for(int a=0;a<4;a++) {NativeImage.Float(center+a*4,authored.GetProperty("AABB_Center").GetProperty(axes[a]).GetSingle());NativeImage.Float(extent+a*4,authored.GetProperty("AABB_Half_Extents").GetProperty(axes[a]).GetSingle());}
            image.Function<CreateGeometry>(0x21be14)(shape,0,descriptor,0,0,-1,authored.GetProperty("Scale").GetSingle(),0,center,extent);
            Marshal.WriteByte(shape+0x68,0);Marshal.WriteByte(shape+0x69,2);Marshal.WriteInt16(shape+0x6a,(short)i);
            image.Function<CreateMoppShape>(0x3f0ec0)(shape+0x70,shape,moppPointers[definition]);
            Marshal.WriteIntPtr(shape+0x70,image.Base+0x794fa0);
            Marshal.WriteInt32(p+0x60,1);Marshal.WriteInt32(p+0x64,Compressed(shape));
        }
        // Native 141C91 initialization of the shared surface-shape cache.
        byte[] empty=Enumerable.Repeat((byte)255,0x3800).ToArray();
        Marshal.Copy(empty,0,image.Base+0x2d126b0,empty.Length);
        Marshal.WriteInt64(image.Base+0x2d2deb0,0);
        Marshal.WriteByte(image.Base+0x2d2deb8,1);
    }
    nint Allocate(int bytes) {
        used=(used+15)&~15;
        if (bytes<0 || used>Capacity-bytes) throw new InvalidDataException("Collision arena capacity.");
        nint p=arena+used; used+=bytes; return p;
    }
    int Compressed(nint address) => checked((int)((address-arena)/4));
    nint ReadGeometry(JsonElement source) {
        nint bsp=Allocate(0x60);
        string[] fields=["Bsp3dNodes","Planes","Leaves","Bsp2dReferences","Bsp2dNodes","Surfaces","Edges","Vertices"];
        int[] sizes=[8,16,8,4,16,12,12,16];
        int Enum(JsonElement e,string f)=>e.GetProperty(f).GetProperty("value").GetInt32();
        for(int block=0;block<fields.Length;block++) {
            var rows=source.GetProperty(fields[block]); int count=rows.GetArrayLength();
            nint data=Allocate(count*sizes[block]);
            Marshal.WriteInt32(bsp+block*12,count); Marshal.WriteInt32(bsp+block*12+4,count==0?0:Compressed(data));
            int index=0;
            foreach(var row in rows.EnumerateArray()) {
                nint p=data+index++*sizes[block];
                void S(int offset,string f)=>Marshal.WriteInt16(p+offset,unchecked((short)row.GetProperty(f).GetInt32()));
                void F(int offset,JsonElement value)=>NativeImage.Float(p+offset,value.GetSingle());
                switch(block) {
                    case 0: Marshal.WriteInt64(p,unchecked((long)row.GetProperty("Value").GetUInt64())); break;
                    case 1: { var v=row.GetProperty("Value"); F(0,v.GetProperty("I"));F(4,v.GetProperty("J"));F(8,v.GetProperty("K"));F(12,v.GetProperty("D"));break; }
                    case 2: Marshal.WriteByte(p,(byte)Enum(row,"Flags"));Marshal.WriteByte(p+1,(byte)Enum(row,"Flags2"));S(2,"Bsp2dReferenceCount");Marshal.WriteInt32(p+4,unchecked((int)row.GetProperty("FirstBsp2dReference").GetUInt32()));break;
                    case 3:S(0,"PlaneIndex");S(2,"Bsp2dNodeIndex");break;
                    case 4:{var v=row.GetProperty("Plane");F(0,v.GetProperty("I"));F(4,v.GetProperty("J"));F(8,v.GetProperty("D"));S(12,"LeftChild");S(14,"RightChild");break;}
                    case 5:S(0,"Plane");S(2,"FirstEdge");S(4,"MaterialIndex");S(6,"BreakableSurfaceSet");S(8,"BreakableSurfaceIndex");Marshal.WriteByte(p+10,(byte)Enum(row,"Flags"));Marshal.WriteByte(p+11,row.GetProperty("BestPlaneCalculationVertex").GetByte());break;
                    case 6:{string[] names=["StartVertex","EndVertex","ForwardEdge","ReverseEdge","LeftSurface","RightSurface"];for(int j=0;j<6;j++)S(j*2,names[j]);break;}
                    case 7:{var v=row.GetProperty("Point");F(0,v.GetProperty("X"));F(4,v.GetProperty("Y"));F(8,v.GetProperty("Z"));S(12,"FirstEdge");S(14,"Sink");break;}
                }
            }
        }
        return bsp;
    }
    internal nint CreateCollection() {
        nint descriptor=Allocate(16),shape=Allocate(0x70);
        Marshal.WriteIntPtr(descriptor,Geometry);
        image.Function<CreateGeometry>(0x21be14)(shape,0,descriptor,0,0,-1,0,0,0,0);
        return shape;
    }
    nint ReadMopp(JsonElement source) {
        nint code=Allocate(0x40);
        var data=source.GetProperty("Data");
        byte[] bytes=data.EnumerateArray().Select(b=>b.GetByte()).ToArray();
        nint instructions=Allocate(bytes.Length);
        Marshal.Copy(bytes,0,instructions,bytes.Length);
        var offset=source.GetProperty("Info").GetProperty("Offset");
        string[] axes=["I","J","K","W"];
        for(int i=0;i<4;i++)NativeImage.Float(code+0x10+i*4,offset.GetProperty(axes[i]).GetSingle());
        Marshal.WriteIntPtr(code+0x20,instructions);
        Marshal.WriteInt32(code+0x28,bytes.Length);
        Marshal.WriteInt32(code+0x2c,unchecked((int)0x80000000)|bytes.Length);
        return code;
    }
    internal nint CreateMopp() {
        nint shape=Allocate(0x40),collection=Allocate(0x60);
        image.Function<CreateRoot>(0x21c864)(collection,0);
        image.Function<CreateMoppShape>(0x3f0ec0)(shape,collection,mopp);
        Marshal.WriteIntPtr(shape,image.Base+0x7fbc00);
        Marshal.WriteIntPtr(shape+0x38,collection);
        return shape;
    }
    internal object InspectChild(nint collection,int key) {
        nint shape=Allocate(0xc0);
        image.Function<GetChild>(0x21c0f8)(collection+0x20,key,shape);
        int count=Marshal.ReadByte(shape+0x2e);
        return new { key,type=NativeImage.Int(shape+0x18),count,
            vertices=Enumerable.Range(0,count).Select(i=>Enumerable.Range(0,3).Select(a=>NativeImage.Float(shape+0x40+i*16+a*4)).ToArray()).ToArray() };
    }
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate nint CreateGeometry(nint self,nint unused,nint descriptor,nint unused2,nint unused3,int model,float scale,nint unused4,nint center,nint extent);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate nint GetChild(nint self,int key,nint output);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate nint CreateMoppShape(nint self,nint collection,nint code);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate nint CreateRoot(nint self,int bspIndex);
}
