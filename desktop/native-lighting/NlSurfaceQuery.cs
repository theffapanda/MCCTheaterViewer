// Port of desktop/web/halo3-surface-query.js: native render-triangle containment / weights (229f50), the packed36 and
// float44 vertex reads (229a3c/229854/229ab8) and the world-surface mapping loop (2294ad..2296a7).
using System;
using System.Collections.Generic;
using static MCCTheaterViewer.NativeLighting.Nl;

namespace MCCTheaterViewer.NativeLighting
{
    internal sealed class Triangle
    {
        public float[][] Positions = new float[3][]; public float[][] Uvs = new float[3][]; public float[][] Normals = new float[3][]; public int[] Indices = new int[3];
    }
    internal sealed class SelectedTriangle { public int MappingIndex; public int TriangleIndex, ClusterIndex; public Triangle Triangle = null!; public float Score, U, V; }

    internal static class SurfaceQuery
    {
        static readonly int[][] Order = { new[] { 2, 1 }, new[] { 1, 2 }, new[] { 0, 2 }, new[] { 2, 0 }, new[] { 1, 0 }, new[] { 0, 1 } };
        static float MinSs(float a, float b) => a < b ? a : b;

        public static void TriangleWeights(float[] point, float[][] vertices, out float score, out float u, out float v)
        {
            float[] a = vertices[0], b = vertices[1], c = vertices[2];
            var q = new[] { Sub(point[0], a[0]), Sub(point[1], a[1]), Sub(point[2], a[2]) };
            var vv = new[] { Sub(b[0], a[0]), Sub(b[1], a[1]), Sub(b[2], a[2]) };
            var w = new[] { Sub(c[0], a[0]), Sub(c[1], a[1]), Sub(c[2], a[2]) };
            var n = new[] { Sub(Mul(w[2], vv[1]), Mul(w[1], vv[2])), Sub(Mul(w[0], vv[2]), Mul(w[2], vv[0])), Sub(Mul(w[1], vv[0]), Mul(w[0], vv[1])) };
            float m0 = Math.Abs(n[0]), m1 = Math.Abs(n[1]), m2 = Math.Abs(n[2]);
            int axis = m2 >= m1 && m2 >= m0 ? 2 : m1 >= m0 ? 1 : 0;
            var order = Order[axis * 2 + (n[axis] > 0 ? 1 : 0)]; int i = order[0], j = order[1]; float epsilon = F(.0001);
            float first = Sub(Mul(q[j], vv[i]), Mul(q[i], vv[j])); score = first; u = 0; v = 0;
            if (first <= -epsilon) return;
            float second = Sub(Mul(w[j], q[i]), Mul(w[i], q[j])); score = MinSs(second, first);
            if (second <= -epsilon) return;
            float determinant = Sub(Mul(w[j], vv[i]), Mul(w[i], vv[j])), sum = Add(second, first);
            score = MinSs(Sub(determinant, sum), score);
            if (determinant >= -epsilon && determinant <= epsilon || Add(determinant, epsilon) < sum) return;
            float reciprocal = F(1.0 / determinant); u = Mul(reciprocal, second); v = Mul(reciprocal, first);
        }

        // Authored triangle indices point at the last index of the triangle. bounds: 5 x [lower, upper] for packed36.
        public static Triangle ReadTriangle(byte[] vertices, byte[] indices, int triangleIndex, bool packed36, double[][]? bounds)
        {
            int indexCount = indices.Length / 2;
            if (triangleIndex < 2 || triangleIndex >= indexCount) throw new InvalidOperationException("Original native vertex/index buffers and mapped triangle index required");
            int stride = packed36 ? 36 : 44; var result = new Triangle(); int slot = 0;
            for (int i = triangleIndex - 2; i <= triangleIndex; i++)
            {
                int index = BitConverter.ToUInt16(indices, i * 2), offset = index * stride;
                if (offset + stride > vertices.Length) throw new InvalidOperationException("Native triangle vertex outside resource");
                result.Indices[slot] = index;
                var values = new float[5];
                if (packed36) { int[] offsets = { 0, 2, 4, 8, 10 }; for (int k = 0; k < 5; k++) values[k] = F(BitConverter.ToUInt16(vertices, offset + offsets[k]) / 65535.0); }
                else { int[] offsets = { 0, 4, 8, 12, 16 }; for (int k = 0; k < 5; k++) values[k] = BitConverter.ToSingle(vertices, offset + offsets[k]); }
                if (packed36 && bounds != null) for (int k = 0; k < 5; k++) values[k] = Add(Mul(Sub(bounds[k][1], bounds[k][0]), values[k]), bounds[k][0]);
                result.Positions[slot] = new[] { values[0], values[1], values[2] }; result.Uvs[slot] = new[] { values[3], values[4] };
                int normal = offset + (packed36 ? 12 : 20); float scale = F(1.0 / 32767);
                result.Normals[slot] = new[] { Max(-1f, Mul(BitConverter.ToInt16(vertices, normal), scale)), Max(-1f, Mul(BitConverter.ToInt16(vertices, normal + 2), scale)), Max(-1f, Mul(BitConverter.ToInt16(vertices, normal + 4), scale)) };
                slot++;
            }
            return result;
        }

        // 228cd0 mapping loop: authored order, strict improvement, native tolerance; the best score stands even outside it.
        public static SelectedTriangle? SelectMappedTriangle(float[] point, int mappingCount, Func<int, Triangle?> read)
        {
            SelectedTriangle? selected = null; float score = -F(3.4028234663852886e38);
            for (int i = 0; i < mappingCount; i++)
            {
                var triangle = read(i); if (triangle == null) continue;
                TriangleWeights(point, triangle.Positions, out float s, out float u, out float v);
                if (s > score) { score = s; selected = new SelectedTriangle { MappingIndex = i, Triangle = triangle, Score = s, U = u, V = v }; if (score > -F(.0001)) break; }
            }
            return selected;
        }
    }
}
