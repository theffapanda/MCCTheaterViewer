// Host-owned projected shadows (docs/native-renderer.md "Projected shadows on the host", 11-24): ports of the browser's
// halo3-shadow-casters.js (28B2C0 fade, 20B868 LOD fade, 2a05f4 threshold feedback), halo3-shadows.js (29dd68 bounds),
// halo3-shadow-jobs.js (29e0dc caster box, 2a6d7c shadow view/projection, 277084 view rows, 29e848 receiver constants,
// 801c5d2c atmosphere inscatter) and halo3-shadow-volume.js (28e74c volume packet). Float32 per operation as the JS (Nl).
// The selection (projectedShadowJobs in native-object-lighting.js) runs here per packet from the page's per-root facts
// (ShadowFrameInput) and the lighting cache's state (shadowCurrent direction, the probe's scalar term); the view-dependent
// receiver constants are built per drawn view (ViewConstants).
using System;
using System.Collections.Generic;
using static MCCTheaterViewer.NativeLighting.Nl;

namespace MCCTheaterViewer.NativeLighting
{
    internal sealed class ShadowSphere { public float[] Center = new float[3]; public float Radius; public int FirstChild = -1, NextSibling = -1; }
    internal sealed class ShadowRootInput { public int Index; public bool Eligible, HasLod, LodExport; public int Type; public float Camo, Scale; public float[] Lod = new float[4]; public List<ShadowSphere> Spheres = new(); }
    internal sealed class ShadowFrameInput
    {
        public bool Special, FpDraw, FpExcluded, HasFadeModifier; public int Budget; public float SizeScale, FadeModifier, ViewScale, FpAlpha = 1; public int FpRootIndex = -1;
        public float[] Forward = { 0, 0, -1 }; public float[] Atmosphere = new float[28]; public List<ShadowRootInput> Roots = new();
    }
    // One 29e848 job: the view-independent part (selection, box, caster rows) built per packet; draws = the tick's draw records.
    internal sealed class ShadowJob
    {
        public int RootIndex; public string SubjectId = ""; public bool FirstPerson; public float Alpha, Size; public int TargetSize, Filter; public string ShaderName = "";
        public float[] Forward = new float[3], Half = new float[3], Position = new float[3]; public float[] Transform = new float[16], CasterViewRows = new float[16];
        public float[] FrameA = new float[3], FrameB = new float[3], FrameC = new float[3], FramePosition = new float[3]; public float[][] ViewRows = new float[3][]; public float[] ViewTranslation = new float[3]; public float[][] Projection = new float[4][];
        public readonly List<int> Draws = new();
    }
    internal sealed class ShadowViewConstants { public float[] VolumeNodeRows = new float[12], VolumeViewRows = new float[16], Compression = new float[12], Lighting = new float[40], Exposure = new float[4]; }

    internal static class NativeShadows
    {
        public const int BaseResolution = 512; public const float ReceiverDarkMultiplier = 128;
        static float Clamp01(float v) { v = v > 0 ? v : 0; return 1 > v ? v : 1; }
        static int Trunc(double v) => v >= 2147483648.0 || v < -2147483648.0 ? int.MinValue : (int)Math.Truncate(v);
        static float[] Normalize(float[] v, out float length) { float l = Length3(v); if (Math.Abs(l) < F(.0001)) { length = 0; return new[] { F(v[0]), F(v[1]), F(v[2]) }; } float s = Div(1, l); length = l; return new[] { Mul(v[0], s), Mul(v[1], s), Mul(v[2], s) }; }

        // ---- halo3-shadow-casters.js ----
        // 2a05f4 tail: the [8AD07C] threshold feedback against the budget.
        public static float NextThreshold(float threshold, int count, int budget, bool special)
        {
            if (budget <= 0 || special) return F(threshold);
            float t = F(threshold);
            if (count > budget * 2) t = Mul(t, 1.1); else if (count > budget) t = Mul(t, 1.01); else if (count < budget - 1) t = Add(Mul(t, .99), F(.009999990463256836));
            return t > 1 ? t : 1;
        }
        // 20B868 LOD fade bytes. model null = no hlmt fade distances (bytes stay 0).
        static int Byte(float v) { float p = Mul(v, 255); return p >= 2147483648f || p < -2147483648f ? 0 : ((int)Math.Truncate(p)) & 255; }
        public static int[]? LodFade(float distance, float radius, float threshold, float[]? model, float lodScale, float projectedDiameter)
        {
            if (model == null) return new[] { 0, 0, 0, 0 };
            float d = F(distance), D = F(model[0]), B = F(model[1]), I = F(model[3]);
            if (B > 0 && Sub(D, B) > F(1e-4)) { float s = F(lodScale); s = s > F(.001) ? s : F(.001); s = 3 > s ? s : 3; I = Mul(I, s); D = Mul(D, s); B = Mul(B, s); I = D > I ? I : D; }
            float W = Mul(F(radius), 7), S = F(model[2]), x = Mul(F(threshold), d);
            float shadow = 1;
            if (x >= Add(S, W)) shadow = 0;
            else if (x > S) { shadow = Sub(1, Div(Sub(x, S), W)); shadow = shadow > 0 ? shadow : 0; shadow = 1 > shadow ? shadow : 1; if (!(F(.03) < shadow)) shadow = 0; }
            float lod = 1;
            if (D > 0 && Sub(D, B) > F(1e-4)) { if (d >= D) lod = 0; else if (d > B) { lod = Sub(1, Div(Sub(d, B), Sub(D, B))); lod = lod > 0 ? lod : 0; lod = 1 > lod ? lod : 1; } }
            else { if (!Finite(projectedDiameter)) return null; lod = Div(Sub(F(projectedDiameter), 30), 6); lod = lod > 0 ? lod : 0; lod = 1 > lod ? lod : 1; }
            float instance = 1, I2 = 0 < I ? I : W;
            if (I2 > 0) { if (d >= I2) instance = 0; else if (d > Mul(I2, .7)) { float v0 = Div(Sub(I2, d), Mul(I2, .3)), v = v0 > 0 ? v0 : 0; if (1 > v) instance = v; } }
            int shadowByte = Byte(shadow); return new[] { Byte(lod), Byte(instance), shadowByte, shadowByte };
        }
        // 28B2C0 fade bytes of one caster (no age fade: film objects carry no +0xA4 age here, as the browser).
        public static int[]? ObjectFade(float eyeDistance, float viewScale, float? scalar1ec, int objectType, float camo, float radius, float threshold, float[]? model, float lodScale, float projectedDiameter)
        {
            float d = Mul(F(eyeDistance), F(viewScale));
            var bytes = LodFade(d, radius, threshold, model, lodScale, projectedDiameter); if (bytes == null) return null;
            int shadow = bytes[2];
            if (shadow != 0 && scalar1ec.HasValue && Finite(scalar1ec.Value)) { float s = F(scalar1ec.Value), lo = s > 2 ? s : 2, hi = 8 > lo ? lo : 8; shadow = (int)Math.Truncate(Mul(Mul(Sub(hi, 2), F(1.0 / 6)), shadow)); bytes[3] = (int)Math.Truncate(Mul(Mul(Sub(hi, 2), F(1.0 / 6)), bytes[3])); }
            float c = F(camo);
            if (objectType == 0 && c >= 0 && 1 >= c) shadow = ((int)Math.Truncate(Mul(Sub(1, c), F(shadow)))) & 255;
            if (shadow != 0 && (objectType == 0 || objectType == 1 || objectType == 12)) shadow = ((int)Math.Truncate(Mul(Sub(1, c), F(shadow)))) & 255;
            bytes[2] = shadow & 255; return bytes;
        }
        // 28B33D: |center - eye| as ((dy^2 + dx^2) + dz^2).
        public static float EyeDistance(double[] center, double[] eye) { float dx = Sub(center[0], eye[0]), dy = Sub(center[1], eye[1]), dz = Sub(center[2], eye[2]); return Sqrt(Add(Add(Mul(dy, dy), Mul(dx, dx)), Mul(dz, dz))); }
        // 2a05f4 07a3-07c1: size = float(trunc(diameter)) * sizeScale / 512.
        public static float SelectionSize(float diameterPixels, float sizeScale) { int t = Finite(diameterPixels) && diameterPixels < 2147483648f && diameterPixels >= -2147483648f ? (int)Math.Truncate(F(diameterPixels)) : int.MinValue; return Div(Mul(F(t), sizeScale), F(BaseResolution)); }

        // ---- halo3-shadows.js / halo3-shadow-jobs.js ----
        // 29dd68: root plus every descendant sphere expands the radial/axial bounds about the root centre along the direction.
        public static void CasterBounds(List<ShadowSphere> nodes, float[] direction, out float[] center, out float radial, out float axial)
        {
            var root = nodes[0]; float start = Max(F(root.Radius), F(.0002)); float radialB = start, axialB = start; center = new[] { F(root.Center[0]), F(root.Center[1]), F(root.Center[2]) };
            var visited = new HashSet<int>();
            void Visit(int id)
            {
                while (id != -1)
                {
                    if (!visited.Add(id) || id < 0 || id >= nodes.Count) return; var node = nodes[id];
                    var delta = new[] { Sub(node.Center[0], root.Center[0]), Sub(node.Center[1], root.Center[1]), Sub(node.Center[2], root.Center[2]) };
                    float dot = Add(Add(Mul(direction[0], delta[0]), Mul(direction[1], delta[1])), Mul(direction[2], delta[2]));
                    var ax = new[] { Mul(direction[0], dot), Mul(direction[1], dot), Mul(direction[2], dot) }; var ra = new[] { Sub(delta[0], ax[0]), Sub(delta[1], ax[1]), Sub(delta[2], ax[2]) };
                    radialB = Max(F(radialB), Add(Length3(ra), node.Radius)); axialB = Max(F(axialB), Add(Length3(ax), node.Radius));
                    Visit(node.FirstChild); id = node.NextSibling;
                }
            }
            Visit(root.FirstChild); radial = radialB; axial = axialB;
        }
        // 29e0dc: the oriented caster box (forward, left, up, position, half extents).
        public static void CasterBox(float[]? direction, float[] center, float radial, float axial, ShadowJob job)
        {
            float[] d = direction != null ? new[] { F(direction[0]), F(direction[1]), F(direction[2]) } : new float[] { 0, 0, -1 };
            d = Normalize(d, out float dl); if (dl == 0) d = new float[] { 0, 0, 1 };
            float r = F(radial), a = F(axial), zero = 0;
            float near = Add(Max(Math.Abs(d[0]), Math.Abs(d[1])), Mul(a, 2)), far = Add(near, a);
            float negative = F(-a); var @base = new[] { Add(Mul(negative, d[0]), center[0]), Add(Mul(negative, d[1]), center[1]), Add(Mul(negative, d[2]), center[2]) };
            float dotY = Add(Add(Mul(d[0], zero), d[1]), Mul(d[2], zero));
            float[] up = Math.Abs(dotY) < F(.9)
                ? new[] { Sub(Mul(d[1], zero), d[2]), Sub(Mul(d[2], zero), Mul(d[0], zero)), Sub(d[0], Mul(d[1], zero)) }
                : new[] { Sub(Mul(d[1], zero), Mul(d[2], zero)), Sub(Mul(d[2], -1), Mul(d[0], zero)), Sub(Mul(d[0], zero), Mul(d[1], -1)) };
            up = Normalize(up, out _);
            bool valid = Length3(d) > F(.995) && Length3(up) > F(.995);
            if (valid) valid = Math.Abs(Sub(Add(Add(Mul(d[0], d[0]), Mul(d[1], d[1])), Mul(d[2], d[2])), 1)) < F(.001);
            if (!valid) { d = new float[] { 0, 0, -1 }; up = new float[] { 1, 0, 0 }; }
            var left = new[] { Sub(Mul(up[1], d[2]), Mul(up[2], d[1])), Sub(Mul(up[2], d[0]), Mul(up[0], d[2])), Sub(Mul(up[0], d[1]), Mul(up[1], d[0])) };
            var half = new[] { Mul(far, .5), Mul(Mul(r, 2), .5), Mul(Mul(F(1), Mul(r, 2)), .5) };
            var position = new[] { Add(Mul(half[0], d[0]), @base[0]), Add(Mul(half[0], d[1]), @base[1]), Add(Mul(half[0], d[2]), @base[2]) };
            job.Forward = d; job.Half = half; job.Position = position;
            // boxTransform: scale, forward, left, up, position, half.
            var t = job.Transform; t[0] = 1; for (int i = 0; i < 3; i++) { t[1 + i] = d[i]; t[4 + i] = left[i]; t[7 + i] = up[i]; t[10 + i] = position[i]; t[13 + i] = half[i]; }
            ShadowProjection(job, d, up);
        }
        // 2a6d7c with the 29e678 viewport (0,0,size,size): the shadow frame, its 4x3 inverse view, the orthographic projection.
        static void ShadowProjection(ShadowJob job, float[] Fw, float[] U)
        {
            int size = job.TargetSize;
            float[] a = { Sub(Mul(U[2], Fw[1]), Mul(U[1], Fw[2])), Sub(Mul(U[0], Fw[2]), Mul(U[2], Fw[0])), Sub(Mul(U[1], Fw[0]), Mul(U[0], Fw[1])) };
            float[] b = { Sub(Mul(a[1], Fw[2]), Mul(a[2], Fw[1])), Sub(Mul(a[2], Fw[0]), Mul(a[0], Fw[2])), Sub(Mul(a[0], Fw[1]), Mul(a[1], Fw[0])) };
            a = Normalize(a, out _); b = Normalize(b, out _); var c = Normalize(Fw, out _); float k = F(-job.Half[0]);
            var position = new[] { Add(Mul(k, Fw[0]), job.Position[0]), Add(Mul(k, Fw[1]), job.Position[1]), Add(Mul(k, Fw[2]), job.Position[2]) };
            job.FrameA = a; job.FrameB = b; job.FrameC = c; job.FramePosition = position;
            // 11f6bc 4x3 inverse (scale exactly 1).
            var t = new[] { F(-position[0]), F(-position[1]), F(-position[2]) };
            job.ViewRows = new[] { new[] { a[0], b[0], c[0] }, new[] { a[1], b[1], c[1] }, new[] { a[2], b[2], c[2] } };
            job.ViewTranslation = new[] { Add(Add(Mul(a[1], t[1]), Mul(a[0], t[0])), Mul(a[2], t[2])), Add(Add(Mul(b[1], t[1]), Mul(b[0], t[0])), Mul(b[2], t[2])), Add(Add(Mul(c[0], t[0]), Mul(c[1], t[1])), Mul(c[2], t[2])) };
            job.Projection = new[] { new[] { Div(1, job.Half[1]), 0f, 0f, 0f }, new[] { 0f, Div(1, job.Half[2]), 0f, 0f }, new[] { 0f, 0f, Div(1, Sub(Add(job.Half[0], job.Half[0]), 0)), 0f }, new[] { F(-1.0 / size), F(1.0 / size), Div(-0.0, Add(job.Half[0], job.Half[0])), 1f } };
            // 277084: View_Projection registers = columns of V*P (row-vector), 16 floats register-major: the caster rows.
            var V = new[] { job.ViewRows[0], job.ViewRows[1], job.ViewRows[2], job.ViewTranslation }; var P = job.Projection; var o = job.CasterViewRows;
            for (int col = 0; col < 4; col++) for (int r = 0; r < 4; r++) { float v = Add(Add(Mul(P[0][col], V[r][0]), Mul(V[r][1], P[1][col])), Mul(V[r][2], P[2][col])); if (r == 3) v = Add(P[3][col], v); o[col * 4 + r] = v; }
        }
        // 29e848 08b7-092a: the receiver shader by size (76 point, 77 nine taps, 79 four taps, 78 special undecoded).
        public static int ReceiverFilter(float size, bool special, out string name)
        {
            int index = special ? 78 : F(size) >= 1 ? 77 : F(size) > F(.18) ? 79 : 76;
            name = index == 76 ? "shadow_apply_point" : index == 77 ? "shadow_apply_bilinear" : index == 78 ? "shadow_apply_fancy" : "shadow_apply_faster";
            return index == 76 ? 0 : index == 77 ? 2 : index == 79 ? 1 : -1;
        }
        public static int TargetSize(float size) { float p = Mul(F(BaseResolution), size); int t = p >= 2147483648f || p < -2147483648f ? int.MinValue : (int)Math.Truncate(p); return Math.Min(512, Math.Max(16, t)); }

        // ---- per view: 28e74c volume packet, 29e848 receiver constants ----
        // 8027ebec: row_i = (x*B0 + z*B2) + (w*B3 + y*B1), float32 per lane.
        static float[][] Mat4Mul(float[][] A, float[][] B)
        {
            var o = new float[4][];
            for (int i = 0; i < 4; i++) { o[i] = new float[4]; var row = A[i]; for (int j = 0; j < 4; j++) o[i][j] = Add(Add(Mul(row[0], B[0][j]), Mul(row[2], B[2][j])), Add(Mul(row[3], B[3][j]), Mul(row[1], B[1][j]))); }
            return o;
        }
        // viewGl: the GL view matrix (column-major, 16); projectionGl: the GL perspective projection (column-major).
        // Fills the volume packet (transform rows x main view rows), the receiver lighting c0-c9 and the exposure register.
        public static ShadowViewConstants ViewConstants(ShadowJob job, float[] viewGl, float[] projectionGl, int[] viewport, float exposure, float[] atmosphere, float[]? fogEye = null)
        {
            var c = new ShadowViewConstants();
            // Camera world = inverse of the rigid view; the main record (frame a/b/c/position, m00..m31).
            double[] R = { viewGl[0], viewGl[1], viewGl[2], viewGl[4], viewGl[5], viewGl[6], viewGl[8], viewGl[9], viewGl[10] }; // GL(r, c) = viewGl[c*4+r]: R[c*3+r]
            double[] W = new double[16];
            for (int col = 0; col < 3; col++) for (int r = 0; r < 3; r++) W[col * 4 + r] = viewGl[r * 4 + col]; // W rotation = V^T
            for (int r = 0; r < 3; r++) { double acc = 0; for (int k = 0; k < 3; k++) acc += viewGl[r * 4 + k] * viewGl[12 + k]; W[12 + r] = -acc; } W[15] = 1;
            float[] fa = { F(W[0]), F(W[1]), F(W[2]) }, fb = { F(W[4]), F(W[5]), F(W[6]) }, fc = { F(W[8]), F(W[9]), F(W[10]) }, fp = { F(W[12]), F(W[13]), F(W[14]) };
            float m00 = F(projectionGl[0]), m11 = F(projectionGl[5]), m20 = F(projectionGl[8]), m21 = F(projectionGl[9]), m30 = F(projectionGl[12]), m31 = F(projectionGl[13]);
            // viewProjection (P * V, column-major) and d3dViewRows (z_d3d = (z_gl + w) / 2).
            double[] PV = new double[16]; for (int col = 0; col < 4; col++) for (int r = 0; r < 4; r++) { double acc = 0; for (int k = 0; k < 4; k++) acc += projectionGl[k * 4 + r] * viewGl[col * 4 + k]; PV[col * 4 + r] = acc; }
            for (int r = 0; r < 4; r++) for (int col = 0; col < 4; col++) { double v = PV[col * 4 + r]; if (r == 2) v = (PV[col * 4 + 2] + PV[col * 4 + 3]) / 2; c.VolumeViewRows[r * 4 + col] = (float)v; }
            // 28e74c volume packet from the box transform.
            var t = job.Transform; for (int row = 0; row < 3; row++) { for (int col = 0; col < 3; col++) c.VolumeNodeRows[row * 4 + col] = F(t[1 + col * 3 + row] * t[0]); c.VolumeNodeRows[row * 4 + 3] = t[10 + row]; }
            c.Compression[0] = t[13]; c.Compression[1] = t[14]; c.Compression[2] = t[15]; c.Compression[3] = 1;
            // cameraToShadow (29e848 ece7-efc4): rows c0..c2.
            float i00 = Div(-1, m00), i11 = Div(-1, m11);
            float[][] B1 = { new[] { i00, 0, Mul(i00, m20), Mul(i00, m30) }, new[] { 0, i11, Mul(i11, m21), Mul(i11, m31) }, new float[] { 0, 0, 1, 0 }, new float[] { 0, 0, 0, 1 } };
            float[][] A1 = { new[] { fa[0], fb[0], fc[0], fp[0] }, new[] { fa[1], fb[1], fc[1], fp[1] }, new[] { fa[2], fb[2], fc[2], fp[2] }, new float[] { 0, 0, 0, 1 } };
            var R1 = Mat4Mul(A1, B1); var V = job.ViewRows; var T = job.ViewTranslation; var P = job.Projection;
            float[][] A2 = { new[] { V[0][0], V[1][0], V[2][0], T[0] }, new[] { V[0][1], V[1][1], V[2][1], T[1] }, new[] { V[0][2], V[1][2], V[2][2], T[2] }, new float[] { 0, 0, 0, 1 } };
            var R2 = Mat4Mul(A2, R1);
            float[][] A3 = { new[] { P[0][0], P[1][0], P[2][0], 0 }, new[] { P[0][1], P[1][1], P[2][1], 0 }, new[] { P[0][2], P[1][2], P[2][2], P[3][2] }, new[] { P[0][3], P[1][3], P[2][3], P[3][3] } };
            var R3 = Mat4Mul(A3, R2); float s = Div(F(job.TargetSize), F(BaseResolution)), h = Mul(s, .5), nh = Mul(s, -.5);
            float[][] A4 = { new[] { h, 0, 0, h }, new[] { 0, nh, 0, h }, new float[] { 0, 0, 1, 0 }, new float[] { 0, 0, 0, 1 } };
            var rows = Mat4Mul(A4, R3);
            // receiverLighting c0-c9 (+ inscatter c3/c4 from the atmosphere about the shadow box, 29f110).
            var L = c.Lighting; for (int i = 0; i < 3; i++) for (int k = 0; k < 4; k++) L[i * 4 + k] = F(rows[i][k]);
            // fogEye: the view's scattering eye (NativeRenderer.FogEyeFor; orbit = the target, not the parked orthographic camera).
            ReceiverInscatter(atmosphere, fogEye ?? fp, job, out var scale, out var offset);
            for (int k = 0; k < 3; k++) { L[12 + k] = scale[k]; L[16 + k] = offset[k]; }
            float x0 = F(viewport[0]), y0 = F(viewport[1]), w = F(viewport[2]), hh = F(viewport[3]);
            L[24] = Div(1, w); L[25] = Div(1, hh);
            L[28] = Div(2, w); L[29] = Div(-2, hh); L[30] = Sub(Div(Mul(x0, -2), w), 1); L[31] = Add(Div(Add(y0, y0), hh), 1);
            // viewDepthLinearization(P): [-2/P14, (1-P10)/P14] (GL perspective, P11 = -1).
            L[32] = F(-2 / projectionGl[14]); L[33] = F((1 - projectionGl[10]) / projectionGl[14]); L[34] = Div(F(Math.Sqrt(2)), F(job.TargetSize)); L[35] = F(-Div(Div(2, m11), hh));
            L[36] = F(-job.Forward[0]); L[37] = F(-job.Forward[1]); L[38] = F(-job.Forward[2]); L[39] = 0;
            c.Exposure[0] = F(exposure); c.Exposure[1] = ReceiverDarkMultiplier; c.Exposure[2] = 1; c.Exposure[3] = 1;
            return c;
        }
        // 801c5d2c: CPU atmosphere at `point` seen from `eye` with a distance offset (packed 28-float frame atmosphere constants).
        static float[] AtmosphereScatter(float[] a, float[] eye, float[] point, float offset)
        {
            if (a.Length != 28 || a[7] < 0) return new float[] { 0, 0, 0 };
            var dir = Normalize(new[] { Sub(eye[0], point[0]), Sub(eye[1], point[1]), Sub(eye[2], point[2]) }, out float nl);
            var sun = Normalize(new[] { a[0], a[1], a[2] }, out float sl); if (sl == 0) sun = new float[] { 0, 0, -1 };
            float cos = F(-Add(Add(Mul(sun[0], dir[0]), Mul(sun[1], dir[1])), Mul(sun[2], dir[2])));
            float dist = (float)Max(Add(Add(nl, a[3]), offset), 0); if (a[7] <= dist) dist = F(a[7]);
            float h0 = (float)Max(Sub(eye[2], a[15]), 0), h1 = (float)Max(Sub(point[2], a[15]), 0), diff = Sub(h0, h1);
            float Density(float H) { float e0 = F(Math.Exp(-h0 / H)); if (Mul(diff, diff) > F(.001)) { float e1 = F(Math.Exp(-h1 / H)); return F(-F(F(F(e0 - e1) * dist) * H) / diff); } return Mul(e0, dist); }
            float mie = Density(F(a[19])), rayleigh = Density(F(a[23]));
            var extinction = new float[3]; for (int i = 0; i < 3; i++) extinction[i] = F(Math.Pow(2, -Add(Mul(a[8 + i], rayleigh), Mul(a[12 + i], mie))));
            float betaSq = 0; for (int i = 0; i < 3; i++) { float b = F((a[8 + i] + a[12 + i]) / 1.4426950408889634); betaSq = Add(betaSq, Mul(b, b)); }
            if (betaSq < F(.0001)) return new float[] { 0, 0, 0 };
            float mieTerm = F(Math.Pow(Sub(a[11], Mul(a[24], cos)), -1.5)), rayTerm = Add(1, Mul(cos, cos));
            var o = new float[3]; for (int i = 0; i < 3; i++) o[i] = Mul(Mul(a[4 + i], Add(Mul(a[16 + i], rayTerm), Mul(a[20 + i], mieTerm))), Sub(1, extinction[i]));
            return o;
        }
        // 29f110..29f2f1: c3/c4 from two evaluations about the shadow box (P = frame.position + half.z * frame.c).
        static void ReceiverInscatter(float[] atmosphere, float[] eye, ShadowJob job, out float[] scale, out float[] offset)
        {
            var half = job.Half; var fr = job.FrameC; var pos = job.FramePosition;
            var P = new[] { Add(Mul(half[2], fr[0]), pos[0]), Add(Mul(half[2], fr[1]), pos[1]), Add(Mul(half[2], fr[2]), pos[2]) };
            float R = Sqrt(Add(Add(Mul(half[0], half[0]), Mul(half[1], half[1])), Mul(half[2], half[2])));
            float D = Length3(new[] { Sub(eye[0], P[0]), Sub(eye[1], P[1]), Sub(eye[2], P[2]) });
            var out1 = AtmosphereScatter(atmosphere, eye, P, F(-R)); var out2 = AtmosphereScatter(atmosphere, eye, P, R);
            float d0 = (float)Max(Sub(D, R), 0), span = (float)Max(Sub(Add(D, R), d0), F(.0001)), inv = Div(1, span);
            scale = new float[3]; offset = new float[3];
            for (int i = 0; i < 3; i++) { scale[i] = Mul(Sub(out2[i], out1[i]), inv); offset[i] = Add(Mul(scale[i], F(-d0)), out1[i]); }
        }

        // ---- the selection per packet (native-object-lighting.js projectedShadowJobs) ----
        public delegate bool RootState(int rootIndex, out string subjectId, out float[]? shadowCurrent, out float? scalar1ec, out double[]? position, out double radius, out int type);
        public static List<ShadowJob> Build(ShadowFrameInput input, RootState rootState, double[] eye, int height, double tanFactor, ref float threshold, out int count, out int controlled, out int defaulted, List<string>? dropped = null)
        {
            var jobs = new List<ShadowJob>(); count = 0; controlled = 0; int defaultedCount = 0;
            float ppu = tanFactor > 0 ? F(height / tanFactor) : 0; bool special = input.Special;
            var seen = new HashSet<string>();
            ShadowJob? JobFor(ShadowRootInput root, float alpha, float size, bool firstPerson)
            {
                if (!rootState(root.Index, out var subjectId, out var direction, out _, out var position, out var radius, out _)) return null;
                if (root.Spheres.Count == 0) return null;
                if (direction == null) defaultedCount++;
                var job = new ShadowJob { RootIndex = root.Index, SubjectId = subjectId, FirstPerson = firstPerson, Alpha = F(alpha), Size = F(size), TargetSize = TargetSize(size) };
                job.Filter = ReceiverFilter(size, special, out var name); job.ShaderName = name;
                CasterBounds(root.Spheres, direction ?? new float[] { 0, 0, -1 }, out var center, out float radial, out float axial);
                CasterBox(direction, center, radial, axial, job);
                return job;
            }
            // 2A0504: the viewed unit's own shadow (first-person perspective), not counted against the budget; excluded from the world list.
            ShadowRootInput? fpRoot = null; if (input.FpRootIndex >= 0) foreach (var r in input.Roots) if (r.Index == input.FpRootIndex) { fpRoot = r; break; }
            if (input.FpDraw && fpRoot != null) { var job = JobFor(fpRoot, input.FpAlpha, 1, true); if (job != null && job.Filter >= 0) { jobs.Add(job); seen.Add(job.SubjectId); } else dropped?.Add("first-person: " + (job == null ? "no root state" : job.ShaderName + " not decoded")); }
            foreach (var root in input.Roots)
            {
                if (fpRoot != null && root.Index == fpRoot.Index && input.FpExcluded) continue;
                if (!rootState(root.Index, out var subjectId, out _, out var scalar, out var position, out var radius, out var type) || position == null) continue;
                if (!seen.Add(subjectId)) continue; // one job per subject (the first root)
                if (!root.Eligible) continue;
                float distance = F((position[0] - eye[0]) * input.Forward[0] + (position[1] - eye[1]) * input.Forward[1] + (position[2] - eye[2]) * input.Forward[2]);
                float diameter = ppu > 0 ? F(F(2 * radius * ppu) / Math.Max(Math.Abs(distance), F(.1))) : 0;
                float alpha = 1; bool thresholdControlled = false;
                // 28B2C0 fade: unresolved inputs (no hlmt LOD export, no fade modifier) leave alpha 1, as the browser.
                if (root.LodExport && input.HasFadeModifier)
                {
                    var bytes = ObjectFade(EyeDistance(position, eye), input.ViewScale, scalar, type, root.Camo, F(radius / (root.Scale != 0 ? root.Scale : 1)), threshold, root.HasLod ? root.Lod : null, input.FadeModifier, ppu > 0 ? diameter : float.NaN);
                    if (bytes == null) { }
                    else
                    {
                        if (bytes[0] == 0) { dropped?.Add(subjectId + ": LOD fade byte 0 is 0"); continue; }
                        if (bytes[2] == 0) { dropped?.Add(subjectId + ": shadow fade byte 2 is 0"); continue; }
                        alpha = F(bytes[2] / 255.0); thresholdControlled = true;
                    }
                }
                var job = JobFor(root, alpha, SelectionSize(diameter, input.SizeScale), false);
                count++; if (thresholdControlled) controlled++;
                if (job == null || job.Filter < 0) { dropped?.Add(subjectId + ": " + (job == null ? "no root state" : job.ShaderName + " not decoded")); continue; }
                jobs.Add(job);
            }
            threshold = NextThreshold(threshold, controlled, input.Budget, special); defaulted = defaultedCount;
            return jobs;
        }
    }
}
