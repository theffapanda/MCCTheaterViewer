using System.Text.Json;

// One persistent native world per helper process. The caller supplies ordered
// simulation operations, not interpolated render frames or contact snapshots.
internal sealed class NativeSession : IDisposable
{
    readonly NativeImage image;
    readonly NativeCollisionAssets assets;
    readonly NativeWorld world;
    readonly NativeContacts contacts;
    readonly NativeContactMaterials? contactMaterials;
    readonly NativePhantoms phantoms;
    readonly Dictionary<string,NativeBody> bodies=new();
    readonly HashSet<string> lifetimes=new();
    readonly float delta;
    int nextTick;
    AuthoredPhysicsModels? authored;
    NativeGroundProbe? groundProbe;
    NativeObjectCorrection? correction;
    string? correctionRefusal;
    NativeRagdollRelaxation? relaxation;
    readonly int tickRate;
    readonly nint rootShape;
    nint keyTrace;
    readonly Dictionary<string,object> provenance=new();
    readonly List<NativeAuthoredConstraint> constraints=new();
    readonly Dictionary<string,(int Tag,int Index)> authoredIdentity=new();
    AuthoredPhysicsModels Authored()=>authored??=new AuthoredPhysicsModels(assetsDirectory,assets.MapSha256);
    readonly string assetsDirectory;
    readonly Dictionary<string,double> startupMs=new();
    internal NativeSession(string dll,string directory,int tickRate,string mapHash,bool corpseGroups=false)
    {
        var startup=System.Diagnostics.Stopwatch.StartNew();
        void Mark(string phase){startupMs[phase]=startup.Elapsed.TotalMilliseconds;startup.Restart();}
        assetsDirectory=directory;
        image=new NativeImage(dll);
        Mark("engineImage");
        assets=new NativeCollisionAssets(image,directory);
        Mark("collisionAssets");
        foreach(var phase in assets.StartupMs)startupMs["collision."+phase.Key]=phase.Value;
        if(!assets.MapSha256.Equals(mapHash,StringComparison.OrdinalIgnoreCase))throw new InvalidDataException("Native world map identity mismatch.");
        world=new NativeWorld(image,tickRate,corpseGroups);delta=1f/tickRate;this.tickRate=tickRate;
        contactMaterials=corpseGroups?new NativeContactMaterials(image):null;
        contacts=new NativeContacts(image,contactMaterials);
        phantoms=new NativePhantoms(image);
        Mark("world");
        // Root collection owns the authored BSP and instance MOPP shapes.
        rootShape=assets.CreateMopp();
        if(Environment.GetEnvironmentVariable("NATIVE_TRACE_ROOT_KEYS")=="1") {
            // Diagnostic only: a native thunk on the root container's getChildShape
            // slot (vtable +0x28 -> 21CF6C) records each requested key, then jumps on.
            nint collection=System.Runtime.InteropServices.Marshal.ReadIntPtr(rootShape+0x38);
            nint vtable=System.Runtime.InteropServices.Marshal.ReadIntPtr(collection+0x20),copy=image.Allocate(0x100);
            for(int i=0;i<32;i++)System.Runtime.InteropServices.Marshal.WriteIntPtr(copy+i*8,System.Runtime.InteropServices.Marshal.ReadIntPtr(vtable+i*8));
            keyTrace=image.Allocate(8+0x1000*4);
            nint target=System.Runtime.InteropServices.Marshal.ReadIntPtr(vtable+5*8);
            var code=new List<byte>{0x49,0xba};code.AddRange(BitConverter.GetBytes((long)keyTrace));
            code.AddRange(new byte[]{0x45,0x8b,0x1a,0x41,0x81,0xe3,0xff,0x0f,0,0,0x43,0x89,0x54,0x9a,0x08,0x41,0xff,0x02,0x48,0xb8});
            code.AddRange(BitConverter.GetBytes((long)target));code.AddRange(new byte[]{0xff,0xe0});
            System.Runtime.InteropServices.Marshal.WriteIntPtr(copy+5*8,image.AllocateCode(code.ToArray()));
            System.Runtime.InteropServices.Marshal.WriteIntPtr(collection+0x20,copy);
            Console.Error.WriteLine($"Root key trace on; getChildShape slot target RVA {(long)(target-image.Base):X}.");
        }
        // Retail 143B6C retains 413A70's material defaults (.5 friction/.4
        // restitution) when constructing the fixed map body. Persistent game
        // contacts replace them per surface, but TOI contacts retain them.
        // The map overrides filter to 1 and retains the fixed body's FFFF
        // callback delay; game listener registration sets 3 on dynamic bodies.
        var map=new NativeBody(image,[[0,0,.55f],[0,0,.175f]],.175f,[0,0,0],[0,0,0],7,1,1,.5f,.4f,rootShape,
            collisionFilter:1,contactCallbackDelay:ushort.MaxValue);
        phantoms.Register(map,"$map");world.AddBody(map.Address);
        Mark("mapBody");
    }
    static float[] Vector(JsonElement e)=>e.EnumerateArray().Select(x=>x.GetSingle()).ToArray();
    NativeBody Body(JsonElement e)=>bodies.TryGetValue(e.GetProperty("lifetime").GetString()!,out var body)?body:throw new InvalidDataException("Body lifetime is not live.");
    internal object Execute(JsonElement e)
    {
        switch(e.GetProperty("op").GetString()) {
            case "authored-models":return Authored().Catalog();
            case "authored-model":return Authored().Describe(e.GetProperty("tagIndex").GetInt32());
            case "bind-authored-constraints": {
                int tag=e.GetProperty("tagIndex").GetInt32();var model=Authored().Load(tag);
                var mapping=e.GetProperty("bodies").EnumerateArray().ToDictionary(r=>r.GetProperty("bodyIndex").GetInt32(),r=>r.GetProperty("lifetime").GetString()!);
                var definitions=model.GetProperty("RigidBodies");
                if(mapping.Any(r=>r.Key<0||r.Key>=definitions.GetArrayLength()||!bodies.ContainsKey(r.Value)||!authoredIdentity.TryGetValue(r.Value,out var identity)||identity!=(tag,r.Key)))throw new InvalidDataException("Live authored body mapping with matching PHMO identity required");
                var selected=mapping.Keys.Select(index=>(node:definitions[index].GetProperty("Node").GetInt32(),index)).ToArray();
                if(selected.Select(r=>r.node).Distinct().Count()!=selected.Length)throw new InvalidDataException("Select exactly one authored body variant per node explicitly");
                var nodes=selected.ToDictionary(r=>r.node,r=>r.index);
                if(!definitions.EnumerateArray().Select(r=>r.GetProperty("Node").GetInt32()).Distinct().All(nodes.ContainsKey))throw new InvalidDataException("Complete selected authored node mapping required");
                bool enabled=e.GetProperty("motorsEnabled").GetBoolean();
                var pending=new List<NativeAuthoredConstraint>();
                foreach(var edge in model.GetProperty("NodeEdges").EnumerateArray())foreach(var binding in edge.GetProperty("Constraints").EnumerateArray()){
                    string type=binding.GetProperty("Type").GetProperty("name").GetString()!;
                    if(type!="Ragdoll"&&type!="LimitedHinge")throw new NotSupportedException("Unsupported authored constraint type; refusing a partial ragdoll");
                    if((binding.GetProperty("Flags").GetProperty("value").GetInt32()&4)!=0)throw new NotSupportedException("Runtime-disabled authored constraint requires explicit selection");
                    var definition=model.GetProperty(type=="Ragdoll"?"RagdollConstraints":"LimitedHingeConstraints")[binding.GetProperty("Index").GetInt32()];
                    string a=mapping[nodes[definition.GetProperty("NodeA").GetInt32()]],b=mapping[nodes[definition.GetProperty("NodeB").GetInt32()]];
                    if(constraints.Any(c=>c.BodyA==a||c.BodyB==a||c.BodyA==b||c.BodyB==b))throw new InvalidDataException("Authored bodies already have a constraint assembly");
                    pending.Add(new NativeAuthoredConstraint(image,model,definition,binding,a,bodies[a],b,bodies[b],enabled));
                }
                foreach(var c in pending){world.AddConstraint(c.Address);constraints.Add(c);}
                foreach(var id in mapping.Values)if(provenance[id] is Dictionary<string,object?> source)source["constraintsApplied"]=pending.Any(c=>c.BodyA==id||c.BodyB==id);
                return new {tagIndex=tag,constraints=pending.Select(c=>c.Snapshot()).ToArray(),runtimeSelectionVerified=false};
            }
            case "create-authored-model": {
                if(!e.TryGetProperty("bodies",out var input))throw new NotSupportedException("Supply explicit runtime states for every authored body; refusing a partial ragdoll");
                int tag=e.GetProperty("tagIndex").GetInt32(),count=Authored().Load(tag).GetProperty("RigidBodies").GetArrayLength();
                var rows=input.EnumerateArray().ToArray();
                if(rows.Length==0||rows.Select(r=>r.GetProperty("bodyIndex").GetInt32()).Distinct().Count()!=rows.Length||rows.Any(r=>r.GetProperty("bodyIndex").GetInt32()<0||r.GetProperty("bodyIndex").GetInt32()>=count))throw new InvalidDataException("Unique explicit selected authored body states required");
                // An invalid operation terminates the isolated helper session;
                // callers cannot continue with a failed partial assembly.
                var created=new List<object>();
                foreach(var row in rows)created.Add(Execute(JsonSerializer.SerializeToElement(new {op="create-authored-body",tagIndex=tag,
                    bodyIndex=row.GetProperty("bodyIndex"),lifetime=row.GetProperty("lifetime"),state=row.GetProperty("state"),runtime=row.GetProperty("runtime"),phantomPolicy=e.TryGetProperty("phantomPolicy",out var observation)?observation.GetString():null})));
                var bound=Execute(JsonSerializer.SerializeToElement(new {op="bind-authored-constraints",tagIndex=tag,bodies=rows.Select(r=>new {bodyIndex=r.GetProperty("bodyIndex"),lifetime=r.GetProperty("lifetime")}),motorsEnabled=e.GetProperty("motorsEnabled")}));
                return new {bodies=created,assembly=bound};
            }
            case "create-authored-body": {
                string id=e.GetProperty("lifetime").GetString()!;
                if(string.IsNullOrWhiteSpace(id)||id.Length>256||lifetimes.Contains(id)||bodies.Count>=1024)throw new InvalidDataException("Unique body lifetime required");
                int tag=e.GetProperty("tagIndex").GetInt32(),index=e.GetProperty("bodyIndex").GetInt32();
                var row=Authored().Body(tag,index);var state=e.GetProperty("state");var runtime=e.GetProperty("runtime");
                // Runtime properties must be supplied explicitly. Serialized
                // flags/material coefficients do not certify game selection.
                var config=new NativeBodyConfiguration(Vector(state.GetProperty("rotation")),Vector(state.GetProperty("angularVelocity")),
                    AuthoredPhysicsModels.Vector(row.Body.GetProperty("CenterOfMass")),
                    new[]{"InertiaTensorX","InertiaTensorY","InertiaTensorZ"}.SelectMany(k=>AuthoredPhysicsModels.Vector(row.Body.GetProperty(k))).ToArray(),
                    row.Body.GetProperty("LinearDampening").GetSingle(),row.Body.GetProperty("AngularDampening").GetSingle(),runtime.GetProperty("collisionFilter").GetUInt32());
                string shapeType=row.Body.GetProperty("ShapeType").GetProperty("name").GetString()!;
                bool observe=e.TryGetProperty("phantomPolicy",out var phantomPolicy)&&phantomPolicy.GetString()=="observe-native-overlaps";
                nint nativeShape=NativeAuthoredShapes.Create(image,Authored().Load(tag),shapeType,row.Body.GetProperty("ShapeIndex").GetInt32(),phantoms:observe?phantoms:null,tag:tag,materials:contactMaterials);
                var body=new NativeBody(image,[[0,0,0],[0,0,0]],1,Vector(state.GetProperty("position")),Vector(state.GetProperty("velocity")),
                    runtime.GetProperty("motionType").GetByte(),runtime.GetProperty("quality").GetByte(),row.Body.GetProperty("Mass").GetSingle(),
                    runtime.GetProperty("friction").GetSingle(),runtime.GetProperty("restitution").GetSingle(),shapeOverride:nativeShape,configuration:config);
                var source=new Dictionary<string,object?>{{"tagIndex",tag},{"bodyIndex",index},{"nodeIndex",row.Body.GetProperty("Node").GetInt32()},{"shapeIndex",row.Body.GetProperty("ShapeIndex").GetInt32()},
                    {"phmoSha256",row.Source.GetProperty("sha256").GetString()},{"runtimeSelectionVerified",false},{"constraintsApplied",false}};
                contacts.Attach(body);phantoms.Register(body,id);world.AddBody(body.Address);bodies.Add(id,body);lifetimes.Add(id);provenance.Add(id,source);authoredIdentity.Add(id,(tag,index));
                return new {lifetime=id,body=body.Snapshot(),source};
            }
            case "character-definitions": return assets.CharacterDefinitions();
            case "root-key-trace": {
                if(keyTrace==0)return new{enabled=false};
                int count=NativeImage.Int(keyTrace),n=Math.Min(count,0x1000);
                var keys=Enumerable.Range(0,n).Select(i=>unchecked((uint)NativeImage.Int(keyTrace+8+i*4))).Distinct().ToArray();
                System.Runtime.InteropServices.Marshal.WriteInt32(keyTrace,0);
                return new{enabled=true,count,keys};
            }
           case "create": {
                if(contactMaterials!=null)throw new NotSupportedException("Corpse contact response requires an authored body with source leaf materials.");
                string id=e.GetProperty("lifetime").GetString()!;
                if(string.IsNullOrWhiteSpace(id)||id.Length>256||lifetimes.Contains(id)||bodies.Count>=1024)throw new InvalidDataException("Unique body lifetime required.");
                NativeBodyConfiguration? config=null;
                if(e.TryGetProperty("configuration",out var c))config=new NativeBodyConfiguration(Vector(c.GetProperty("rotation")),Vector(c.GetProperty("angularVelocity")),
                    Vector(c.GetProperty("centerOfMass")),Vector(c.GetProperty("inertia")),c.GetProperty("linearDamping").GetSingle(),c.GetProperty("angularDamping").GetSingle(),c.GetProperty("collisionFilter").GetUInt32());
                var body=new NativeBody(image,e.GetProperty("capsuleEnds").EnumerateArray().Select(Vector).ToArray(),e.GetProperty("radius").GetSingle(),Vector(e.GetProperty("position")),Vector(e.GetProperty("velocity")),e.GetProperty("motionType").GetByte(),e.GetProperty("quality").GetByte(),e.GetProperty("mass").GetSingle(),e.GetProperty("friction").GetSingle(),e.GetProperty("restitution").GetSingle(),configuration:config);
                contacts.Attach(body);phantoms.Register(body,id);world.AddBody(body.Address);bodies.Add(id,body);lifetimes.Add(id);
                return new {lifetime=id,body=body.Snapshot()};
            }
            case "remove": {
                string id=e.GetProperty("lifetime").GetString()!;var body=Body(e);
                foreach(var c in constraints.Where(c=>c.BodyA==id||c.BodyB==id).ToArray()){world.RemoveConstraint(c.Address);constraints.Remove(c);}
                foreach(var p in provenance)if(p.Value is Dictionary<string,object?> source)source["constraintsApplied"]=constraints.Any(c=>c.BodyA==p.Key||c.BodyB==p.Key);
                groundProbe?.Forget(id);
                world.RemoveBody(body.Address);phantoms.Remove(body);bodies.Remove(id);provenance.Remove(id);authoredIdentity.Remove(id);return new {removed=true};
            }
            case "place": {(groundProbe??=new NativeGroundProbe(image,assets)).Place(Body(e),Vector(e.GetProperty("position")),Vector(e.GetProperty("forward")),Vector(e.GetProperty("up")));return new {applied=true};}
            case "ground-probe": {
                string id=e.GetProperty("lifetime").GetString()!;int tag=e.GetProperty("bipedTagIndex").GetInt32();
                var biped=assets.BipedDefinitions.EnumerateArray().FirstOrDefault(b=>b.GetProperty("tag").GetProperty("index").GetInt32()==tag);
                if(biped.ValueKind!=JsonValueKind.Object)throw new InvalidDataException("Biped definition not in native assets.");
                groundProbe??=new NativeGroundProbe(image,assets);
                return groundProbe.Evaluate(id,Body(e),contacts,biped,Vector(e.GetProperty("position")),Vector(e.GetProperty("up")),
                    e.GetProperty("airborneProgram").GetBoolean(),e.GetProperty("recentGroundJump").GetBoolean());
            }
            // One explicit replicated object update applied at queue time, before
            // the tick's step (H3EK 36DC05 queues precede 36DDDF objects and
            // 36DDF3 physics). Selector/dispatcher in NativeObjectCorrection.
            case "replicated-object-update": {
                correction??=new NativeObjectCorrection(image);
                // After a refused (untraced) selector input the true body state is
                // unknown to the selector, so later updates are not evaluated.
                if(correctionRefusal!=null)return new {mode=(int?)null,applied=false,refused="stopped after earlier refusal: "+correctionRefusal};
                var outcome=correction.Apply(e,id=>bodies.TryGetValue(id,out var b)?b:throw new InvalidDataException("Body lifetime is not live."));
                correctionRefusal=JsonSerializer.SerializeToElement(outcome).GetProperty("refused").GetString();
                return outcome;
            }
            // Ragdoll relaxation (B25CE0 -> B25580/B259C0) right after the authored
            // corpse is created with its motors enabled; later steps run the dead
            // update's re-selection and strength before their physics.
            case "ragdoll-relaxation": {
                if(relaxation!=null)throw new InvalidDataException("One ragdoll relaxation per corpse session");
                relaxation=new NativeRagdollRelaxation(e,constraints,id=>bodies.TryGetValue(id,out var b)?b:throw new InvalidDataException("Body lifetime is not live."),tickRate);
                return relaxation.Snapshot();
            }
            case "velocity": {Body(e).SetVelocity(Vector(e.GetProperty("value")));return new {applied=true};}
            case "add-velocity": {Body(e).AddVelocity(Vector(e.GetProperty("value")));return new {applied=true};}
            case "angular-velocity": {Body(e).SetAngularVelocity(Vector(e.GetProperty("value")));return new {applied=true};}
            case "cache": {var body=Body(e);body.CacheMotion();return new {body=body.Snapshot(),cached=body.CachedMotion()};}
            case "step": {
                int tick=e.GetProperty("tick").GetInt32();if(tick!=nextTick)throw new InvalidDataException("Consecutive native simulation tick required.");
                // Object update (dead motor B24180) precedes physics 43CD90 and its
                // clamp/cache/gravity pass within a tick.
                relaxation?.Tick(contacts.Count);
                var gameForces=new List<(NativeBody Body,float[] Value)>();var grouped=new HashSet<string>();
                if(e.TryGetProperty("gameForceGroups",out var forceGroups))foreach(var group in forceGroups.EnumerateArray()){
                    uint flags=group.GetProperty("entryFlags").GetUInt32();float[] value=Vector(group.GetProperty("value"));
                    if(value.Length!=3||value.Any(v=>!float.IsFinite(v)))throw new InvalidDataException("Finite resolved game force required");
                    var members=group.GetProperty("lifetimes").EnumerateArray().Select(r=>r.GetString()!).ToArray();
                    if(members.Length==0||members.Any(id=>!grouped.Add(id)||!bodies.ContainsKey(id)))throw new InvalidDataException("Unique live game-force group membership required");
                    var selected=members.Select(id=>bodies[id]).ToArray();
                    if((flags&8)==0||!selected.Any(b=>b.ActiveIsland))continue;
                    foreach(var body in selected){body.ClampGameMotion();if((flags&2)==0&&body.ActiveIsland&&body.MotionType!=6&&body.MotionType!=7)gameForces.Add((body,value));}
                }
                // Caches precede forces, exactly as 15D710 ->15D8F0 ->15FAB4.
                // Forces have already passed the caller's game/body eligibility.
                foreach(var body in bodies.Values)body.CacheMotion();
                var changes=e.GetProperty("velocityChanges").EnumerateArray().Select(c=>(body:Body(c),value:Vector(c.GetProperty("value")))).ToArray();
                if(changes.Any(c=>c.value.Length!=3||c.value.Any(v=>!float.IsFinite(v))))throw new InvalidDataException("Finite velocity change required.");
                foreach(var c in changes)c.body.AddVelocity(c.value);
                foreach(var c in gameForces)c.Body.AddVelocity(c.Value);
                int status=world.Step(delta);if(status!=0)throw new InvalidOperationException($"Native simulation failed: {status}.");
                contacts.ThrowIfFailed();
                // "snapshot":"bake" returns only what a corpse bake stores (node
                // transform, position, live contact count) plus whether the body's
                // island is still simulated (a deactivated island keeps its state
                // until something wakes it). Snapshots read state after the step;
                // they never feed back into the simulation.
                if(e.TryGetProperty("snapshot",out var snapshotMode)&&snapshotMode.GetString()=="bake") {
                    var compact=bodies.Select(b=>new {lifetime=b.Key,body=new {position=b.Value.Vector(0x140),transform=b.Value.Transform()},contactCount=contacts.Count(b.Value),active=b.Value.ActiveIsland}).ToArray();
                    contacts.ClearEvents();phantoms.Clear();nextTick++;
                    if(relaxation!=null)return new {tick,delta,bodies=compact,relaxation=new {frame=relaxation.Frame,strength=relaxation.Strength,reselections=relaxation.Reselections,airborneUnresolvedChecks=relaxation.AirborneUnresolvedChecks}};
                    return new {tick,delta,bodies=compact};
                }
                var rows=bodies.Select(b=>new {lifetime=b.Key,body=b.Value.Snapshot(),source=provenance.GetValueOrDefault(b.Key),cached=b.Value.CachedMotion(),collision=contacts.Snapshot(b.Value)}).ToArray();
                var overlaps=phantoms.Snapshot();contacts.ClearEvents();phantoms.Clear();nextTick++;
                return new {tick,delta,bodies=rows,constraints=constraints.Select(c=>c.Snapshot()).ToArray(),phantoms=overlaps,relaxation=relaxation?.Snapshot()};
            }
            default:throw new InvalidDataException("Unknown native world operation.");
        }
    }
    internal static void Serve(string dll,string directory)
    {
        NativeSession? session=null;
        try {
            string? line;
            while((line=Console.ReadLine())!=null) {
                if(line.Length>4*1024*1024)throw new InvalidDataException("Native request size limit.");
                using var doc=JsonDocument.Parse(line);var root=doc.RootElement;
                object result;
                if(session==null) {
                    if(root.GetProperty("op").GetString()!="initialize")throw new InvalidDataException("Initialize native world first.");
                    bool corpseGroups=root.TryGetProperty("collisionPolicy",out var policy)&&policy.GetString()=="authored-corpse-no-self";
                    session=new NativeSession(dll,directory,root.GetProperty("tickRate").GetInt32(),root.GetProperty("mapSha256").GetString()!,corpseGroups);
                    result=new {schema="halo3-native-world/v1",nativeDllSha256=NativeImage.Sha256,mapSha256=session.assets.MapSha256,startupMs=session.startupMs,collisionResourceCacheHit=session.assets.ResourceCacheHit,
                        contactResponse=corpseGroups?NativeContacts.ResponseModel:"base-havok",replicatedCorrection=NativeObjectCorrection.Capability,ragdollRelaxation=NativeRagdollRelaxation.Capability};
                }else result=session.Execute(root);
                Console.WriteLine(JsonSerializer.Serialize(new {id=root.GetProperty("id"),ok=true,result}));
            }
        }catch(Exception e) {Console.Error.WriteLine(e.Message);Environment.ExitCode=1;}
        finally {session?.Dispose();}
    }
    public void Dispose(){contacts.KeepAlive();phantoms.KeepAlive();image.Dispose();}
}




