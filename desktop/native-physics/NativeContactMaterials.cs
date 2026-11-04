using System.Runtime.InteropServices;
using System.Text.Json;

// The game selects coefficients from the touched leaf, then combines both
// leaves in 21DC68. Keep source-backed PHMO metadata beside our bare hkpShapes:
// their serialized userdata is not a proven runtime header marker. Environment
// leaves are built by the game and can use its own 1F9D10 selector unchanged.
internal sealed class NativeContactMaterials
{
    readonly Dictionary<nint, NativeContactMaterial> authored = new();
    readonly SelectMaterial select;
    readonly SquareRoot sqrt;

    internal NativeContactMaterials(NativeImage image)
    {
        select = image.Function<SelectMaterial>(0x1f9d10);
        sqrt = image.Function<SquareRoot>(0x6f5612);
    }

    internal void RegisterAuthored(nint shape, JsonElement source)
    {
        var value = new NativeContactMaterial(
            source.GetProperty("RuntimeMaterialType").GetInt16(),
            source.GetProperty("Friction").GetSingle(),
            source.GetProperty("Restitution").GetSingle(), 0, "authored-phmo-leaf");
        Validate(value);
        if (authored.TryGetValue(shape, out var previous) && previous != value)
            throw new InvalidDataException("Native PHMO leaf material identity changed.");
        authored[shape] = value;
    }

    internal NativeContactResponse Resolve(nint collidableA, nint collidableB)
    {
        if (collidableA == 0 || collidableB == 0)
            throw new InvalidDataException("Native material resolution requires both contact collidables.");
        var a = ResolveLeaf(Marshal.ReadIntPtr(collidableA));
        var b = ResolveLeaf(Marshal.ReadIntPtr(collidableB));
        // 21DD2F..21DD57 calls the installed sqrtf after each float multiply.
        float friction = sqrt(a.Friction * b.Friction);
        float restitution = sqrt(a.Restitution * b.Restitution);
        if (!float.IsFinite(friction) || !float.IsFinite(restitution))
            throw new InvalidDataException("Nonfinite native combined contact material.");
        return new(a, b, friction, restitution);
    }

    internal NativeContactMaterial ResolveLeaf(nint shape)
    {
        if (shape == 0) throw new InvalidDataException("Native contact has no leaf shape.");
        int type = NativeImage.Int(shape + 0x18);
        // Same single transformed-primitive unwrap as 1F9D10. Create registers
        // the actual child, so the wrapper cannot silently use another material.
        if (type is 0x0c or 0x0d)
        {
            shape = Marshal.ReadIntPtr(shape + 0x30);
            if (shape == 0) throw new InvalidDataException("Native transformed leaf has no child.");
            type = NativeImage.Int(shape + 0x18);
        }
        if (type == 0x1e)
        {
            // Null point and key NONE skip only the later effect/material-ID
            // query at 1F9DC4. The response coefficients already come from the
            // actual environment leaf through 21BD74 -> 14B274. No fake game
            // component/object/TLS state is supplied to the selector.
            select(shape, 0, 0, -1, out float friction, out float restitution, out short material);
            var value = new NativeContactMaterial(material, friction, restitution,
                Marshal.ReadByte(shape + 0x32), "native-environment-leaf");
            Validate(value);
            return value;
        }
        if (authored.TryGetValue(shape, out var source)) return source;
        throw new InvalidDataException($"No source material is registered for native leaf type {type}.");
    }

    static void Validate(NativeContactMaterial material)
    {
        if (!float.IsFinite(material.Friction) || material.Friction < 0
            || !float.IsFinite(material.Restitution) || material.Restitution < 0)
            throw new InvalidDataException("Invalid source contact material coefficients.");
    }

    [UnmanagedFunctionPointer(CallingConvention.Winapi)]
    delegate void SelectMaterial(nint shape, nint body, nint point, int key,
        out float friction, out float restitution, out short material);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)]
    delegate float SquareRoot(float value);
}

internal sealed record NativeContactMaterial(short MaterialIndex, float Friction,
    float Restitution, byte SurfaceFlags, string Source);

internal sealed record NativeContactResponse(NativeContactMaterial A,
    NativeContactMaterial B, float CombinedFriction, float CombinedRestitution)
{
    public bool Slip => ((A.SurfaceFlags | B.SurfaceFlags) & 0x40) != 0;
    // 15E2B1 applies slip after combination. Object/PHMO leaves carry no BSP flags.
    public float Friction => Slip ? 0 : CombinedFriction;
    public float Restitution => CombinedRestitution;
}
