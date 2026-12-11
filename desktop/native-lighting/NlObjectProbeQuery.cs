// Ports of desktop/web/halo3-object-probe-query.js (3aec3c probe ray construction and first-success selection) and
// halo3-spatial.js leaf/locate (camera location 16a4c4 / 9be68 / 9be08 / 279938).
using System;
using System.Collections.Generic;
using static MCCTheaterViewer.NativeLighting.Nl;

namespace MCCTheaterViewer.NativeLighting
{
    internal sealed class ProbeRay { public float[] Origin = new float[3], Direction = new float[3]; }

    internal static class ObjectProbeQuery
    {
        // flags 0, objectFlags 0, gameStateByte 0, vertical false for every viewer subject (the JS fixed inputs).
        public static List<ProbeRay> Rays(double[] position, double[] up, double radius, int type)
        {
            float r = Max(F(radius), F(.05)), extent = Max(r, F(.4));
            var directions = new List<float[]>(); var offsets = new List<float[]>();
            if (type == 0 || type == 6)
            {
                var first = new[] { Mul(up[0], Mul(extent, -3)), Mul(up[1], Mul(extent, -3)), Mul(up[2], Mul(extent, -3)) }; float span = Mul(extent, 10), zero = Mul(span, 0), rzero = Mul(r, 0);
                directions.Add(first); directions.Add(new[] { Mul(up[0], Mul(extent, -4)), Mul(up[1], Mul(extent, -4)), Mul(up[2], Mul(extent, -4)) }); directions.Add(new[] { zero, zero, Mul(span, -1) });
                offsets.Add(new[] { Mul(first[0], -.01), Mul(first[1], -.01), Mul(first[2], -.01) }); offsets.Add(new[] { Mul(up[0], r), Mul(up[1], r), Mul(up[2], r) }); offsets.Add(new[] { rzero, rzero, r });
            }
            else
            {
                float span = Mul(extent, 10), zero = Mul(span, 0), height = r;
                directions.Add(new[] { zero, zero, Mul(span, -1) }); offsets.Add(new[] { Mul(height, 0), Mul(height, 0), height });
            }
            var rays = new List<ProbeRay>();
            for (int i = 0; i < directions.Count; i++) rays.Add(new ProbeRay { Origin = new[] { Add(position[0], offsets[i][0]), Add(position[1], offsets[i][1]), Add(position[2], offsets[i][2]) }, Direction = directions[i] });
            return rays;
        }
    }

    internal sealed class SpatialBsp
    {
        public int Index; public int ChildBits; public int[] Nodes = Array.Empty<int>(); // 3 per node: plane, left, right
        public float[] Planes = Array.Empty<float>(); // 4 per plane
        public int[] Leaves = Array.Empty<int>(); public int ClusterCount;
    }
    internal sealed class Location { public int Bsp = -1, Cluster = -1; public bool Outside = true; }

    internal static class Spatial
    {
        static int Leaf(SpatialBsp bsp, double[] point)
        {
            int node = 0, mask = bsp.ChildBits == 24 ? 0x7fffff : 0x7fffffff;
            if (bsp.ChildBits != 24 && bsp.ChildBits != 32) throw new InvalidOperationException("Invalid native BSP query");
            int count = bsp.Nodes.Length / 3;
            for (int depth = 0; depth <= count; depth++)
            {
                if (node < 0 || node >= count) throw new InvalidOperationException("BSP node out of bounds");
                int p = bsp.Nodes[node * 3] * 4; if (p < 0 || p + 3 >= bsp.Planes.Length) throw new InvalidOperationException("BSP plane out of bounds");
                float distance = F(F(F(F(F(bsp.Planes[p + 1]) * F(point[1])) + F(F(bsp.Planes[p]) * F(point[0]))) + F(F(bsp.Planes[p + 2]) * F(point[2]))) - F(bsp.Planes[p + 3]));
                int child = bsp.Nodes[node * 3 + (distance >= 0 ? 2 : 1)];
                if (child < 0) return child == -1 ? -1 : child & mask;
                node = child;
            }
            throw new InvalidOperationException("Cyclic BSP location tree");
        }
        public static Location Locate(List<SpatialBsp> bsps, double[] point, int activeMask, Location? previous)
        {
            var active = new List<SpatialBsp>(); foreach (var b in bsps) if (b.Index < 16 && (activeMask & (1 << b.Index)) != 0) active.Add(b);
            active.Sort((a, b) => a.Index.CompareTo(b.Index));
            foreach (var bsp in active)
            {
                int index = Leaf(bsp, point); if (index == -1) continue;
                if (index >= bsp.Leaves.Length) throw new InvalidOperationException("Invalid native leaf-to-cluster mapping");
                int cluster = bsp.Leaves[index]; if (cluster >= bsp.ClusterCount) throw new InvalidOperationException("Invalid native leaf-to-cluster mapping");
                return new Location { Bsp = bsp.Index, Cluster = cluster, Outside = false };
            }
            SpatialBsp? retained = null; if (previous != null) foreach (var b in active) if (b.Index == previous.Bsp) { retained = b; break; }
            retained ??= active.Count > 0 ? active[0] : null;
            if (retained == null) return new Location { Bsp = -1, Cluster = -1, Outside = true };
            return new Location { Bsp = retained.Index, Cluster = Math.Min(previous == null ? 0 : previous.Cluster & 255, retained.ClusterCount - 1), Outside = true };
        }
    }
}
