using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text.Json;

// Read-only invocation of the shipped creation-placement segment query. No
// body displacement, solver coefficients or game files are modified.
internal static class Program
{
    [UnmanagedFunctionPointer(CallingConvention.Winapi)]
    delegate byte Query(nint segment, int layer, int excludeA, int excludeB);

    static int Main(string[] args)
    {
        if (args.Length != 3) throw new ArgumentException("Usage: NativePlacementQuery.Test <halo3.dll> <NativeWorldAssets/map-hash> <segments.json>");
        using var input = JsonDocument.Parse(File.ReadAllText(args[2]));
        using var image = new NativeImage(args[0]);
        var assets = new NativeCollisionAssets(image, args[1]);
        if (assets.MapSha256 != input.RootElement.GetProperty("mapSha256").GetString()) throw new InvalidDataException("Segment/map identity mismatch.");
        var world = new NativeWorld(image, 60, true);
        var map = new NativeBody(image, [[0,0,0],[0,0,0]], 1, [0,0,0], [0,0,0], 7, 1, 1, .5f, 0, assets.CreateMopp());
        world.AddBody(map.Address);
        Marshal.WriteIntPtr(image.Base + 0x46b7688, world.Address);
        // Reuse the production hosted lock/TLS layout, but keep this diagnostic
        // target private to the fixture. The query has four register arguments.
        var probe = new NativeGroundProbe(image, assets);
        nint thunk = (nint)typeof(NativeGroundProbe).GetMethod("Thunk", BindingFlags.Instance | BindingFlags.NonPublic)!.Invoke(probe, [0x1f9768])!;
        var query = Marshal.GetDelegateForFunctionPointer<Query>(thunk);
        var rows = new List<object>();
        bool passed = true;
        foreach (var source in input.RootElement.GetProperty("segments").EnumerateArray()) foreach (int layer in new[] { 13, 14 }) {
            nint segment = image.Allocate(0x40);
            float[] from = source.GetProperty("from").EnumerateArray().Select(x => x.GetSingle()).ToArray();
            float[] to = source.GetProperty("to").EnumerateArray().Select(x => x.GetSingle()).ToArray();
            if (from.Length != 3 || to.Length != 3 || from.Concat(to).Any(x => !float.IsFinite(x))) throw new InvalidDataException("Finite segment endpoints required.");
            for (int i = 0; i < 3; i++) {
                NativeImage.Float(segment + i * 4, from[i]);
                NativeImage.Float(segment + 12 + i * 4, to[i] - from[i]);
            }
            // Only the map is present, so there is no own-component/body to
            // exclude. Native collector 1F9560 still applies its normal test.
            bool hit = query(segment, layer, -1, -1) != 0;
            bool? expected = source.TryGetProperty("expectedHit", out var expectation) ? expectation.GetBoolean() : null;
            passed &= expected == null || hit == expected;
            rows.Add(new {
                name = source.GetProperty("name").GetString(), layer, from, to, hit, expectedHit = expected,
                fraction = NativeImage.Float(segment + 0x18),
                normal = Enumerable.Range(0,3).Select(i => NativeImage.Float(segment + 0x1c + i * 4)).ToArray(),
                flags = NativeImage.Int(segment + 0x28), objectDatum = NativeImage.Int(segment + 0x2c)
            });
        }
        Console.WriteLine(JsonSerializer.Serialize(new {
            schema = "halo3-native-placement-query-test/v1", passed,
            nativeDllSha256 = NativeImage.Sha256.ToLowerInvariant(), mapSha256 = assets.MapSha256,
            inputSha256 = Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(args[2]))).ToLowerInvariant(),
            input = input.RootElement.GetProperty("provenance"), observations = rows
        }));
        return passed ? 0 : 1;
    }
}
