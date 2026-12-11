// Port of desktop/web/halo3-probes.js: the airprobe fallback 22b8d4, fixed probe expansion 3ae65c, the CPU surface
// vertex decode 22a418, triangle interpolation 22a560, the dominant direction / SH basis (22aad8 / 26a5b0), the
// surface-lighting expansion 22b3ec, the full-SH expansion 26ad1c, diffuse evaluation and the surface ambient 22bd70.
using System;
using System.Collections.Generic;
using static MCCTheaterViewer.NativeLighting.Nl;

namespace MCCTheaterViewer.NativeLighting
{
    // A resolved probe: RGB SH9, the dominant light and its scalar (1ec). Route and source are diagnostics.
    internal sealed class Probe
    {
        public bool Resolved; public float[][] Sh = { new float[9], new float[9], new float[9] }; public float[] Direction = new float[3], Intensity = new float[3];
        public float Scalar1ec; public bool HasScalar = true; public string Route = ""; public int Status; public bool CanInterpolate; public int Attempted;
        public int SourceBsp = -1, SourceInstance = -1, SourceSurface = -1;
        public Probe Clone()
        {
            var p = (Probe)MemberwiseClone(); p.Sh = new[] { Copy(Sh[0]), Copy(Sh[1]), Copy(Sh[2]) }; p.Direction = Copy(Direction); p.Intensity = Copy(Intensity); return p;
        }
    }
    internal sealed class SurfaceSample
    {
        public float[] Position = new float[3], Uv = new float[2], Normal = new float[3], LightmapUv = new float[2];
        public bool HasLighting; public float[] LightingIntensity = new float[3]; public float[][] LightingCoefficients = new float[4][];
    }
    internal sealed class Airprobe { public int Bsp, Index, Flags; public double[] Position = new double[3]; public int[] DirectionHalf = new int[3], IntensityHalf = new int[3]; public int[][] ShHalf = new int[3][]; }

    internal static class Probes
    {
        public static Probe DecodeFixedProbe(int[] directionHalf, int[] intensityHalf, int[][] shHalf)
        {
            var p = new Probe { Resolved = true, Route = "fixed-probe", Scalar1ec = 10, CanInterpolate = false };
            for (int i = 0; i < 3; i++) { p.Direction[i] = Half(directionHalf[i]); p.Intensity[i] = Half(intensityHalf[i]); for (int j = 0; j < 9; j++) p.Sh[i][j] = Half(shHalf[i][j]); }
            return p;
        }

        public static Probe? AirprobeFallback(List<Airprobe> airprobes, double[] point, int activeMask)
        {
            // airprobes: every BSP's list, already sorted by BSP index then authored order (the JS sorts lightmaps by bsp).
            var selected = new List<(Airprobe probe, float distance)>(); int farthest = -1; float maxDistance = 0;
            foreach (var p in airprobes)
            {
                if ((activeMask & (1 << p.Bsp)) == 0) continue;
                if (((p.Flags & 65535) & activeMask) == 0) continue;
                float d0 = Sub(point[0], p.Position[0]), d1 = Sub(point[1], p.Position[1]), d2 = Sub(point[2], p.Position[2]);
                float distance = Sqrt(Add(Add(Mul(d1, d1), Mul(d0, d0)), Mul(d2, d2)));
                if (!(distance < 60)) continue;
                if (selected.Count < 6) { if (distance > maxDistance) { maxDistance = distance; farthest = selected.Count; } selected.Add((p, distance)); }
                else if (distance < maxDistance) { selected[farthest] = (p, distance); maxDistance = 0; farthest = -1; for (int i = 0; i < selected.Count; i++) if (selected[i].distance > maxDistance) { maxDistance = selected[i].distance; farthest = i; } }
            }
            if (selected.Count == 0) return null;
            float total = 0; var weights = new float[selected.Count];
            for (int i = 0; i < selected.Count; i++) { float d = Max(selected[i].distance, F(.01)); float w = F(1.0 / Mul(Mul(d, d), d)); total = Add(total, w); weights[i] = w; }
            for (int i = 0; i < weights.Length; i++) weights[i] = F(weights[i] / total);
            var result = new Probe { Resolved = true, Route = "airprobe-fallback", HasScalar = false, CanInterpolate = false };
            for (int i = 0; i < selected.Count; i++)
            {
                var c = selected[i].probe;
                for (int k = 0; k < 3; k++)
                {
                    result.Direction[k] = Add(result.Direction[k], Mul(Half(c.DirectionHalf[k]), weights[i]));
                    result.Intensity[k] = Add(result.Intensity[k], Mul(Half(c.IntensityHalf[k]), weights[i]));
                    for (int j = 0; j < 9; j++) result.Sh[k][j] = Add(result.Sh[k][j], Mul(Half(c.ShHalf[k][j]), weights[i]));
                }
            }
            float length = Length3(result.Direction);
            if (length >= F(.0001)) { float scale = F(1.0 / length); for (int i = 0; i < 3; i++) result.Direction[i] = Mul(result.Direction[i], scale); }
            return result;
        }

        public static void DecodeSurfaceVertex(byte[] data, int offset, out float[] intensity, out float[][] coefficients)
        {
            int Signed(int v) => ((v - 127 + 128) & 255) - 128;
            float normalize = F(1.0 / 127); var vectors = new float[5][];
            for (int i = 0; i < 5; i++)
            {
                int o = offset + i * 4; float scale = F(Math.Pow(2, Mul(Mul(Signed(data[o + 3]), normalize), 31.75)));
                vectors[i] = new[] { Mul(Mul(Signed(data[o]), normalize), scale), Mul(Mul(Signed(data[o + 1]), normalize), scale), Mul(Mul(Signed(data[o + 2]), normalize), scale) };
            }
            intensity = vectors[0]; coefficients = new[] { vectors[1], vectors[2], vectors[3], vectors[4] };
        }

        // 22a560: interpolate a selected triangle. lightmapUvs: 3 x [u16, u16] or null; lighting: 3 x 20-byte vertices (offsets) or null.
        public static SurfaceSample? InterpolateSurface(Triangle t, int[][]? lightmapUvs, byte[]? lightingData, int[]? lightingOffsets, float u, float v)
        {
            float[] Blend(float[] a0, float[] a1, float[] a2) { var r = new float[a0.Length]; for (int i = 0; i < a0.Length; i++) r[i] = Add(Add(Mul(Sub(a1[i], a0[i]), u), a0[i]), Mul(Sub(a2[i], a0[i]), v)); return r; }
            var result = new SurfaceSample { Position = Blend(t.Positions[0], t.Positions[1], t.Positions[2]), Uv = Blend(t.Uvs[0], t.Uvs[1], t.Uvs[2]), Normal = Blend(t.Normals[0], t.Normals[1], t.Normals[2]) };
            if (lightmapUvs == null) result.LightmapUv = new float[] { 0, 0 };
            else
            {
                var l = new float[3][]; for (int k = 0; k < 3; k++) l[k] = new[] { F(lightmapUvs[k][0] / 65535.0), F(lightmapUvs[k][1] / 65535.0) };
                result.LightmapUv = Blend(l[0], l[1], l[2]);
            }
            if (lightingData != null && lightingOffsets != null)
            {
                for (int k = 0; k < 3; k++) { int o = lightingOffsets[k]; if (lightingData[o] == 127 && lightingData[o + 1] == 127 && lightingData[o + 2] == 127 && lightingData[o + 3] == 0) return null; }
                var intensities = new float[3][]; var coefficients = new float[3][][];
                for (int k = 0; k < 3; k++) DecodeSurfaceVertex(lightingData, lightingOffsets[k], out intensities[k], out coefficients[k]);
                result.HasLighting = true; result.LightingIntensity = Blend(intensities[0], intensities[1], intensities[2]);
                for (int i = 0; i < 4; i++) result.LightingCoefficients[i] = Blend(coefficients[0][i], coefficients[1][i], coefficients[2][i]);
            }
            return result;
        }

        public static float[] DominantDirection(float[][] sh)
        {
            float Luminance(int i) => Add(Add(Mul(sh[0][i], .21265600621700287), Mul(sh[1][i], .7151579856872559)), Mul(sh[2][i], .07218559831380844));
            var d = new[] { -Luminance(3), -Luminance(1), Luminance(2) };
            float length = Length3(d);
            if (length < F(.0001)) return d;
            float inverse = F(1.0 / length); return new[] { Mul(d[0], inverse), Mul(d[1], inverse), Mul(d[2], inverse) };
        }

        public static float[] DirectionBasis(float[] direction)
        {
            float x = F(direction[0]), y = F(direction[1]), z = F(direction[2]);
            float piInv = F(1.0 / F(Math.Sqrt(F(Math.PI)))), root3 = F(Math.Sqrt(3)), root15 = F(Math.Sqrt(15)), factor3 = Mul(root3, piInv), factor15 = Mul(root15, piInv);
            return new[]
            {
                Mul(piInv, .5), Mul(Mul(factor3, y), -.5), Mul(Mul(factor3, z), .5), Mul(Mul(factor3, x), -.5),
                Mul(Mul(Mul(y, x), factor15), .5), Mul(Mul(Mul(factor15, y), z), -.5),
                Mul(Mul(Mul(F(Math.Sqrt(5)), Sub(Mul(Mul(z, z), 3), 1)), piInv), .25), Mul(Mul(Mul(z, x), factor15), -.5),
                Mul(Mul(Mul(Sub(Mul(x, x), Mul(y, y)), root15), piInv), .25)
            };
        }

        static float Scalar1ec(float[][] sh, float[] intensity, float[] basis)
        {
            float residual = 0, energy = 0;
            for (int j = 0; j < 9; j++) { float delta = Sub(Mul(intensity[1], basis[j]), sh[1][j]), square = Mul(sh[1][j], sh[1][j]); energy = Add(energy, Add(square, square)); residual = Add(residual, Mul(delta, delta)); }
            float scalar = 10;
            if (energy > F(.0001)) { float agreement = Sub(1, F(residual / energy)); scalar = Mul(Mul(Mul(Mul(agreement, agreement), agreement), agreement), 10); }
            return scalar;
        }

        // 22b3ec: four sampled coefficients per channel extended by the dominant-light high bands.
        public static Probe ExpandSurfaceLighting(float[] intensityIn, float[][] coefficients)
        {
            var sh = new float[3][]; for (int c = 0; c < 3; c++) { sh[c] = new float[9]; for (int j = 0; j < 4; j++) sh[c][j] = F(coefficients[j][c]); }
            var direction = DominantDirection(sh); var basis = DirectionBasis(direction);
            var intensity = new[] { F(intensityIn[0]), F(intensityIn[1]), F(intensityIn[2]) };
            for (int c = 0; c < 3; c++) for (int j = 4; j < 9; j++) sh[c][j] = Mul(intensity[c], basis[j]);
            return new Probe { Resolved = true, Sh = sh, Direction = direction, Intensity = intensity, Scalar1ec = Scalar1ec(sh, intensity, basis) };
        }

        // 26ad1c: full SH9 to the dominant light with the engine's band factors.
        public static Probe ExpandFullSh(float[][] source)
        {
            var sh = new float[3][]; for (int c = 0; c < 3; c++) { sh[c] = new float[9]; for (int j = 0; j < 9; j++) sh[c][j] = F(source[c][j]); }
            var direction = DominantDirection(sh); var basis = DirectionBasis(direction); float denominator = Mul(basis[0], basis[0]);
            var products = new[] { Mul(basis[0], sh[0][0]), Mul(basis[0], sh[1][0]), Mul(basis[0], sh[2][0]) };
            for (int j = 1; j < 9; j++) { for (int c = 0; c < 3; c++) products[c] = Add(products[c], Mul(basis[j], sh[c][j])); denominator = Add(denominator, Mul(basis[j], basis[j])); }
            var intensity = new float[3]; for (int c = 0; c < 3; c++) intensity[c] = F(Max(products[c], 0f) / Max(denominator, F(.0001)));
            return new Probe { Resolved = true, Sh = sh, Direction = direction, Intensity = intensity, Scalar1ec = Scalar1ec(sh, intensity, basis) };
        }

        public static float EvaluateDiffuse(float[] sh, float[] normal)
        {
            float x = F(normal[0]), y = F(normal[1]), z = F(normal[2]);
            float high = Sub(Sub(Mul(Mul(y, x), sh[4]), Mul(Mul(z, y), sh[5])), Mul(Mul(z, x), sh[7])); high = Mul(high, .2731369137763977);
            float linear = Mul(Sub(Mul(z, sh[2]), Add(Mul(y, sh[1]), Mul(x, sh[3]))), .3257352411746979);
            float b = Mul(sh[0], .2820949852466583), zonal = Mul(Mul(Sub(Mul(Mul(z, 3), z), 1), sh[6]), .0788479670882225), difference = Mul(Mul(Sub(Mul(x, x), Mul(y, y)), sh[8]), .13656845688819885);
            return Add(Add(Add(high, Add(linear, b)), zonal), difference);
        }

        // 22bd70: ambient modification after the surface / lightmap SH; strength 1.5 for objects, replace false.
        public static void ApplySurfaceAmbient(Probe probe, float[] normal, float[] ambient, float strength, bool replace)
        {
            var sh = new float[3][]; for (int c = 0; c < 3; c++) { sh[c] = new float[9]; for (int i = 0; i < 9; i++) sh[c][i] = F(probe.Sh[c][i]); }
            if (F(ambient[0]) > 0 || F(ambient[1]) > 0 || F(ambient[2]) > 0)
            {
                var illumination = new float[3]; for (int c = 0; c < 3; c++) illumination[c] = Max(EvaluateDiffuse(sh[c], normal), 0f);
                var basis = DirectionBasis(new[] { -F(normal[0]), -F(normal[1]), -F(normal[2]) });
                for (int c = 0; c < 3; c++) { float factor = Mul(Mul(Mul(ambient[c], strength), illumination[c]), 2.9567933082580566); for (int i = 0; i < 9; i++) sh[c][i] = Add(replace ? 0 : sh[c][i], Mul(factor, basis[i])); }
            }
            probe.Sh = sh;
        }
    }
}
