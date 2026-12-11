// Port of desktop/web/halo3-bsp-collision.js: native compact BSP traversal 2559ac/256424 and surface lookup
// 256cfc/26fa5c, the instance ray inverse 120bbc/120c9c and the instance candidate test 1fcf3c. Same float32
// operation order; JS int32 semantics for the packed node / reference fields.
using System;
using System.Collections.Generic;
using static MCCTheaterViewer.NativeLighting.Nl;

namespace MCCTheaterViewer.NativeLighting
{
    internal sealed class CollisionBsp
    {
        // Bsp3dNodes: plane (16 bits), back / front (sign-extended 24 bits).
        public int[] NodePlane = Array.Empty<int>(), NodeBack = Array.Empty<int>(), NodeFront = Array.Empty<int>();
        public float[] Planes = Array.Empty<float>(); // 4 per plane: I J K Distance (fround)
        public byte[] LeafFlags = Array.Empty<byte>(); public int[] LeafRefCount = Array.Empty<int>(), LeafFirstRef = Array.Empty<int>();
        public int[] RefPlane = Array.Empty<int>(), RefNode = Array.Empty<int>(); // Bsp2dReferences (int16 values)
        public float[] Node2dPlane = Array.Empty<float>(); public int[] Node2dLeft = Array.Empty<int>(), Node2dRight = Array.Empty<int>(); // I J Distance per node
        public int[] SurfacePlane = Array.Empty<int>(), SurfaceFirstEdge = Array.Empty<int>(), SurfaceMaterial = Array.Empty<int>(), SurfaceBreakableSet = Array.Empty<int>(), SurfaceBreakableIndex = Array.Empty<int>(); public byte[] SurfaceFlags = Array.Empty<byte>();
        public int[] Edges = Array.Empty<int>(); // 6 per edge: StartVertex EndVertex ForwardEdge ReverseEdge LeftSurface RightSurface
        public float[] Vertices = Array.Empty<float>(); // 3 per vertex (fround)
        public int NodeCount => NodePlane.Length; public int SurfaceCount => SurfacePlane.Length; public int EdgeCount => Edges.Length / 6;

        public sealed class Builder
        {
            public readonly List<int> NodePlane = new(), NodeBack = new(), NodeFront = new(); public readonly List<float> Planes = new();
            public readonly List<byte> LeafFlags = new(); public readonly List<int> LeafRefCount = new(), LeafFirstRef = new();
            public readonly List<int> RefPlane = new(), RefNode = new(); public readonly List<float> Node2dPlane = new(); public readonly List<int> Node2dLeft = new(), Node2dRight = new();
            public readonly List<int> SurfacePlane = new(), SurfaceFirstEdge = new(), SurfaceMaterial = new(), SurfaceBreakableSet = new(), SurfaceBreakableIndex = new(); public readonly List<byte> SurfaceFlags = new();
            public readonly List<int> Edges = new(); public readonly List<float> Vertices = new();
            public void Node(ulong value) { NodePlane.Add((int)(value & 65535UL)); NodeBack.Add(Sign24((int)((value >> 16) & 16777215UL))); NodeFront.Add(Sign24((int)((value >> 40) & 16777215UL))); }
            static int Sign24(int v) => (v << 8) >> 8;
            public void Plane(double i, double j, double k, double d) { Planes.Add((float)i); Planes.Add((float)j); Planes.Add((float)k); Planes.Add((float)d); }
            public void Leaf(int flags, int refCount, int firstRef) { LeafFlags.Add(unchecked((byte)flags)); LeafRefCount.Add(refCount); LeafFirstRef.Add(firstRef); }
            public void Reference(int plane, int node) { RefPlane.Add(plane); RefNode.Add(node); }
            public void Node2d(double i, double j, double d, int left, int right) { Node2dPlane.Add((float)i); Node2dPlane.Add((float)j); Node2dPlane.Add((float)d); Node2dLeft.Add(left); Node2dRight.Add(right); }
            public void Surface(int plane, int firstEdge, int material, int breakableSet, int breakableIndex, int flags) { SurfacePlane.Add(plane); SurfaceFirstEdge.Add(firstEdge); SurfaceMaterial.Add(material); SurfaceBreakableSet.Add(breakableSet); SurfaceBreakableIndex.Add(breakableIndex); SurfaceFlags.Add(unchecked((byte)flags)); }
            public void Edge(int start, int end, int forward, int reverse, int left, int right) { Edges.Add(start); Edges.Add(end); Edges.Add(forward); Edges.Add(reverse); Edges.Add(left); Edges.Add(right); }
            public void Vertex(double x, double y, double z) { Vertices.Add((float)x); Vertices.Add((float)y); Vertices.Add((float)z); }
            public CollisionBsp Build() => new CollisionBsp
            {
                NodePlane = NodePlane.ToArray(), NodeBack = NodeBack.ToArray(), NodeFront = NodeFront.ToArray(), Planes = Planes.ToArray(), LeafFlags = LeafFlags.ToArray(), LeafRefCount = LeafRefCount.ToArray(), LeafFirstRef = LeafFirstRef.ToArray(),
                RefPlane = RefPlane.ToArray(), RefNode = RefNode.ToArray(), Node2dPlane = Node2dPlane.ToArray(), Node2dLeft = Node2dLeft.ToArray(), Node2dRight = Node2dRight.ToArray(),
                SurfacePlane = SurfacePlane.ToArray(), SurfaceFirstEdge = SurfaceFirstEdge.ToArray(), SurfaceMaterial = SurfaceMaterial.ToArray(), SurfaceBreakableSet = SurfaceBreakableSet.ToArray(), SurfaceBreakableIndex = SurfaceBreakableIndex.ToArray(), SurfaceFlags = SurfaceFlags.ToArray(),
                Edges = Edges.ToArray(), Vertices = Vertices.ToArray(),
            };
        }
    }

    internal sealed class CastResult
    {
        public bool Hit; public float Fraction; public readonly List<int> Leaves = new(); public int OverflowLeaf = -1;
        public int Leaf, Surface, Plane, SurfacePlane; public bool Flipped; public int SurfaceFlags, Material;
        // Scene-level fields (scene query): the BSP / instance that produced the hit.
        public int Bsp = -1, Instance = -1;
    }

    internal static class BspCollision
    {
        static readonly int[][] Axes = { new[] { 2, 1 }, new[] { 1, 2 }, new[] { 0, 2 }, new[] { 2, 0 }, new[] { 1, 0 }, new[] { 0, 1 } };

        static bool PolygonContains(CollisionBsp bsp, int index, int[] order, float[] q)
        {
            int edge = bsp.SurfaceFirstEdge[index], operations = 0, first = edge;
            do
            {
                if (++operations > bsp.EdgeCount) throw new InvalidOperationException("Invalid native polygon edge cycle");
                if (edge < 0 || edge >= bsp.EdgeCount) throw new InvalidOperationException("Invalid native polygon edge");
                int e = edge * 6; bool reverse = bsp.Edges[e + 5] == index;
                int sv = reverse ? bsp.Edges[e + 1] : bsp.Edges[e], ev = reverse ? bsp.Edges[e] : bsp.Edges[e + 1];
                int x = order[0], y = order[1];
                float startX = bsp.Vertices[sv * 3 + x], startY = bsp.Vertices[sv * 3 + y], endX = bsp.Vertices[ev * 3 + x], endY = bsp.Vertices[ev * 3 + y];
                float cross = Sub(Mul(Sub(endY, startY), Sub(q[0], startX)), Mul(Sub(endX, startX), Sub(q[1], startY)));
                if (cross > 0) return false;
                edge = reverse ? bsp.Edges[e + 3] : bsp.Edges[e + 2];
            } while (edge != first);
            return true;
        }

        public static CastResult Cast(CollisionBsp bsp, float[] origin, float[] direction, int flags, float maxFraction)
        {
            var result = new CastResult { Fraction = Max(F(maxFraction), 0f) };
            int previousLeaf = -1, previousType = 0, statePlane = -1, operations = 0;
            float Dot(float[] p, int po, float[] v) => Add(Add(Mul(p[po + 1], v[1]), Mul(p[po], v[0])), Mul(p[po + 2], v[2]));

            int SurfaceAt(int leafIndex, int planeIndex, float t, bool special)
            {
                if (leafIndex < 0 || leafIndex >= bsp.LeafFlags.Length) throw new InvalidOperationException("Invalid native leaf");
                for (int i = bsp.LeafFirstRef[leafIndex], end = i + bsp.LeafRefCount[leafIndex]; i < end; i++)
                {
                    if (i < 0 || i >= bsp.RefPlane.Length) throw new InvalidOperationException("Invalid native 2D reference");
                    int refPlane = bsp.RefPlane[i];
                    if ((refPlane & 32767) != planeIndex) continue;
                    int po = planeIndex * 4; float a0 = Math.Abs(bsp.Planes[po]), a1 = Math.Abs(bsp.Planes[po + 1]), a2 = Math.Abs(bsp.Planes[po + 2]);
                    int axis = a2 >= a1 && a2 >= a0 ? 2 : a1 >= a0 ? 1 : 0;
                    int side = (bsp.Planes[po + axis] > 0 ? 1 : 0) ^ ((int)((uint)refPlane >> 15) & 1);
                    var order = Axes[axis * 2 + side];
                    var point = new[] { Add(Mul(t, direction[0]), origin[0]), Add(Mul(t, direction[1]), origin[1]), Add(Mul(t, direction[2]), origin[2]) };
                    var q = new[] { point[order[0]], point[order[1]] };
                    int node = bsp.RefNode[i];
                    while ((node & 32768) == 0)
                    {
                        if (++operations > 1000000) throw new InvalidOperationException("Invalid cyclic native BSP");
                        int n = node & 32767; if (n >= bsp.Node2dLeft.Length) throw new InvalidOperationException("Invalid native 2D node");
                        float distance = Sub(Add(Mul(q[1], bsp.Node2dPlane[n * 3 + 1]), Mul(q[0], bsp.Node2dPlane[n * 3])), bsp.Node2dPlane[n * 3 + 2]);
                        node = distance >= 0 ? bsp.Node2dRight[n] : bsp.Node2dLeft[n];
                    }
                    int index = node == -1 ? -1 : node & 32767;
                    if (index < 0 || index >= bsp.SurfaceCount) throw new InvalidOperationException("Native 2D leaf has no surface");
                    if (special && !PolygonContains(bsp, index, order, q)) continue;
                    return index;
                }
                return -1;
            }

            bool Visit(int node, float lo, float hi)
            {
                while ((node & 8388608) == 0)
                {
                    if (++operations > 1000000) throw new InvalidOperationException("Invalid cyclic native BSP");
                    int n = node & 8388607; if (n >= bsp.NodeCount) throw new InvalidOperationException("Invalid native 3D node");
                    int plane = bsp.NodePlane[n]; if (plane * 4 + 3 >= bsp.Planes.Length) throw new InvalidOperationException("Invalid native plane");
                    int po = plane * 4;
                    float b = Sub(Dot(bsp.Planes, po, origin), bsp.Planes[po + 3]), slope = Dot(bsp.Planes, po, direction);
                    bool start = Add(Mul(slope, lo), b) >= 0, end = Add(Mul(slope, hi), b) >= 0;
                    if (start == end) { node = start ? bsp.NodeFront[n] : bsp.NodeBack[n]; continue; }
                    float split = -F(b / slope);
                    if (Visit(slope > 0 ? bsp.NodeBack[n] : bsp.NodeFront[n], lo, split)) return true;
                    if (split >= result.Fraction) return false;
                    lo = split; statePlane = plane; node = slope > 0 ? bsp.NodeFront[n] : bsp.NodeBack[n];
                }
                int leaf = node == -1 ? -1 : node & 8388607, type = leaf == -1 ? 3 : (bsp.LeafFlags[leaf] & 1) + 1;
                int selected = -1; bool special = false;
                if ((flags & 1) != 0 && previousType >= 1 && previousType <= 2 && type == 3) selected = previousLeaf;
                else if ((flags & 2) != 0 && previousType == 3 && type >= 1 && type <= 2) selected = leaf;
                else if ((flags & 4) == 0 && previousType == 2 && type == 2) { selected = (flags & 1) != 0 ? previousLeaf : leaf; special = true; }
                if (selected != -1)
                {
                    int index = SurfaceAt(selected, statePlane, lo, special);
                    if (index != -1)
                    {
                        int sf = bsp.SurfaceFlags[index];
                        if (!((sf & 2) != 0 && (flags & 8) != 0) && !((sf & 8) != 0 && (flags & 16) != 0))
                        {
                            result.Hit = true; result.Fraction = lo; result.Leaf = selected; result.Surface = index; result.Plane = statePlane;
                            int sp = bsp.SurfacePlane[index]; result.SurfacePlane = sp & 32767; result.Flipped = (sp & 32768) != 0; result.SurfaceFlags = sf; result.Material = bsp.SurfaceMaterial[index];
                            return true;
                        }
                    }
                }
                if (leaf != -1) { if (result.Leaves.Count <= 255) result.Leaves.Add(leaf); else result.OverflowLeaf = leaf; }
                previousLeaf = leaf; previousType = type; return false;
            }
            Visit(0, 0, Min(1f, result.Fraction));
            return result;
        }

        // 120bbc/120c9c: the instance's 13-float transform (scale, 3x3 rows, translation) applied inversely to a ray.
        public static void InverseRay(double[] transform, float[] origin, float[] direction, out float[] localOrigin, out float[] localDirection)
        {
            var t = new float[13]; for (int i = 0; i < 13; i++) t[i] = (float)transform[i];
            float scale = t[0];
            float reciprocal = scale == 1 ? 1 : F(1.0 / (scale >= 0 ? Max(scale, F(.0001)) : Min(scale, F(-.0001))));
            float[] Convert(float[] input, bool point)
            {
                var v = new float[3]; for (int i = 0; i < 3; i++) v[i] = point ? Sub(input[i], t[10 + i]) : F(input[i]);
                if (scale != 1) for (int i = 0; i < 3; i++) v[i] = Mul(v[i], reciprocal);
                var r = new float[3]; int k = 0;
                foreach (var i in new[] { 1, 4, 7 }) r[k++] = Add(Add(Mul(v[1], t[i + 1]), Mul(v[0], t[i])), Mul(v[2], t[i + 2]));
                return r;
            }
            localOrigin = Convert(origin, true); localDirection = Convert(direction, false);
        }

        public static bool SphereCandidate(float[] origin, float[] direction, double[] center, double radius)
        {
            var delta = new[] { Sub(origin[0], center[0]), Sub(origin[1], center[1]), Sub(origin[2], center[2]) };
            float outside = Sub(Dot3(delta, delta), Mul(radius, radius)); if (outside < 0) return true;
            float approach = Dot3(delta, direction); if (approach >= 0) return false;
            float length = Dot3(direction, direction), discriminant = Sub(Mul(approach, approach), Mul(length, outside)); if (discriminant <= 0) return false;
            float far = Sub(-length, approach); return far < 0 || discriminant > Mul(far, far);
        }

        // 1fcf3c per-instance rejection, sphere test and local BSP ray. Returns null when the instance is not hit.
        public static CastResult? InstanceCandidate(CollisionBsp bsp, CollisionBsp? renderBsp, InstanceDescriptor instance, float[] origin, float[] direction, int collisionFlags, float maxFraction, int queryFlags)
        {
            if ((instance.Flags & 2) != 0 || ((queryFlags & 1024) != 0 && (instance.Flags & 4) != 0) || bsp.SurfaceCount == 0) return null;
            if (!SphereCandidate(origin, direction, instance.Center, instance.Radius)) return null;
            var target = (queryFlags & 16) != 0 && renderBsp != null ? renderBsp : bsp;
            InverseRay(instance.Transform, origin, direction, out var lo, out var ld);
            var result = Cast(target, lo, ld, collisionFlags, maxFraction);
            if (!result.Hit) return null;
            result.Instance = instance.Index;
            return result;
        }
    }

    internal sealed class InstanceDescriptor
    {
        public int Index, Flags; public double[] Transform = new double[13]; public double[] Center = new double[3]; public double Radius;
        public int DefinitionIndex; public int LightmappingPolicy, LightmapTexcoordBlockIndex, MeshIndex, CompressionIndex;
    }
}
