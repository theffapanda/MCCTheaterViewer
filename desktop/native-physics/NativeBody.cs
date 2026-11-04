using System.Runtime.InteropServices;

internal sealed class NativeBody
{
    readonly NativeImage image;
    readonly nint physicsEntry, group, vector;
    internal readonly nint Address;
    internal NativeBody(NativeImage image, float[][] capsuleEnds, float radius, float[] position,
        float[] velocity, byte motionType, byte quality, float mass, float friction, float restitution, nint shapeOverride = 0,
        NativeBodyConfiguration? configuration = null, uint? collisionFilter = null, ushort contactCallbackDelay = 3)
    {
        this.image = image;
        if (capsuleEnds.Length != 2 || capsuleEnds.Any(p => p.Length != 3 || p.Any(v => !float.IsFinite(v)))
            || position.Length != 3 || position.Any(v => !float.IsFinite(v))
            || velocity.Length != 3 || velocity.Any(v => !float.IsFinite(v))
            || !float.IsFinite(radius) || radius <= 0 || !float.IsFinite(mass) || mass < 0 || (mass == 0 && motionType != 7)
            || !float.IsFinite(friction) || friction < 0 || !float.IsFinite(restitution) || restitution < 0
            || motionType < 1 || motionType > 8 || quality > 8)
            throw new InvalidDataException("Invalid native body configuration.");
        configuration?.Validate(requireDynamicInertia:motionType != 7);
        nint shape = image.Allocate(0x50), ends = image.Allocate(0x20), info = image.Allocate(0x100);
        for (int i = 0; i < 2; i++) for (int axis = 0; axis < 3; axis++)
            NativeImage.Float(ends + i * 16 + axis * 4, capsuleEnds[i][axis]);
        if(shapeOverride==0)image.Function<Capsule>(0x3eb120)(shape, ends, ends + 16, radius);
        else shape=shapeOverride;
        image.Function<Initialize>(0x413a70)(info);
        Marshal.WriteIntPtr(info + 8, shape);
        Marshal.WriteByte(info + 0xc0, motionType);
        Marshal.WriteByte(info + 0xc3, quality);
        Marshal.WriteInt16(info + 0x12, unchecked((short)contactCallbackDelay));
        NativeImage.Float(info + 0xa0, mass);
        NativeImage.Float(info + 0xac, friction);
        NativeImage.Float(info + 0xb0, restitution);
        for (int axis = 0; axis < 3; axis++) {
            NativeImage.Float(info + 0x20 + axis * 4, position[axis]);
            NativeImage.Float(info + 0x40 + axis * 4, velocity[axis]);
        }
        if(configuration != null) {
            // Constructor 413EF0 passes +30 rotation, +60 inertia and +90 COM
            // into 413C70, applies +40/+50 velocities through motion virtuals,
            // and copies +A4/+A8 damping. See construction disassembly report.
            Marshal.WriteInt32(info,unchecked((int)configuration.CollisionFilter));
            for(int i=0;i<4;i++)NativeImage.Float(info+0x30+i*4,configuration.Rotation[i]);
            for(int i=0;i<3;i++) {
                NativeImage.Float(info+0x50+i*4,configuration.AngularVelocity[i]);
                NativeImage.Float(info+0x90+i*4,configuration.CenterOfMass[i]);
                for(int j=0;j<3;j++)NativeImage.Float(info+0x60+i*16+j*4,configuration.Inertia[i*3+j]);
            }
            NativeImage.Float(info+0xa4,configuration.LinearDamping);
            NativeImage.Float(info+0xa8,configuration.AngularDamping);
        }
        if(collisionFilter is {} filter)Marshal.WriteInt32(info,unchecked((int)filter));
        Address = image.Allocate(0x280);
        image.Function<Create>(0x413ef0)(Address, info);
        physicsEntry = image.Allocate(0xc0); group = image.Allocate(0x60); vector = image.Allocate(16);
        Marshal.WriteIntPtr(physicsEntry + 0x20, group);
        Marshal.WriteInt32(physicsEntry + 0x28, 1);
        Marshal.WriteIntPtr(group + 0x50, Address);
    }
    internal void SetVelocity(float[] value)
        => ApplyVelocity(0x15f71c,value);
    internal void AddVelocity(float[] value)
        => ApplyVelocity(0x15fab4,value);
    internal void SetAngularVelocity(float[] value) => ApplyVelocity(0x15f784,value);
    void ApplyVelocity(int rva,float[] value)
    {
        if (value.Length != 3 || value.Any(v => !float.IsFinite(v))) throw new InvalidDataException("Finite body velocity required.");
        for (int i = 0; i < 3; i++) NativeImage.Float(vector + i * 4, value[i]);
        image.Function<SetVector>(rva)(physicsEntry, 0, vector);
    }
    internal void CacheMotion() => image.Function<Cache>(0x15d8f0)(physicsEntry,0);
    nint matrix;
    internal nint Component => physicsEntry;
    internal nint Record => group;
    // 15F638: real_matrix4x3 (scale, forward, left, up, position) -> hkTransform,
    // motion setTransform and broadphase update, inside the havok lock.
    internal void SetTransform(float[] position, float[] forward, float[] up)
        => image.Function<SetMatrix>(0x15f638)(physicsEntry, 0, TransformMatrix(position, forward, up));
    // The halo matrix 15F638 consumes; callers that need the hosted thread state
    // (the havok lock reads it) invoke 15F638 through NativeGroundProbe instead.
    internal nint TransformMatrix(float[] position, float[] forward, float[] up)
    {
        if (position.Length != 3 || forward.Length != 3 || up.Length != 3 || position.Concat(forward).Concat(up).Any(v => !float.IsFinite(v)))
            throw new InvalidDataException("Finite body transform required.");
        float[] left = [up[1]*forward[2]-up[2]*forward[1], up[2]*forward[0]-up[0]*forward[2], up[0]*forward[1]-up[1]*forward[0]];
        if (matrix == 0) matrix = image.Allocate(0x40);
        NativeImage.Float(matrix, 1);
        foreach (var (row, offset) in new[] { (forward, 4), (left, 0x10), (up, 0x1c), (position, 0x28) })
            for (int i = 0; i < 3; i++) NativeImage.Float(matrix + offset + i * 4, row[i]);
        return matrix;
    }
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate void SetMatrix(nint physicsEntry, int bodyIndex, nint matrix);
    internal byte MotionType=>Marshal.ReadByte(Address+0x100);
    internal bool ActiveIsland {get{nint island=Marshal.ReadIntPtr(Address+0xd8);return island!=0&&(Marshal.ReadByte(island+0x34)&0x0c)!=0;}}
    internal void ClampGameMotion(){
        if(MotionType==6)return;
        foreach(var binding in new[]{(Read:0x15f35c,Write:0x15f71c,Limit:0x8473c4),(Read:0x15f570,Write:0x15f784,Limit:0x847364)}){
            image.Function<SetVector>(binding.Read)(physicsEntry,0,vector);
            if(image.Function<Clamp>(0x578a0)(vector,NativeImage.Float(image.Base+binding.Limit))!=0)image.Function<SetVector>(binding.Write)(physicsEntry,0,vector);
        }
    }
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate byte Clamp(nint vector,float limit);
    internal object CachedMotion() => new {
        position=Enumerable.Range(0,3).Select(i=>NativeImage.Float(group+0x28+i*4)).ToArray(),
        velocity=Enumerable.Range(0,3).Select(i=>NativeImage.Float(group+0x34+i*4)).ToArray(),
        angularVelocity=Enumerable.Range(0,3).Select(i=>NativeImage.Float(group+0x40+i*4)).ToArray()
    };
    internal object Snapshot() => new {
        motionType = Marshal.ReadByte(Address + 0x100),
        quality = (ushort)Marshal.ReadInt16(Address + 0x4a),
        position = Vector(0x140), velocity = Vector(0x1e0),angularVelocity=Vector(0x1f0),
        transform=Transform(),
        friction=NativeImage.Float(Address+0x8c),restitution=NativeImage.Float(Address+0x90),
        collisionFilter=unchecked((uint)NativeImage.Int(Address+0x4c))
    };
    internal float[] Transform() => Enumerable.Range(0,16).Select(i=>NativeImage.Float(Address+0x110+i*4)).ToArray();
    internal float[] Vector(int offset) => Enumerable.Range(0,3).Select(i => NativeImage.Float(Address + offset + i * 4)).ToArray();
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate nint Initialize(nint self);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate nint Create(nint self, nint info);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate nint Capsule(nint self, nint a, nint b, float radius);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate void SetVector(nint physicsEntry, int bodyIndex, nint vector);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate void Cache(nint physicsEntry,int bodyIndex);
}

internal sealed record NativeBodyConfiguration(float[] Rotation,float[] AngularVelocity,float[] CenterOfMass,float[] Inertia,float LinearDamping,float AngularDamping,uint CollisionFilter)
{
    internal void Validate(bool requireDynamicInertia=true) {
        if(Rotation.Length!=4||AngularVelocity.Length!=3||CenterOfMass.Length!=3||Inertia.Length!=9
            ||Rotation.Concat(AngularVelocity).Concat(CenterOfMass).Concat(Inertia).Any(v=>!float.IsFinite(v))
            ||Math.Abs(Rotation.Sum(v=>v*v)-1)>0.0001f||!float.IsFinite(LinearDamping)||LinearDamping<0||!float.IsFinite(AngularDamping)||AngularDamping<0)
            throw new InvalidDataException("Finite authored body configuration and unit quaternion required");
        // Fixed motion (413E1D) does not consume the source inertia tensor.
        if(!requireDynamicInertia)return;
        // Symmetric positive-definite inertia is required; do not silently
        // replace a bad/sentinel tensor with unit mass or a diagonal estimate.
        var a=Inertia;
        float determinant=a[0]*(a[4]*a[8]-a[5]*a[7])-a[1]*(a[3]*a[8]-a[5]*a[6])+a[2]*(a[3]*a[7]-a[4]*a[6]);
        if(Math.Abs(a[1]-a[3])>1e-5||Math.Abs(a[2]-a[6])>1e-5||Math.Abs(a[5]-a[7])>1e-5||a[0]<=0||a[0]*a[4]-a[1]*a[3]<=0||!float.IsFinite(determinant)||determinant<=0)
            throw new InvalidDataException("Authored inertia must be symmetric positive definite");
    }
}
