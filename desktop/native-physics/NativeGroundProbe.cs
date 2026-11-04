using System.Runtime.InteropServices;
using System.Text.Json;

// Hosts the shipped living ground-support routine (218FFC = H3EK 663310, with
// its fallback 2199C4 = 662190) on a helper body. The engine tables it reads
// are laid out as traced in docs/halo3-death-ragdoll-engine-trace-2026-10-22.md
// ("Hosting the shipped ground support"): the havok-component array (rva
// 46B7710), the thread game state behind gs:[58h] (objects +0x38, game globals
// +0x48, g_physics_constants +0x130) and the 0x44-byte character contact list.
// Only environment contacts are hosted.
internal sealed class NativeGroundProbe
{
    readonly NativeImage image;
    readonly NativeCollisionAssets assets;
    readonly nint tlsArray, components, objectData, definition, input, output, contactArray, groundCall, placeCall;
    readonly Dictionary<string,nint> groundStates = new();
    const int MaximumContacts = 60, EngineSlot = 63;
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate nint Read();

    internal NativeGroundProbe(NativeImage image, NativeCollisionAssets assets)
    {
        this.image = image; this.assets = assets;
        nint state = image.Allocate(0x1000), objects = image.Allocate(0x60), elements = image.Allocate(0x18),
            globals = image.Allocate(0x100), constants = image.Allocate(0x40);
        // The hosted array keeps every host TLS slot (the runtime's own included,
        // so managed allocator callbacks keep working inside the call) and adds
        // the engine's game state in a spare slot that _tls_index points at.
        tlsArray = image.Allocate(0x200);
        nint hostArray = Marshal.GetDelegateForFunctionPointer<Read>(image.AllocateCode([0x65,0x48,0x8b,0x04,0x25,0x58,0,0,0,0xc3]))();
        for (int i = 0; i < EngineSlot; i++) Marshal.WriteIntPtr(tlsArray + i * 8, Marshal.ReadIntPtr(hostArray + i * 8));
        objectData = image.Allocate(0x600);
        // _tls_index is set to EngineSlot only inside a hosted call (see Thunk).
        Marshal.WriteIntPtr(tlsArray + EngineSlot * 8, state);
        Marshal.WriteIntPtr(state + 0x38, objects);
        Marshal.WriteIntPtr(objects + 0x48, elements);
        Marshal.WriteIntPtr(elements + 0x10, objectData);
        Marshal.WriteInt32(objectData + 0x9c, 0);                 // havok component 0
        Marshal.WriteIntPtr(state + 0x48, globals);
        Marshal.WriteByte(globals + 1, 1);                        // map active
        Marshal.WriteByte(globals + 0x10, 2);                     // multiplayer (36A7B0)
        Marshal.WriteIntPtr(state + 0x130, constants);
        components = image.Allocate(0x60);
        Marshal.WriteIntPtr(image.Base + 0x46b7710, components);
        definition = image.Allocate(0x100); input = image.Allocate(0x80); output = image.Allocate(0x10);
        contactArray = image.Allocate(MaximumContacts * 0x44);
        groundCall = Thunk(0x218ffc);
        placeCall = Thunk(0x15f638);
        // Engine reset of g_physics_constants (gravity, cos 35 deg, ...).
        Marshal.GetDelegateForFunctionPointer<Call0>(Thunk(0x1b8b70))();
    }

    // Saves gs:[58h], installs the hosted TLS array, calls the target with the
    // caller's rcx/rdx/r8/r9, and restores the thread's own array.
    nint Thunk(int rva)
    {
        var code = new List<byte>();
        code.AddRange([0x65, 0x48, 0x8b, 0x04, 0x25, 0x58, 0, 0, 0]);   // mov rax,gs:[58h]
        code.Add(0x50);                                               // push rax
        code.AddRange([0x48, 0xb8]); code.AddRange(BitConverter.GetBytes((long)tlsArray));
        code.AddRange([0x65, 0x48, 0x89, 0x04, 0x25, 0x58, 0, 0, 0]);   // mov gs:[58h],rax
        code.AddRange([0x48, 0xb8]); code.AddRange(BitConverter.GetBytes((long)(image.Base + 0xa39f9c)));
        code.AddRange([0xc7, 0x00]); code.AddRange(BitConverter.GetBytes(EngineSlot)); // mov dword [rax],EngineSlot (_tls_index)
        code.AddRange([0x48, 0x83, 0xec, 0x20]);                       // sub rsp,20h
        code.AddRange([0x48, 0xb8]); code.AddRange(BitConverter.GetBytes((long)(image.Base + rva)));
        code.AddRange([0xff, 0xd0]);                                   // call rax
        code.AddRange([0x48, 0x83, 0xc4, 0x20]);                       // add rsp,20h
        code.Add(0x59);                                               // pop rcx
        code.AddRange([0x65, 0x48, 0x89, 0x0c, 0x25, 0x58, 0, 0, 0]);   // mov gs:[58h],rcx
        code.AddRange([0x48, 0xb9]); code.AddRange(BitConverter.GetBytes((long)(image.Base + 0xa39f9c)));
        code.AddRange([0xc7, 0x01, 0, 0, 0, 0]);                       // mov dword [rcx],0
        code.Add(0xc3);
        return image.AllocateCode(code.ToArray());
    }

    // Character-physics definition (biped tag +0x33C) from the manifest biped:
    // flags, heights, radius, mass, then the ground struct from +0x44 in tag
    // order, so RuntimeMinimumNormalK lands at +0x60 as 218FFC reads it.
    void WriteDefinition(JsonElement biped)
    {
        static float Number(JsonElement v) => v.ValueKind == JsonValueKind.Object ? v.GetProperty("radians").GetSingle() : v.GetSingle();
        Marshal.Copy(new byte[0x100], 0, definition, 0x100);
        Marshal.WriteInt32(definition, biped.GetProperty("flags").GetProperty("Halo3Retail").GetProperty("value").GetInt32());
        NativeImage.Float(definition + 4, biped.GetProperty("heightStanding").GetSingle());
        NativeImage.Float(definition + 8, biped.GetProperty("heightCrouching").GetSingle());
        NativeImage.Float(definition + 0xc, biped.GetProperty("radius").GetSingle());
        NativeImage.Float(definition + 0x10, biped.GetProperty("mass").GetSingle());
        string[] ground = ["MaximumSlopeAngle","DownhillFalloffAngle","DownhillCutoffAngle","UphillFalloffAngle","UphillCutoffAngle",
            "DownhillVelocityScale","UphillVelocityScale","RuntimeMinimumNormalK","RuntimeDownhillK0","RuntimeDownhillK1",
            "RuntimeUphillK0","RuntimeUphillK1","ClimbInflectionAngle","ScaleAirborneReactionTime","ScaleGroundAdhesionVelocity",
            "GravityScale","AirborneAccelerationScale"];
        var g = biped.GetProperty("ground");
        for (int i = 0; i < ground.Length; i++) NativeImage.Float(definition + 0x44 + i * 4, Number(g.GetProperty(ground[i])));
    }

    // One engine ground-support evaluation for `body` after a world step.
    // airborneProgram -> input bit 1 (af9fb0 passes dl=1); recentGroundJump ->
    // bit 3 (afe130: ground state +0x1E younger than 0.16 s), which skips the
    // contact scan and reports airborne.
    internal object Evaluate(string lifetime, NativeBody body, NativeContacts contacts, JsonElement biped,
        float[] position, float[] up, bool airborneProgram, bool recentGroundJump)
    {
        var rows = contacts.Live(body).ToArray();
        var refused = new List<string>();
        if (rows.Length > MaximumContacts) refused.Add("contact-count");
        var flags = rows.Select(r => r.OtherKeys.Length == 0 ? (int?)null : assets.SurfaceFlags(r.OtherKeys[^1])).ToArray();
        if (rows.Any(r => r.OtherKeys.Length == 0)) refused.Add("non-environment-contact");
        else if (flags.Any(f => f == null)) refused.Add("unresolved-surface-key");
        // Climbable contacts read unit +0x1AC and biped +0x1F4 (-0.001 test).
        if (flags.Any(f => f is int v && (v & 4) != 0)) refused.Add("climbable-contact");
        if (refused.Count > 0) return new { lifetime, evaluated = false, refused, contactCount = rows.Length };

        WriteDefinition(biped);
        body.CacheMotion();
        Marshal.Copy(new byte[MaximumContacts * 0x44], 0, contactArray, MaximumContacts * 0x44);
        for (int i = 0; i < rows.Length; i++) {
            nint c = contactArray + i * 0x44; var r = rows[i];
            float sign = r.BodyIsA ? 1 : -1;  // 482420 negates when the character is body B
            Marshal.WriteInt32(c, unchecked((int)r.OtherKeys[^1]));
            Marshal.WriteInt32(c + 4, -1); Marshal.WriteInt32(c + 8, -1);
            Marshal.WriteInt32(c + 0x10, -1); Marshal.WriteInt32(c + 0x14, -1);
            for (int a = 0; a < 3; a++) { NativeImage.Float(c + 0x18 + a * 4, r.Point[a]); NativeImage.Float(c + 0x24 + a * 4, sign * r.Normal[a]); }
            NativeImage.Float(c + 0x30, r.Distance);
            Marshal.WriteInt16(c + 0x3c, (short)r.Id); Marshal.WriteInt16(c + 0x3e, 1);
            Marshal.WriteByte(c + 0x40, (byte)flags[i]!.Value);
            Marshal.WriteByte(c + 0x41, 0); Marshal.WriteByte(c + 0x42, 0xff); Marshal.WriteByte(c + 0x43, 0);
        }
        nint component = body.Component, record = body.Record;
        Marshal.WriteIntPtr(components + 0x48, component);
        Marshal.WriteInt32(component + 8, 0);
        Marshal.WriteIntPtr(record, contactArray); Marshal.WriteInt32(record + 8, rows.Length);

        Marshal.Copy(new byte[0x80], 0, input, 0x80);
        Marshal.WriteIntPtr(input, definition);
        Marshal.WriteInt32(input + 8, -1); Marshal.WriteInt32(input + 0xc, -1);
        Marshal.WriteInt32(input + 0x10, 1); Marshal.WriteByte(input + 0x14, 1);
        Marshal.WriteInt32(input + 0x18, (airborneProgram ? 2 : 0) | (recentGroundJump ? 8 : 0));
        for (int a = 0; a < 3; a++) { NativeImage.Float(input + 0x1c + a * 4, position[a]); NativeImage.Float(input + 0x28 + a * 4, up[a]); }
        Marshal.WriteInt32(input + 0x58, 0); Marshal.WriteInt32(input + 0x5c, 0);
        // 5BBA40 output initialisation.
        Marshal.WriteInt32(output, -1); Marshal.WriteInt32(output + 4, 1); Marshal.WriteInt32(output + 8, -1); Marshal.WriteInt32(output + 0xc, -1);
        if (!groundStates.TryGetValue(lifetime, out nint ground)) {
            ground = image.Allocate(0x80); groundStates[lifetime] = ground;
            Marshal.WriteInt32(ground + 0x58, -1); Marshal.WriteInt16(ground + 0x60, -1);
        }
        Marshal.GetDelegateForFunctionPointer<Call3>(groundCall)(ground, output, input);
        int result = NativeImage.Int(output + 4);
        Marshal.WriteIntPtr(record, 0); Marshal.WriteInt32(record + 8, 0);
        return new {
            lifetime, evaluated = true, airborne = (result & 1) != 0, supported = (result & 2) != 0, outputFlags = result,
            groundPlane = Enumerable.Range(0, 3).Select(i => NativeImage.Float(ground + 0x64 + i * 4)).ToArray(),
            contactCount = rows.Length, surfaceFlags = flags
        };
    }
    internal void Forget(string lifetime) => groundStates.Remove(lifetime);
    // 15F638 takes the havok lock (1459B0), which counts through the thread game
    // state, so placement runs under the hosted thread state too.
    // The object origin is the pill body's own translation: 1645C0 -> 15F300
    // (hkpRigidBody +0x110..+0x140) -> 164634 copies it verbatim for a single
    // node-less body, and ground/airborne/dead programs have no +0x58 hook (815730).
    // So the recorded origin is placed as the body position with no offset.
    internal void Place(NativeBody body, float[] position, float[] forward, float[] up)
        => Marshal.GetDelegateForFunctionPointer<Call3>(placeCall)(body.Component, 0, body.TransformMatrix(position, forward, up));    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate void Call0();
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate void Call3(nint ground, nint output, nint input);
}
