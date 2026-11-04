using System.Runtime.InteropServices;
using System.Text.Json;

internal sealed class NativeAuthoredConstraint
{
    internal readonly nint Address;
    readonly nint data;
    readonly bool ragdoll;
    readonly List<(nint Address,int Type,float Maximum,float Minimum)> motors=new();
    internal readonly string BodyA,BodyB;
    internal readonly int NodeA,NodeB;
    internal bool Motorised=>motors.Count>0;
    readonly NativeImage image;
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate nint Initialize(nint self);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate void Frame(nint self,nint pivotA,nint pivotB,nint axisA,nint axisB,nint perpendicularA,nint perpendicularB);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate nint Instance(nint self,nint a,nint b,nint data);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate nint Motor(nint context,nint descriptor,nint initial);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate void RagMotor(nint self,int axis,nint motor);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate void HingeMotor(nint self,nint motor);
    internal NativeAuthoredConstraint(NativeImage image,JsonElement model,JsonElement definition,JsonElement binding,
        string bodyA,NativeBody a,string bodyB,NativeBody b,bool motorsEnabled)
    {
        this.image=image;BodyA=bodyA;BodyB=bodyB;NodeA=definition.GetProperty("NodeA").GetInt32();NodeB=definition.GetProperty("NodeB").GetInt32();
        ragdoll=binding.GetProperty("Type").GetProperty("name").GetString()=="Ragdoll";
        if(definition.GetProperty("AScale").GetSingle()!=1||definition.GetProperty("BScale").GetSingle()!=1)
            throw new NotSupportedException("Scaled constraint frames require native compound-body conversion");
        data=image.Allocate(ragdoll?0x160:0xf0);
        image.Function<Initialize>(ragdoll?0x43bd90:0x417040)(data);
        nint V(string prefix,string field){var e=definition.GetProperty(prefix+field);string[] keys=field=="Position"?["X","Y","Z"]:["I","J","K"];nint p=image.Allocate(16);for(int i=0;i<3;i++)NativeImage.Float(p+i*4,e.GetProperty(keys[i]).GetSingle());return p;}
        // Game 168EDC ->1F8294 expands authored frames. 162F18 passes
        // ragdoll Left/Forward, hinge Up/Forward into native frame setters.
        image.Function<Frame>(ragdoll?0x43bfa0:0x417170)(data,V("A","Position"),V("B","Position"),V("A",ragdoll?"Left":"Up"),V("B",ragdoll?"Left":"Up"),V("A","Forward"),V("B","Forward"));
        float radians=NativeImage.Float(image.Base+0x846a04);
        void Bounds(string key,int lower,int upper,bool reverse){var range=definition.GetProperty(key);float x=range.GetProperty("Lower").GetSingle(),y=range.GetProperty("Upper").GetSingle();if(reverse){x=-x;y=-y;}NativeImage.Float(data+lower,Math.Min(x,y)*radians);NativeImage.Float(data+upper,Math.Max(x,y)*radians);}
        if(ragdoll){Bounds("TwistRange",0x124,0x128,false);Bounds("PlaneRange",0x14c,0x150,true);var cone=definition.GetProperty("ConeRange");NativeImage.Float(data+0x13c,Math.Max(cone.GetProperty("Lower").GetSingle(),cone.GetProperty("Upper").GetSingle())*radians);}
        else Bounds("LimitAngleBounds",0xd8,0xdc,true);
        float friction=binding.GetProperty("Friction").GetSingle();
        if(friction==0)friction=definition.GetProperty(ragdoll?"MaxFrictionTorque":"LimitFriction").GetSingle();
        NativeImage.Float(data+(ragdoll?0x118:0xd0),Math.Max(friction,NativeImage.Float(image.Base+0x8469dc)));
        var rows=binding.GetProperty(ragdoll?"RagdollMotors":"LimitedHingeMotors");
        if(rows.GetArrayLength()>1)throw new NotSupportedException("Multiple motor bindings per authored constraint");
        if(rows.GetArrayLength()==1){var row=rows[0];string[] slots=ragdoll?["TwistMotor","ConeMotor","PlaneMotor"]:["Motor"];
            for(int i=0;i<slots.Length;i++){
                var descriptor=row.GetProperty(slots[i]);int index=descriptor.GetProperty("Index").GetInt32();if(index<0)continue;
                int motorType=descriptor.GetProperty("Type").GetProperty("value").GetInt32();
                if(motorType==0)continue;
                if(motorType!=1&&motorType!=2)throw new NotSupportedException("Native authored motor type is not yet bound");
                var source=model.GetProperty(motorType==1?"DampedSpringMotors":"PositionMotors")[index];
                // Run game's PHMO motor conversion itself, including its fixed
                // minimum force and initial-position output (162D68).
                nint context=image.Allocate(0x60),phmo=image.Allocate(0x40),arena=image.Allocate(0x60),desc=image.Allocate(4),initial=image.Allocate(4);
                Marshal.WriteIntPtr(context+0x50,phmo);Marshal.WriteInt32(phmo+(motorType==1?0x20:0x2c),4);Marshal.WriteInt16(desc,(short)motorType);Marshal.WriteInt16(desc+2,0);
                string[] fields=motorType==1?["MaximumForce","MinimumForce","SpringK","Damping","InitialPosition"]:["MaximumForce","MinimumForce","Tau","Damping","ProportionRecoverVelocity","ConstantRecoverVelocity","InitialPosition"];
                for(int j=0;j<fields.Length;j++)NativeImage.Float(arena+0x14+j*4,source.GetProperty(fields[j]).GetSingle());
                nint old=Marshal.ReadIntPtr(image.Base+0x1fcf4c8);nint motor;
                try{Marshal.WriteIntPtr(image.Base+0x1fcf4c8,arena);motor=image.Function<Motor>(0x162d68)(context,desc,initial);}
                finally{Marshal.WriteIntPtr(image.Base+0x1fcf4c8,old);}
                motors.Add((motor,motorType,source.GetProperty("MaximumForce").GetSingle(),source.GetProperty("MinimumForce").GetSingle()));
                if(ragdoll)image.Function<RagMotor>(0x43c370)(data,new[]{0,2,1}[i],motor);
                else {NativeImage.Float(data+0xbc,NativeImage.Float(initial));image.Function<HingeMotor>(0x417420)(data,motor);}
            }
        }
        bool enabled=motorsEnabled&&motors.Count>0;
        Marshal.WriteByte(data+0xb2,enabled?(byte)1:(byte)0);Marshal.WriteByte(data+(ragdoll?0x112:0xca),enabled?(byte)0:(byte)1);
        Address=image.Allocate(0x58);image.Function<Instance>(0x417c20)(Address,a.Address,b.Address,data);
    }
    // H3EK 481300 (from B25B30): each motor's force is the authored PHMO
    // minimum + (maximum - minimum) * strength, stored as max force +1C and its
    // negation as min force +18. Raw tag values, not the converted motor.
    internal void SetStrength(float strength)
    {
        foreach(var m in motors){float force=(m.Maximum-m.Minimum)*strength+m.Minimum;NativeImage.Float(m.Address+0x1c,force);NativeImage.Float(m.Address+0x18,-force);}
    }
    // H3EK B251C0 target for this constraint from D, node B's relaxation rotation
    // relative to its default (Halo 3x3: forward, left, up). Limited hinge
    // (47D880): atan2f(D.left.x, D.left.y) into data +BC. Ragdoll (47D980, flag
    // 0): 41ECB0 transposes D; 625B40 makes its forward/left/up the hkRotation
    // columns; E8660 multiplies by the three columns at data +70; A3E90 stores
    // the result at data +C0..+EF.
    internal void SetTarget(float[] d)
    {
        if(!Motorised)return;
        if(!ragdoll){NativeImage.Float(data+0xbc,MathF.Atan2(d[3],d[4]));return;}
        float[][] a=[[d[0],d[3],d[6]],[d[1],d[4],d[7]],[d[2],d[5],d[8]]];
        for(int column=0;column<3;column++){
            nint b=data+0x70+column*16,output=data+0xc0+column*16;
            float bx=NativeImage.Float(b),by=NativeImage.Float(b+4),bz=NativeImage.Float(b+8);
            for(int lane=0;lane<3;lane++)NativeImage.Float(output+lane*4,a[0][lane]*bx+a[1][lane]*by+a[2][lane]*bz);
            NativeImage.Float(output+12,0);
        }
    }
    internal float[] MotorForces=>motors.Select(m=>NativeImage.Float(m.Address+0x1c)).ToArray();
    internal float[] Target=>ragdoll?Enumerable.Range(0,12).Select(i=>NativeImage.Float(data+0xc0+i*4)).ToArray():[NativeImage.Float(data+0xbc)];
    internal object Snapshot()=>new {bodyA=BodyA,bodyB=BodyB,type=ragdoll?"Ragdoll":"LimitedHinge",ownerAttached=Marshal.ReadIntPtr(Address+0x10)!=0,
        frames=Enumerable.Range(0,32).Select(i=>NativeImage.Float(data+0x30+i*4)).ToArray(),
        motorsEnabled=Marshal.ReadByte(data+0xb2)!=0,
        motorTypes=motors.Select(m=>m.Type==1?"SpringDamper":"Position").ToArray(),
        motorFields=motors.Select(m=>Enumerable.Range(0,m.Type==1?4:6).Select(i=>NativeImage.Float(m.Address+0x18+i*4)).ToArray()).ToArray(),
        dataBytes=Convert.ToBase64String(Bytes(data,ragdoll?0x160:0xf0))};
    static byte[] Bytes(nint p,int count){var bytes=new byte[count];Marshal.Copy(p,bytes,0,count);return bytes;}
}
