using System.Reflection;
using System.Runtime.InteropServices;
using System.Text.Json;

// Run against the installed, hash-pinned DLL and a verified Construct native
// asset cache. A second listener reads real solver memory after NativeContacts.
// No test method calls the production writer to calculate its expected result.
if (args.Length is < 2 or > 3) throw new ArgumentException("NativeContactResponse.Test <halo3.dll> <Construct native assets> [report.json]");
var results = new List<object>();
foreach (var surface in new[] { 2177, 1066 })
    foreach (bool reverse in new[] { false, true })
        results.Add(Fixture.Run(args[0], args[1], surface, reverse, false));
results.Add(Fixture.Run(args[0], args[1], 2177, false, true));
results.Add(Fixture.Run(args[0], args[1], 2177, false, false, true));
string report = JsonSerializer.Serialize(new { passed = true, binary = NativeImage.Sha256, cases = results });
if (args.Length == 3) { Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(args[2]))!); File.WriteAllText(args[2], report + Environment.NewLine); }
Console.WriteLine(report);

static class Fixture
{
    internal static object Run(string dll, string directory, int surface, bool reverse, bool slip, bool toiProbe = false)
    {
        using var image = new NativeImage(dll);
        var assets = new NativeCollisionAssets(image, directory);
        if (assets.MapSha256 != "94e85e24d042453d42dcd015c691d29603e12af6eb78ba5aab1d9c2128b6e8bd")
            throw new InvalidDataException("Fixture requires the pinned Construct map.");
        var materials = new NativeContactMaterials(image);
        var contacts = new NativeContacts(image, materials);
        var world = new NativeWorld(image, 60);
        using var phmo = JsonDocument.Parse(File.ReadAllBytes(Path.Combine(directory, "authored-physics/8071-physics-model.json")));
        using var collision = JsonDocument.Parse(File.ReadAllBytes(Path.Combine(directory, "bsp-0-collision.json")));
        using var bspMaterials = JsonDocument.Parse(File.ReadAllBytes(Path.Combine(directory, "bsp-0-materials.json")));
        using var sourceMaterials = JsonDocument.Parse(File.ReadAllBytes(Path.Combine(directory, "character-materials.json")));
        var geometry = collision.RootElement.GetProperty("CollisionBsps")[0];
        var surfaceSource = geometry.GetProperty("Surfaces")[surface];
        int materialIndex = bspMaterials.RootElement[surfaceSource.GetProperty("MaterialIndex").GetInt32()].GetProperty("RuntimeGlobalMaterialIndex").GetInt32();
        var materialSource = sourceMaterials.RootElement.GetProperty("materials")[materialIndex];
        float[] center = SurfaceCenter(geometry, surface);
        nint root = assets.CreateMopp(), collection = Marshal.ReadIntPtr(root + 0x38), leafBuffer = image.Allocate(0x200);
        nint environmentLeaf = image.Function<GetChild>(0x21cf6c)(collection + 0x20, (1 << 29) | surface, leafBuffer);
        Check(NativeImage.Int(environmentLeaf + 0x18) == 0x1e, "Fixture must use a real native BSP leaf.");
        Check(Marshal.ReadInt16(environmentLeaf + 0x30) == surfaceSource.GetProperty("MaterialIndex").GetInt16(), "BSP material identity");
        // Construct contains no slip surfaces. Change only this private generated
        // leaf's source flag for the explicit slip fixture, never the cache.
        if (slip) Marshal.WriteByte(environmentLeaf + 0x32, (byte)(Marshal.ReadByte(environmentLeaf + 0x32) | 0x40));
        nint pill = NativeAuthoredShapes.Create(image, phmo.RootElement, "Pill", 0, materials: materials);
        var pillSource = phmo.RootElement.GetProperty("Pills")[0];
        float friction = pillSource.GetProperty("Friction").GetSingle(), restitution = pillSource.GetProperty("Restitution").GetSingle();
        float[] bottom = AuthoredPhysicsModels.Vector(pillSource.GetProperty("Bottom"));
        float[] top = AuthoredPhysicsModels.Vector(pillSource.GetProperty("Top"));
        float radius = pillSource.GetProperty("ShapeBase").GetProperty("Radius").GetSingle();
        float[] position = [center[0] - (bottom[0] + top[0]) / 2, center[1] - (bottom[1] + top[1]) / 2,
            center[2] - Math.Min(bottom[2], top[2]) + radius + (toiProbe ? .5f : .015f)];
        // Retail 143B6C retains 413A70's body defaults: friction .5, restitution .4.
        // 413EF0 copies both to the native body; the persistent listener's
        // per-surface override does not run for TOI additions.
        NativeBody CreateMap() => new(image, [[0,0,0],[0,0,0]], 1, [0,0,0], [0,0,0], 7, 1, 1, .5f, .4f, environmentLeaf,
            collisionFilter: 1, contactCallbackDelay: ushort.MaxValue);
        NativeBody CreatePill() => new(image, [[0,0,0],[0,0,0]], 1, position, [0,0,toiProbe ? -100 : -1], 1, 4, 10, friction, restitution, pill);
        NativeBody map, body;
        if (reverse) { body = CreatePill(); map = CreateMap(); }
        else { map = CreateMap(); body = CreatePill(); }
        nint defaultInfo = image.Allocate(0x100);
        image.Function<InitializeBodyInfo>(0x413a70)(defaultInfo);
        float mapFriction = NativeImage.Float(defaultInfo + 0xac), mapRestitution = NativeImage.Float(defaultInfo + 0xb0);
        Check(mapFriction == .5f && mapRestitution == .4f, "Pinned native map-body constructor defaults");
        Check(NativeImage.Float(map.Address + 0x8c) == mapFriction && NativeImage.Float(map.Address + 0x90) == mapRestitution,
            "Actual fixed map-body material equals independent native constructor defaults");
        ushort defaultCallbackDelay = (ushort)Marshal.ReadInt16(defaultInfo + 0x12);
        Check(defaultCallbackDelay == ushort.MaxValue, "Pinned native contact callback delay default");
        // Reproduce 143B6C's three constructor-info writes independently of
        // NativeBody, then inspect 413EF0's real fixed-body output.
        Marshal.WriteIntPtr(defaultInfo + 8, environmentLeaf);
        Marshal.WriteInt32(defaultInfo, 1);
        Marshal.WriteByte(defaultInfo + 0xc0, 7);
        nint mapOracle = image.Allocate(0x280);
        image.Function<CreateBody>(0x413ef0)(mapOracle, defaultInfo);
        uint mapFilter = unchecked((uint)NativeImage.Int(mapOracle + 0x4c));
        ushort mapCallbackDelay = (ushort)Marshal.ReadInt16(mapOracle + 0x9a);
        Check(mapFilter == 1 && mapCallbackDelay == defaultCallbackDelay, "Pinned native fixed map-body filter and callback delay");
        Check(unchecked((uint)NativeImage.Int(map.Address + 0x4c)) == mapFilter
            && (ushort)Marshal.ReadInt16(map.Address + 0x9a) == mapCallbackDelay,
            "Actual fixed map-body filter and callback delay equal independent native constructor output");
        contacts.Attach(body);
        var audit = new AuditListener(image, body);
        if (reverse) { world.AddBody(body.Address); world.AddBody(map.Address); }
        else { world.AddBody(map.Address); world.AddBody(body.Address); }

        // Use the shipped writer as a native oracle. Only test-owned game/TLS
        // storage is hosted; no game callback or algorithm is patched.
        var probe = new NativeGroundProbe(image, assets);
        nint table = Marshal.ReadIntPtr(image.Base + 0x46b7710);
        Marshal.WriteIntPtr(table + 0x48, body.Component);
        nint call = (nint)typeof(NativeGroundProbe).GetMethod("Thunk", BindingFlags.Instance | BindingFlags.NonPublic)!.Invoke(probe, [0x15e1e0])!;
        var writer = Marshal.GetDelegateForFunctionPointer<WriteProperties>(call);
        var sqrt = image.Function<SquareRoot>(0x6f5612);
        float combinedFriction = sqrt(friction * materialSource.GetProperty("Friction").GetSingle());
        float combinedRestitution = sqrt(restitution * materialSource.GetProperty("Restitution").GetSingle());
        nint record = image.Allocate(0x44), expectedProps = image.Allocate(0x20);
        NativeImage.Float(record + 0x34, combinedFriction); NativeImage.Float(record + 0x38, combinedRestitution);
        Marshal.WriteByte(record + 0x40, slip ? (byte)0x40 : (byte)0);
        writer(record, expectedProps, 0);
        var expected = ReadPacked(expectedProps);
        Check(expected == (slip ? (ushort)0 : materialIndex == 99 ? (ushort)217 : (ushort)211, materialIndex == 99 ? (byte)44 : (byte)41), "Pinned native packing oracle");
        NativeImage.Float(record + 0x34, sqrt(friction * mapFriction));
        NativeImage.Float(record + 0x38, sqrt(restitution * mapRestitution));
        Marshal.WriteByte(record + 0x40, 0);
        writer(record, expectedProps, 0);
        var expectedToi = ReadPacked(expectedProps);
        Check(expectedToi == ((ushort)166, (byte)44), "Pinned native body-material packing oracle");

        for (int tick = 0; tick < 15; tick++) {
            body.AddVelocity([0, 0, -4.171259f / 60]);
            Check(world.Step(1f / 60) == 0, "Native world step");
            contacts.ThrowIfFailed(); audit.ThrowIfFailed();
        }
        Check(audit.Rows.Count > 0, "Native world produced no persistent contact.");
        Check(audit.Rows.Any(r => r.Phase == "add"), "Added response was observed.");
        Check(audit.Rows.Any(r => r.Phase == "process"), "Persistent response was observed.");
        foreach (var row in audit.Rows) Check((row.Friction, row.Restitution) == expected, $"Actual {row.Phase} solver properties {row.Friction}/{row.Restitution} != native oracle {expected}");
        int adds = audit.Adds, removals = audit.Removes;
        bool liveAtRemoval = audit.LiveCount > 0;
        world.RemoveBody(body.Address);
        contacts.ThrowIfFailed(); audit.ThrowIfFailed();
        Check(audit.LiveCount == 0 && (liveAtRemoval ? audit.Removes > removals : removals > 0),
            "Persistent contacts were retired by body removal or the preceding native separation.");
        Check(JsonSerializer.SerializeToElement(contacts.Snapshot(body)).GetProperty("contacts").GetArrayLength() == 0, "Production removal clears persistent identities.");
        if (toiProbe) position[2] -= .485f;
        probe.Place(body, position, [1,0,0], [0,0,1]); body.SetVelocity([0,0,-1]);
        world.AddBody(body.Address);
        // The original nonzero map restitution can leave the pill airborne at
        // tick ten. Run until a real persistent contact is available for the
        // callback controls, without changing its transform or response.
        for (int tick = 0; tick < 180 && (tick < 10 || audit.LiveCount == 0); tick++) {
            body.AddVelocity([0,0,-4.171259f / 60]); Check(world.Step(1f / 60) == 0, "Reused body world step");
            contacts.ThrowIfFailed(); audit.ThrowIfFailed();
        }
        Check(audit.Adds > adds, "Contact recreated after removal.");
        foreach (var row in audit.Rows) Check((row.Friction, row.Restitution) == expected, "Recreated contact properties match.");
        audit.CheckControlEvents(contacts, body, map, expected);
        foreach (var row in audit.ToiRows) Check((row.Friction,row.Restitution) == expectedToi, "Actual TOI retains native constructor-default map/body response.");
        if (toiProbe) Check(audit.ToiRows.Count > 0, "Fast impact must exercise native TOI callback.");
        contacts.KeepAlive(); audit.KeepAlive();
        return new { surface, materialIndex, reverseInsertion = reverse, slipFixture = slip, toiProbe, expectedPacked = new { friction = expected.Item1, restitution = expected.Item2 },
            mapBodyDefaults = new { friction = mapFriction, restitution = mapRestitution },
            mapBodyConfiguration = new { collisionFilter = mapFilter, contactCallbackDelay = mapCallbackDelay },
            expectedToiPacked = new { friction = expectedToi.Item1, restitution = expectedToi.Item2 },
            actualReadCount = audit.Rows.Count, actualToiReadCount = audit.ToiRows.Count,
            actualToiPacked = audit.ToiRows.Select(r => new { friction = r.Friction, restitution = r.Restitution }).Distinct().ToArray(),
            added = audit.Adds, removed = audit.Removes, liveAtRemoval, ownerOrders = audit.Rows.Select(r => r.BodyIsA).Distinct().ToArray(), controls = audit.Controls };
    }
    internal static void Check(bool test, string message) { if (!test) throw new InvalidOperationException(message); }
    internal static (ushort, byte) ReadPacked(nint fullProperties) => ((ushort)Marshal.ReadInt16(fullProperties + 0x10), Marshal.ReadByte(fullProperties + 0x12));
    static float[] SurfaceCenter(JsonElement geometry, int surface) {
        var source = geometry.GetProperty("Surfaces")[surface]; var edges = geometry.GetProperty("Edges"); var vertices = geometry.GetProperty("Vertices");
        int first = source.GetProperty("FirstEdge").GetInt32(), edge = first; var points = new List<float[]>();
        do {
            Check(points.Count < 128, "Fixture surface edge cycle");
            var e = edges[edge]; bool left = e.GetProperty("LeftSurface").GetInt32() == surface;
            var p = vertices[e.GetProperty(left ? "StartVertex" : "EndVertex").GetInt32()].GetProperty("Point");
            points.Add([p.GetProperty("X").GetSingle(), p.GetProperty("Y").GetSingle(), p.GetProperty("Z").GetSingle()]);
            edge = e.GetProperty(left ? "ForwardEdge" : "ReverseEdge").GetInt32();
        } while (edge != first);
        return Enumerable.Range(0,3).Select(a => points.Average(p => p[a])).ToArray();
    }
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate nint GetChild(nint self, int key, nint output);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate nint InitializeBodyInfo(nint self);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate nint CreateBody(nint self, nint info);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate void WriteProperties(nint record, nint properties, int component);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate float SquareRoot(float value);
}

sealed class AuditListener
{
    readonly NativeImage image;
    readonly NativeBody body;
    readonly Callback add, confirm, remove, process;
    readonly Dictionary<(nint,ushort), nint> live = new();
    readonly nint listener;
    Exception? failure;
    internal readonly List<Row> Rows = new();
    internal readonly List<Row> ToiRows = new();
    internal int Adds, Removes, Controls;
    internal int LiveCount => live.Count;
    internal AuditListener(NativeImage image, NativeBody body) {
        this.image = image; this.body = body;
        add = (_, e) => Safe(() => {
            if (NativeImage.Int(e + 0x10) != 1) {
                var packed = Fixture.ReadPacked(Marshal.ReadIntPtr(e+0x30)-8);
                ToiRows.Add(new("toi",packed.Item1,packed.Item2,false)); return;
            }
            ushort id = (ushort)Marshal.ReadInt16(e + 0x58); nint manager = Marshal.ReadIntPtr(e + 0x40);
            nint props = GetProperties(manager, id), material = Marshal.ReadIntPtr(e + 0x30);
            Fixture.Check(props + 8 == material, "Added material pointer equals manager full properties +8.");
            live[(manager,id)] = props; Adds++;
            Record("add", e, props);
        });
        confirm = (_, _) => { };
        remove = (_, e) => Safe(() => {
            ushort id = (ushort)Marshal.ReadInt16(e); if (id == ushort.MaxValue) return;
            live.Remove((Marshal.ReadIntPtr(e + 0x28), id)); Removes++;
        });
        process = (_, e) => Safe(() => {
            nint manager = Marshal.ReadIntPtr(e + 0x820), output = Marshal.ReadIntPtr(e + 0x18), end = Marshal.ReadIntPtr(output);
            for (nint p = output + 16; p < end; p += 48) {
                ushort id = (ushort)NativeImage.Int(p + 32);
                if (live.ContainsKey((manager,id))) Record("process", e, GetProperties(manager,id));
            }
        });
        nint vtable = image.Allocate(32); listener = image.Allocate(8); Marshal.WriteIntPtr(listener, vtable);
        var callbacks = new[] { add, confirm, remove, process };
        for (int i=0;i<4;i++) Marshal.WriteIntPtr(vtable+i*8, Marshal.GetFunctionPointerForDelegate(callbacks[i]));
        // Havok walks listeners backwards. Production at slot 1 executes first;
        // this independent reader at slot 0 sees the resulting actual memory.
        Fixture.Check(Marshal.ReadInt16(body.Address + 0x238) == 1, "Production listener attached first.");
        nint old = Marshal.ReadIntPtr(body.Address+0x230), list = image.Allocate(16);
        Marshal.WriteIntPtr(list, listener); Marshal.WriteIntPtr(list+8, Marshal.ReadIntPtr(old));
        Marshal.WriteIntPtr(body.Address+0x230,list); Marshal.WriteInt32(body.Address+0x238,unchecked((int)0x80020002));
    }
    void Safe(Action action) { try { action(); } catch(Exception ex) { failure ??= ex; } }
    void Record(string phase, nint e, nint props) {
        var value = Fixture.ReadPacked(props);
        nint collider = Marshal.ReadIntPtr(e); while (Marshal.ReadIntPtr(collider+0x18) != 0) collider=Marshal.ReadIntPtr(collider+0x18);
        nint owner = collider + unchecked((sbyte)Marshal.ReadByte(collider+0x20));
        Rows.Add(new(phase,value.Item1,value.Item2,owner==body.Address));
    }
    nint GetProperties(nint manager, ushort id) {
        nint table = Marshal.ReadIntPtr(manager);
        return Marshal.GetDelegateForFunctionPointer<GetProperty>(Marshal.ReadIntPtr(table+0x48))(manager,id);
    }
    internal unsafe void CheckControlEvents(NativeContacts contacts, NativeBody a, NativeBody b, (ushort,byte) expected) {
        nint production = (nint)typeof(NativeContacts).GetField("listener",BindingFlags.Instance|BindingFlags.NonPublic)!.GetValue(contacts)!;
        nint vt = Marshal.ReadIntPtr(production), e = image.Allocate(0x90), material = image.Allocate(0x20);
        int ContactCount() => JsonSerializer.SerializeToElement(contacts.Snapshot(a)).GetProperty("contacts").GetArrayLength();
        int initialCount = ContactCount();
        // TOI type0 uses the common material pointer but has no persistent id.
        // Original21D8F4 returns for type!=1. Guard the whole material block.
        byte[] sentinel = Enumerable.Range(0,32).Select(i=>(byte)(i+17)).ToArray(); Marshal.Copy(sentinel,0,material,32);
        Marshal.WriteIntPtr(e,a.Address+0x20); Marshal.WriteIntPtr(e+8,b.Address+0x20);
        Marshal.WriteIntPtr(e+0x30,material); Marshal.WriteInt32(e+0x10,0);
        ((delegate* unmanaged<nint,nint,void>)Marshal.ReadIntPtr(vt))(production,e);
        ((delegate* unmanaged<nint,nint,void>)Marshal.ReadIntPtr(vt+8))(production,e);
        byte[] after = new byte[32]; Marshal.Copy(material,after,0,32);
        Fixture.Check(after.SequenceEqual(sentinel), "TOI addition and confirmation leave base response untouched.");
        Fixture.Check(ContactCount() == initialCount, "TOI addition cannot create persistent identities.");
        // A rejected persistent addition has the common prefix but must stop
        // before its tail is consumed (the sentinel has no valid manager/id).
        Marshal.WriteInt32(e+0x10,1); Marshal.WriteInt32(e+0x3c,1);
        ((delegate* unmanaged<nint,nint,void>)Marshal.ReadIntPtr(vt))(production,e);
        contacts.ThrowIfFailed(); Marshal.Copy(material,after,0,32);
        Fixture.Check(after.SequenceEqual(sentinel) && ContactCount() == initialCount, "Rejected persistent addition is ignored.");
        Marshal.WriteInt16(e, -1); Marshal.WriteIntPtr(e+0x28,0);
        ((delegate* unmanaged<nint,nint,void>)Marshal.ReadIntPtr(vt+16))(production,e);
        contacts.ThrowIfFailed();
        Fixture.Check(initialCount == ContactCount(), "TOI removal cannot remove persistent records."); Controls += 4;

        // Explicit reversed callback events use a live native contact manager
        // and its real properties, with test-owned event storage. This isolates
        // callback direction, cached identity replacement and process rewriting
        // from whatever order the native broadphase happened to choose.
        Fixture.Check(live.Count > 0, "A native contact is available for callback controls.");
        var key = live.Keys.First(); nint props = GetProperties(key.Item1,key.Item2);
        nint managerTable = Marshal.ReadIntPtr(key.Item1);
        nint point = Marshal.GetDelegateForFunctionPointer<GetProperty>(Marshal.ReadIntPtr(managerTable+0x50))(key.Item1,key.Item2);
        nint removal = image.Allocate(0x40);
        Marshal.WriteInt16(removal,unchecked((short)key.Item2)); Marshal.WriteIntPtr(removal+0x28,key.Item1);
        ((delegate* unmanaged<nint,nint,void>)Marshal.ReadIntPtr(vt+16))(production,removal);
        contacts.ThrowIfFailed();
        int emptyCount = ContactCount();
        long previousIdentity = -1;
        foreach (bool reverse in new[] {false,true}) {
            nint ca=(reverse?b:a).Address+0x20, cb=(reverse?a:b).Address+0x20;
            Marshal.Copy(new byte[0x90],0,e,0x90);
            Marshal.WriteIntPtr(e,ca); Marshal.WriteIntPtr(e+8,cb); Marshal.WriteInt32(e+0x10,1);
            Marshal.WriteIntPtr(e+0x18,(reverse?b:a).Address); Marshal.WriteIntPtr(e+0x20,point);
            Marshal.WriteIntPtr(e+0x30,props+8); Marshal.WriteIntPtr(e+0x40,key.Item1); Marshal.WriteInt16(e+0x58,unchecked((short)key.Item2));
            Marshal.WriteInt16(props+0x10,19); Marshal.WriteByte(props+0x12,7);
            ((delegate* unmanaged<nint,nint,void>)Marshal.ReadIntPtr(vt))(production,e);
            contacts.ThrowIfFailed();
            Fixture.Check(Fixture.ReadPacked(props)==expected, "Explicit reversed added event writes real native properties.");
            var rows = JsonSerializer.SerializeToElement(contacts.Snapshot(a)).GetProperty("contacts");
            Fixture.Check(rows.GetArrayLength()==emptyCount+1,"Reused manager/id creates one persistent identity.");
            long identity = rows.EnumerateArray().First(r=>r.GetProperty("id").GetUInt16()==key.Item2).GetProperty("identity").GetInt64();
            Fixture.Check(identity>previousIdentity,"Recreated native id has a fresh lifetime identity."); previousIdentity=identity;
            nint processEvent=image.Allocate(0x830),output=image.Allocate(0x40);
            Marshal.WriteIntPtr(processEvent,ca); Marshal.WriteIntPtr(processEvent+8,cb); Marshal.WriteIntPtr(processEvent+0x10,(reverse?b:a).Address);
            Marshal.WriteIntPtr(processEvent+0x18,output); Marshal.WriteIntPtr(processEvent+0x820,key.Item1);
            Marshal.WriteIntPtr(output,output+0x40);
            byte[] pointBytes=new byte[32]; Marshal.Copy(point,pointBytes,0,32); Marshal.Copy(pointBytes,0,output+0x10,32);
            Marshal.WriteInt32(output+0x30,key.Item2);
            Marshal.WriteInt16(props+0x10,33); Marshal.WriteByte(props+0x12,9);
            Marshal.WriteIntPtr(processEvent+0x820,image.Allocate(8));
            ((delegate* unmanaged<nint,nint,void>)Marshal.ReadIntPtr(vt+24))(production,processEvent);
            contacts.ThrowIfFailed();
            Fixture.Check(Fixture.ReadPacked(props)==((ushort)33,(byte)9),"Same contact id under another manager cannot rewrite live properties.");
            Marshal.WriteIntPtr(processEvent+0x820,key.Item1); Marshal.WriteIntPtr(processEvent+8,ca);
            ((delegate* unmanaged<nint,nint,void>)Marshal.ReadIntPtr(vt+24))(production,processEvent);
            contacts.ThrowIfFailed();
            Fixture.Check(Fixture.ReadPacked(props)==((ushort)33,(byte)9),"Mismatched process owners cannot rewrite live properties.");
            Marshal.WriteIntPtr(processEvent+8,cb);
            ((delegate* unmanaged<nint,nint,void>)Marshal.ReadIntPtr(vt+24))(production,processEvent);
            contacts.ThrowIfFailed();
            Fixture.Check(Fixture.ReadPacked(props)==expected,"Persistent process restores changed real solver properties.");
            ((delegate* unmanaged<nint,nint,void>)Marshal.ReadIntPtr(vt+16))(production,removal);
            contacts.ThrowIfFailed();
            Fixture.Check(ContactCount()==emptyCount,"Explicit removal retires callback identity."); Controls += 5;
        }
    }
    internal void ThrowIfFailed() { if(failure!=null) throw new InvalidOperationException("Independent contact observer failed.",failure); }
    internal void KeepAlive() { GC.KeepAlive(add); GC.KeepAlive(confirm); GC.KeepAlive(remove); GC.KeepAlive(process); }
    internal sealed record Row(string Phase, ushort Friction, byte Restitution, bool BodyIsA);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate void Callback(nint self,nint ev);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate nint GetProperty(nint manager,ushort id);
}
