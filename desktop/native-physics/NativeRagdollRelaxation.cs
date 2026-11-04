using System.Text.Json;

// Powered ragdoll relaxation, H3EK biped_dead_motor_program (retail inlines the
// motor enable of constraint builder 477CD0 at 1635FD/1637FC). After creation
// B25CE0 calls B25580 (relaxation_poses frame from the `body` marker against
// world down/up) and B259C0 (frozen frame, then B251C0 motor targets). The dead
// update (B242DB..B2431D) re-selects once its counter exceeds ticks(0.1), and
// B25B30 sets every motor's strength from the root body's motion each tick.
// The caller supplies the animation-side inputs: node default rotations, each
// frame's local rotations, and the `body` marker chain from the root body (the
// gate pose at creation; afterwards 470CA0 holds those ancestors at their
// defaults, so every frame's chain is the default one). Selection uses
// the grounded frames 0-5; the +6 airborne term (B23DA0 dead counter) needs dead
// support history that is not hosted and is counted, never guessed.
// See docs/death-native-delta-2026-10-27.md.
internal sealed class NativeRagdollRelaxation
{
    internal const string Capability="h3-ragdoll-relaxation-v1";
    readonly NativeAuthoredConstraint[] constraints;
    readonly NativeBody root;
    readonly NativeBody[] bodies;
    readonly float[][] defaults;
    readonly float[][][] locals;
    readonly float[][] selection;
    readonly Dictionary<int,(float[][][] Locals,float[][] Selection)> phased=new();
    readonly int reselectTicks;
    readonly float tickLength;
    int frame=-1,counter,timer=-1,phase,unsupportedRun;
    float strength;
    internal int Frame=>frame;
    internal float Strength=>strength;
    internal int AirborneUnresolvedChecks{get;private set;}
    internal int Reselections{get;private set;}

    internal NativeRagdollRelaxation(JsonElement e,IReadOnlyList<NativeAuthoredConstraint> sessionConstraints,Func<string,NativeBody> body,int tickRate)
    {
        var members=e.GetProperty("lifetimes").EnumerateArray().Select(r=>r.GetString()!).ToHashSet();
        constraints=sessionConstraints.Where(c=>members.Contains(c.BodyA)&&members.Contains(c.BodyB)).ToArray();
        if(constraints.Length==0||!constraints.Any(c=>c.Motorised))throw new InvalidDataException("Relaxation needs the corpse's motorised authored constraints");
        bodies=members.Select(body).ToArray();root=body(e.GetProperty("rootLifetime").GetString()!);
        static float[] Q(JsonElement q){var v=q.EnumerateArray().Select(x=>x.GetSingle()).ToArray();if(v.Length!=4||v.Any(x=>!float.IsFinite(x)))throw new InvalidDataException("Finite quaternion required");return v;}
        static float[][] Nodes(JsonElement n)=>n.EnumerateArray().Select(Q).ToArray();
        defaults=Nodes(e.GetProperty("nodeDefaults"));
        locals=e.GetProperty("frames").EnumerateArray().Select(Nodes).ToArray();
        selection=Nodes(e.GetProperty("selection"));
        if(locals.Length==0||selection.Length!=locals.Length||locals.Any(f=>f.Length!=defaults.Length))throw new InvalidDataException("Relaxation frame tables do not match");
        if(constraints.Any(c=>c.NodeB<0||c.NodeB>=defaults.Length))throw new InvalidDataException("Constraint node outside the relaxation skeleton");
        if(e.TryGetProperty("phased",out var rows))foreach(var row in rows.EnumerateArray()){
            var l=row.GetProperty("frames").EnumerateArray().Select(Nodes).ToArray();var s=Nodes(row.GetProperty("selection"));
            if(l.Length!=locals.Length||s.Length!=locals.Length)throw new InvalidDataException("Phased relaxation tables do not match");
            phased[row.GetProperty("phase").GetInt32()]=(l,s);
        }
        // 36F150: ticks = trunc(seconds * rate + 0.5); 36F3C0: seconds = ticks * tick length.
        reselectTicks=(int)(0.1f*tickRate+0.5f);tickLength=1f/tickRate;
        // Creation: B25580 reads the node matrices the bodies were built from.
        Apply(Select(Q(e.GetProperty("creationSelection"))));
    }
    float[][] Locals(int frame)=>phased.TryGetValue(phase,out var p)?p.Locals[frame]:locals[frame];
    float[] SelectionFor(int frame)=>phased.TryGetValue(phase,out var p)?p.Selection[frame]:selection[frame];
    // B25580: `body` marker world axes (root body rotation x marker chain), the
    // largest of up.down, up.up, forward.down, forward.up, left.down, left.up,
    // strict > so the first maximum wins.
    int Select(float[] chain)
    {
        var t=root.Transform();var m=Matrix(chain);
        float Z(int column)=>t[2]*m[column*3]+t[6]*m[column*3+1]+t[10]*m[column*3+2];
        float forward=Z(0),left=Z(1),up=Z(2);
        float[] dots=[-up,up,-forward,forward,-left,left];
        float best=-float.MaxValue;int selected=0;
        for(int i=0;i<dots.Length;i++)if(dots[i]>best){best=dots[i];selected=i;}
        return selected;
    }
    // B259C0: freeze the frame, clear the re-selection counter, start the motion
    // timer on the first selection, then B251C0 targets and B25B30 strength.
    void Apply(int selected)
    {
        bool first=frame<0;frame=selected;counter=0;if(first)timer=phase;
        var poses=Locals(frame);
        foreach(var c in constraints){
            if(!c.Motorised)continue;
            float[] d=defaults[c.NodeB],l=poses[c.NodeB];
            c.SetTarget(Matrix(Multiply([d[0],d[1],d[2],d[3]*-1f],l)));
        }
        UpdateStrength();
    }
    // Dead update of one tick, before that tick's physics (B24180 at B242DB).
    internal void Tick(Func<NativeBody,int> contactCount)
    {
        phase++;
        unsupportedRun=bodies.All(b=>contactCount(b)==0)?unsupportedRun+1:0;
        counter=Math.Min(counter+1,126);
        if(counter>reselectTicks){
            if(unsupportedRun>=11)AirborneUnresolvedChecks++;
            int selected=Select(SelectionFor(frame));
            if(selected!=frame){Reselections++;Apply(selected);}
        }
        UpdateStrength();
    }
    // B25B30: motion (|v|^2 > 1 or |w|^2 > 22.2066) restarts the timer; strength
    // is 1 - seconds since then, clamped to [0, 1]. Skipped while no body is active.
    void UpdateStrength()
    {
        if(!bodies.Any(b=>b.ActiveIsland))return;
        float[] v=root.Vector(0x1e0),w=root.Vector(0x1f0);
        float vv=v[0]*v[0]+v[1]*v[1]+v[2]*v[2],ww=w[0]*w[0]+w[1]*w[1]+w[2]*w[2];
        // Thresholds 13CE87C (1.0) and 12E0EE8 (0x41B1A723).
        if(vv>1f||ww>BitConverter.Int32BitsToSingle(0x41B1A723))timer=phase;
        float s=0;
        if(timer>=0){
            float t=(float)(phase-timer)*tickLength;
            if(1f>t){float remaining=1f-t;s=1f>Math.Max(remaining,0f)?(remaining>0f?remaining:0f):1f;}
        }
        strength=s;
        foreach(var c in constraints)c.SetStrength(s);
    }
    // 2F12D0 quaternion product (x, y, z, w), in the engine's operation order.
    static float[] Multiply(float[] a,float[] b)=>[
        a[0]*b[3]+a[3]*b[0]+b[2]*a[1]-b[1]*a[2],
        a[3]*b[1]+a[1]*b[3]+a[2]*b[0]-b[2]*a[0],
        a[3]*b[2]+a[2]*b[3]+b[1]*a[0]-a[1]*b[0],
        a[3]*b[3]-a[0]*b[0]-b[1]*a[1]-b[2]*a[2]];
    // 41DE60: Halo 3x3 (forward, left, up) from a quaternion, s = 2/|q|^2.
    static float[] Matrix(float[] q)
    {
        float x=q[0],y=q[1],z=q[2],w=q[3],n=x*x+y*y+z*z+w*w,s=n>0.0001f?2f/n:0f;
        float xs=x*s,ys=y*s,zs=z*s,xx=x*xs,yy=y*ys,zz=z*zs,xy=x*ys,xz=x*zs,yz=y*zs,wx=w*xs,wy=w*ys,wz=w*zs;
        return [1f-(zz+yy),xy+wz,xz-wy, xy-wz,1f-(zz+xx),yz+wx, xz+wy,yz-wx,1f-(yy+xx)];
    }
    internal object Snapshot()=>new {frame,strength,counter,reselections=Reselections,airborneUnresolvedChecks=AirborneUnresolvedChecks,
        constraints=constraints.Select(c=>new {bodyA=c.BodyA,bodyB=c.BodyB,nodeB=c.NodeB,motorForces=c.MotorForces,target=c.Target}).ToArray()};
}
