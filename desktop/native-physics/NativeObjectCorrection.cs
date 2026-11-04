using System.Runtime.InteropServices;
using System.Text.Json;

// Replicated object-state correction of a ragdoll assembly, applied at queue
// time (before the dead motor and the world step). Traced in
// docs/death-airborne-handoff-trace-2026-10-23.md ("Replicated correction
// inputs" and "Hard state corrections move the simulated bodies"). Retail RVAs:
//   film object-state application 55B38 -> selector 57A24 -> dispatcher 57EA0
//   mode 1/2 -> hard setter 58890 -> pose 340F38 (-> 145160 -> 1643FC) and
//   velocity 3411A4 (-> 14522C).
// The selector is ported branch for branch; inputs the caller cannot prove are
// refused instead of defaulted. Matrix arithmetic and body transforms use the
// engine's own routines on Halo real_matrix4x3 values (scale, forward, left,
// up, position = 13 floats).
internal sealed class NativeObjectCorrection
{
    readonly NativeImage image;
    readonly nint tlsArray, current, inverse, delta, requested, body, output, rootDefault;
    readonly nint setMatrix;
    const int EngineSlot = 63;
    internal const string Capability = "h3-object-update-57a24-v2";
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate nint Read();
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate void ReadBody(nint component, int index, nint matrix);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate void Unary(nint input, nint output);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate void Binary(nint a, nint b, nint output);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate void Normalize(nint basis);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate void SetBody(nint component, int index, nint matrix);

    internal NativeObjectCorrection(NativeImage image)
    {
        this.image = image;
        current = image.Allocate(0x40); inverse = image.Allocate(0x40); delta = image.Allocate(0x40); requested = image.Allocate(0x40);
        body = image.Allocate(0x40); output = image.Allocate(0x40); rootDefault = image.Allocate(0x40);
        // 15F638 takes the havok lock 1459B0, which counts at thread game state
        // +0x478. Host a zeroed game state in a spare TLS slot for that call only,
        // exactly as NativeGroundProbe does for its own hosted routines.
        nint state = image.Allocate(0x1000);
        tlsArray = image.Allocate(0x200);
        nint hostArray = Marshal.GetDelegateForFunctionPointer<Read>(image.AllocateCode([0x65,0x48,0x8b,0x04,0x25,0x58,0,0,0,0xc3]))();
        for (int i = 0; i < EngineSlot; i++) Marshal.WriteIntPtr(tlsArray + i * 8, Marshal.ReadIntPtr(hostArray + i * 8));
        Marshal.WriteIntPtr(tlsArray + EngineSlot * 8, state);
        setMatrix = Thunk(0x15f638);
    }

    nint Thunk(int rva)
    {
        var code = new List<byte>();
        code.AddRange([0x65, 0x48, 0x8b, 0x04, 0x25, 0x58, 0, 0, 0]); code.Add(0x50);
        code.AddRange([0x48, 0xb8]); code.AddRange(BitConverter.GetBytes((long)tlsArray));
        code.AddRange([0x65, 0x48, 0x89, 0x04, 0x25, 0x58, 0, 0, 0]);
        code.AddRange([0x48, 0xb8]); code.AddRange(BitConverter.GetBytes((long)(image.Base + 0xa39f9c)));
        code.AddRange([0xc7, 0x00]); code.AddRange(BitConverter.GetBytes(EngineSlot));
        code.AddRange([0x48, 0x83, 0xec, 0x20]);
        code.AddRange([0x48, 0xb8]); code.AddRange(BitConverter.GetBytes((long)(image.Base + rva)));
        code.AddRange([0xff, 0xd0]);
        code.AddRange([0x48, 0x83, 0xc4, 0x20]);
        code.Add(0x59);
        code.AddRange([0x65, 0x48, 0x89, 0x0c, 0x25, 0x58, 0, 0, 0]);
        code.AddRange([0x48, 0xb9]); code.AddRange(BitConverter.GetBytes((long)(image.Base + 0xa39f9c)));
        code.AddRange([0xc7, 0x01, 0, 0, 0, 0]);
        code.Add(0xc3);
        return image.AllocateCode(code.ToArray());
    }

    static float[] Read13(nint m) => Enumerable.Range(0, 13).Select(i => NativeImage.Float(m + i * 4)).ToArray();
    static void Write13(nint m, float[] v) { for (int i = 0; i < 13; i++) NativeImage.Float(m + i * 4, v[i]); }
    // 15F300: hkRigidBody transform (+0x110) -> Halo matrix through 1F8224.
    void BodyMatrix(NativeBody b, nint m) => image.Function<ReadBody>(0x15f300)(b.Component, 0, m);
    void Multiply(nint a, nint b, nint o) => image.Function<Binary>(0x120df8)(a, b, o);

    // Retail 57A24, ported branch for branch (float32 arithmetic, strict
    // greater-than on squared errors). Constants: 846C94 0.4, 846BC8 0.2,
    // 846FA8 1.5, 846E00 0.8, 846EC0 1.0, 846D00 0.5, 847498 1000, 847134 2.5;
    // mutable thresholds A45C9C 3.0, A45CA0 2.5, A45CA4 9.0, A45CA8 7.5 are
    // written once by initializer 23ED8 (1801241EC..1801241F4) and nowhere else.
    internal sealed record Selector(int SimulationType, int Authority, bool Parented, int ObjectType, bool Predicate, bool ReasonNonzero,
        bool SpecialPlayer, bool SpecialPlayerLocal, bool MultiplayerFlag11, float? TimestampElapsedSeconds, bool? CapsuleOverlap,
        bool TimestampKnown = true, Teleporter[]? Teleporters = null);
    // Game-engine object list entry (TLS +0x20 game engine +0x13EA4, stride 0x70, count +0xE00):
    // position entry+0x40, object multiplayer properties type (+2) and channel (+5).
    internal sealed record Teleporter(float[] Position, int Type, int Channel);
    // Retail 13FBB4: some entry A of type 9/10 lies within 1.0 WU (squared, strict 846EC0 > d^2) of
    // the current position, and another entry B (B != A) of type 9/11 with the same channel lies
    // within 1.0 WU of the target.
    internal static bool TeleportPair(Teleporter[] list, float[] current, float[] target)
    {
        static bool Near(float[] a, float[] b) { float dy = a[1] - b[1], dx = a[0] - b[0], dz = a[2] - b[2]; float d = dy * dy + dx * dx; d += dz * dz; return 1f > d; }
        for (int a = 0; a < list.Length; a++) {
            if (list[a].Type != 9 && list[a].Type != 10 || !Near(current, list[a].Position)) continue;
            for (int b = 0; b < list.Length; b++)
                if (b != a && (list[b].Type == 9 || list[b].Type == 11) && list[b].Channel == list[a].Channel && Near(target, list[b].Position)) return true;
        }
        return false;
    }
    internal static (int Mode, float ErrorSquared, float Hard, float Soft) Select(Selector s, float[]? target, float[] position)
    {
        bool vehicle = s.ObjectType == 1;                                   // object +0x96 == 1 (57A8F..57AA3)
        bool hard = false, soft = false; float errorSquared = float.NaN, xmm3 = float.NaN, xmm6 = float.NaN;
        if (target != null) {
            xmm6 = vehicle ? 0.4f : 0.2f;
            if (s.Predicate) xmm6 = s.ReasonNonzero ? 1.5f : 0.8f;              // 58804, +20E (57B15..57B28)
            xmm3 = s.Authority == 1 ? (vehicle ? 9f : 3f) : (vehicle ? 7.5f : 2.5f);
            bool timestamp = true;
            if (s.SimulationType == 4) {
                if (s.SpecialPlayer || s.MultiplayerFlag11) { xmm3 = 1f; xmm6 = 0.5f; }   // 57B89..57BB8
            } else if (s.Authority == 2 && s.SpecialPlayer) { xmm3 = 1000f; xmm6 = 0.5f; timestamp = false; }
            float unscaled = xmm3;
            if (timestamp && (s.ObjectType == 0 || s.ObjectType == 1 || s.ObjectType == 12) && s.TimestampElapsedSeconds is float elapsed && 1f > elapsed)
                xmm3 *= 2.5f;                                                   // 57BE7..57C35, object +408
            float dx = target[0] - position[0], dy = target[1] - position[1], dz = target[2] - position[2];
            errorSquared = dx * dx + dy * dy; errorSquared += dz * dz;
            hard = errorSquared > xmm3 * xmm3; soft = errorSquared > xmm6 * xmm6;  // 57C79 / 57C84
            // +408 lifecycle is untraced: the hard threshold may be scaled by 2.5 only when the
            // writer is known; refuse when that choice changes the authority 1/2 outcome.
            if (!s.TimestampKnown && s.Authority != 0 && timestamp && (s.ObjectType == 0 || s.ObjectType == 1 || s.ObjectType == 12)) {
                float scaled = unscaled * 2.5f;
                if ((errorSquared > unscaled * unscaled) != (errorSquared > scaled * scaled))
                    throw new SelectorRefusal("Hard threshold depends on the untraced object +408 timestamp.");
            }
        }
        int mode;
        if (s.Parented) mode = 0;
        else switch (s.Authority) {
            case 0: mode = soft ? 1 : 3; break;
            case 1:
                // 57D31..57D5B: above the hard threshold, or a teleport pair
                // (13FBB4), keeps the update (vehicle 1, otherwise 2); else 0.
                if (!hard && target != null) {
                    if (s.Teleporters is not { } list)
                        throw new SelectorRefusal("Authority 1 below the hard threshold needs the game-engine teleporter list (13FBB4).");
                    hard = TeleportPair(list, position, target);
                }
                mode = hard ? (vehicle ? 1 : 2) : 0; break;
            default: mode = hard ? 0 : soft ? 1 : 3; break;
        }
        if (mode == 3 && !s.Parented) {                                     // 57D88..57DB5
            int bit = 1 << s.ObjectType;
            if ((bit & 0x1003) == 0 && (bit & 0x400) == 0 && (bit & 0xC) == 0) mode = 1;
        }
        if (s.SimulationType != 4 && target != null && s.ObjectType == 0 && (mode == 1 || mode == 2)) {
            // 57CC2..57E58: character capsule overlap at the target (layer 11).
            if (s.CapsuleOverlap is not bool overlap)
                throw new SelectorRefusal("Simulation type other than 4 requires the native capsule overlap test 1457B8.");
            if (overlap) mode = 3;
        }
        if (s.SpecialPlayer && s.SpecialPlayerLocal) mode = 0;              // 57E5D..57E77
        return (mode, errorSquared, xmm3, xmm6);
    }

    internal object Apply(JsonElement e, Func<string, NativeBody> lookup)
    {
        static float[]? Optional(JsonElement owner, string name)
        {
            if (!owner.TryGetProperty(name, out var v) || v.ValueKind == JsonValueKind.Null) return null;
            var a = v.EnumerateArray().Select(x => x.GetSingle()).ToArray();
            if (a.Length != 3 || a.Any(x => !float.IsFinite(x))) throw new InvalidDataException("Finite replicated vector required: " + name);
            return a;
        }
        var ids = e.GetProperty("lifetimes").EnumerateArray().Select(x => x.GetString()!).ToArray();
        if (ids.Length == 0 || ids.Distinct().Count() != ids.Length) throw new InvalidDataException("Unique assembly lifetimes required.");
        var bodies = ids.Select(lookup).ToArray();
        var root = lookup(e.GetProperty("rootLifetime").GetString()!);
        if (!bodies.Contains(root)) throw new InvalidDataException("Root body must belong to the assembly.");
        var defaults = e.GetProperty("rootDefault").EnumerateArray().Select(x => x.GetSingle()).ToArray();
        if (defaults.Length != 13 || defaults.Any(x => !float.IsFinite(x))) throw new InvalidDataException("Halo matrix4x3 root default required.");
        var sel = e.GetProperty("selector");
        float? elapsed = sel.TryGetProperty("timestampElapsedSeconds", out var t) && t.ValueKind == JsonValueKind.Number ? t.GetSingle() : null;
        bool? overlap = sel.TryGetProperty("capsuleOverlap", out var o) && o.ValueKind is JsonValueKind.True or JsonValueKind.False ? o.GetBoolean() : null;
        bool timestampKnown = !(sel.TryGetProperty("timestampKnown", out var tk) && tk.ValueKind == JsonValueKind.False);
        Teleporter[]? teleporters = sel.TryGetProperty("teleporters", out var tp) && tp.ValueKind == JsonValueKind.Array
            ? tp.EnumerateArray().Select(r => new Teleporter(r.GetProperty("position").EnumerateArray().Select(x => x.GetSingle()).ToArray(), r.GetProperty("type").GetInt32(), r.GetProperty("channel").GetInt32())).ToArray() : null;
        var selector = new Selector(sel.GetProperty("simulationType").GetInt32(), sel.GetProperty("authority").GetInt32(), sel.GetProperty("parented").GetBoolean(),
            sel.GetProperty("objectType").GetInt32(), sel.GetProperty("predicate").GetBoolean(), sel.GetProperty("reasonNonzero").GetBoolean(),
            sel.GetProperty("specialPlayer").GetBoolean(), sel.GetProperty("specialPlayerLocal").GetBoolean(), sel.GetProperty("multiplayerFlag11").GetBoolean(), elapsed, overlap, timestampKnown, teleporters);
        var update = e.GetProperty("update");
        float[]? position = Optional(update, "position"), forward = Optional(update, "forward"), up = Optional(update, "up"),
            velocity = Optional(update, "velocity"), spin = Optional(update, "angularVelocity");
        if ((forward == null) != (up == null)) throw new InvalidDataException("Replicated orientation needs both forward and up.");

        // Current object transform: 1645C0 -> 15F300(root) then 164634 ->
        // 120DF8(body, root node default inverse) (1647C0).
        Write13(rootDefault, defaults);
        image.Function<Unary>(0x11f6bc)(rootDefault, inverse);
        BodyMatrix(root, body);
        Multiply(body, inverse, current);
        var currentMatrix = Read13(current);
        float[] currentPosition = currentMatrix[10..13];
        static float? Finite(float v) => float.IsFinite(v) ? v : null;
        int mode; float errorSquared, hard, softThreshold;
        // An untraced selector input refuses this update without touching the
        // bodies; the caller decides how to continue (the bake stops correcting).
        try { (mode, errorSquared, hard, softThreshold) = Select(selector, position, currentPosition); }
        catch (SelectorRefusal refusal) { return new { mode = (int?)null, applied = false, refused = refusal.Message, currentPosition }; }
        bool applied = false;
        if (mode == 1 || mode == 2) {
            // Mode 2 passes null forward/up (58276); a null field keeps the object's
            // current basis (340F38 -> object setter).
            float[] f = mode == 1 && forward != null ? forward : currentMatrix[1..4], u = mode == 1 && up != null ? up : currentMatrix[7..10];
            float[] l = [u[1]*f[2]-u[2]*f[1], u[2]*f[0]-u[0]*f[2], u[0]*f[1]-u[1]*f[0]];
            // Object scale is retained by the setter (3453DC rebuilds scale/basis/position).
            float[] target = [currentMatrix[0], ..f, ..l, ..u, ..(position ?? currentPosition)];
            Write13(requested, target);
            // 164526..1645A0: delta = requested * inverse(current); every body
            // becomes normalize(delta * body) through 15F638.
            image.Function<Unary>(0x11f6bc)(current, inverse);
            Multiply(requested, inverse, delta);
            foreach (var b in bodies) {
                BodyMatrix(b, body);
                Multiply(delta, body, output);
                image.Function<Normalize>(0x1202bc)(output + 4);
                Marshal.GetDelegateForFunctionPointer<SetBody>(setMatrix)(b.Component, 0, output);
            }
            // 3411A4 -> 14522C (forced): supplied channels only, motion types 6/7 skipped.
            foreach (var b in bodies) {
                if (b.MotionType == 6 || b.MotionType == 7) continue;
                if (velocity != null) b.SetVelocity(velocity);
                if (spin != null) b.SetAngularVelocity(spin);
            }
            applied = true;
        } else if (mode == 3 && !selector.Predicate) {
            return new { mode = (int?)null, applied = false, refused = "Mode 3 with a false exclusion predicate requires soft correction 58B50 and dead-motor history; not hosted.", currentPosition };
        }
        return new { mode = (int?)mode, applied, refused = (string?)null, errorSquared = Finite(errorSquared), hardThreshold = Finite(hard), softThreshold = Finite(softThreshold), currentPosition, currentForward = currentMatrix[1..4], currentUp = currentMatrix[7..10] };
    }
}
// A selector branch whose input is not traced or not hosted; never a guess.
internal sealed class SelectorRefusal(string message) : NotSupportedException(message);
