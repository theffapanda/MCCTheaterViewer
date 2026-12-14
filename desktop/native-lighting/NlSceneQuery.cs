// Ports of desktop/web/halo3-scene-query.js (1fd748 static scene stages: world BSP, cluster MOPP instances),
// halo3-instance-query.js (260b20/260cb8 cluster MOPP -> instance collision), halo3-surface-assets.js (world
// collision surface -> render triangle -> lightmap probe + material ambient) and halo3-instance-surface.js (228cd0
// instance branch, the eldo-like render-triangle walk). The data model is filled by NlSceneResources.
using System;
using System.Collections.Generic;
using static MCCTheaterViewer.NativeLighting.Nl;

namespace MCCTheaterViewer.NativeLighting
{
    internal sealed class RenderBuffer { public int Index, Count, Stride; public string Format = ""; public string File = ""; public int Bytes; public byte[]? Data; }
    internal sealed class MeshPart { public int MaterialIndex, FirstIndex, IndexCount; }
    internal sealed class MeshDef { public int[] VertexBufferIndices = Array.Empty<int>(), IndexBufferIndices = Array.Empty<int>(); public MeshPart[] Parts = Array.Empty<MeshPart>(); }
    internal sealed class InstanceGeometryDef
    {
        public CollisionBsp Collision = new(); public CollisionBsp? RenderBsp; public int MeshIndex, CompressionIndex;
        public int[] SurfacePlaneFirst = Array.Empty<int>(), SurfacePlaneCount = Array.Empty<int>(); public int[] MappingTriangle = Array.Empty<int>(), MappingCluster = Array.Empty<int>();
    }
    internal sealed class InstanceLightmap { public int LightmapBitmapsImageIndex = -1, StaticPerVertexLightingIndex = -1, InstancedGeometryLightProbesIndex = -1; }
    internal sealed class HalfProbe { public int[] DirectionHalf = new int[3], IntensityHalf = new int[3]; public int[][] ShHalf = new int[3][]; }
    internal sealed class SceneryLightProbe { public uint UniqueId; public int OriginBsp, ObjectType, Source; public HalfProbe Probe = new(); }
    internal sealed class TextureConstant { public int BitmapId = -1, BitmapIndex, TransformConstantIndex, OverlayInteger; }
    internal sealed class ShaderProperty
    {
        public int[] QueryableProperties = Array.Empty<int>(); public TextureConstant[] TextureConstants = Array.Empty<TextureConstant>(); public double[][] RealConstants = Array.Empty<double[]>();
        public MaterialAnimationFunction[] Functions = Array.Empty<MaterialAnimationFunction>(); public int[] FunctionInputValue = Array.Empty<int>(), FunctionRangeValue = Array.Empty<int>();
    }
    internal sealed class RenderMaterial { public bool HasData; public ShaderProperty? Property; }
    internal sealed class LightmapImages { public Bc3Array Coefficients = new(), Intensity = new(); }

    internal sealed class BspEntry
    {
        public int Index; public double[][] Bounds = new double[3][]; public CollisionBsp World = new(); public int SeamCount;
        public int[] LeafCluster = Array.Empty<int>(); public List<MoppCode>[] ClusterMopps = Array.Empty<List<MoppCode>>(); public int[] ClusterMesh = Array.Empty<int>(); public List<ClusterCubemap>[] ClusterCubemaps = Array.Empty<List<ClusterCubemap>>();
        public InstanceDescriptor[] Instances = Array.Empty<InstanceDescriptor>(); public InstanceGeometryDef[] InstanceGeometry = Array.Empty<InstanceGeometryDef>();
        public int[] WorldSurfaceFirst = Array.Empty<int>(), WorldSurfaceCount = Array.Empty<int>(), WorldMappingTriangle = Array.Empty<int>(), WorldMappingCluster = Array.Empty<int>();
        public MeshDef[] Meshes = Array.Empty<MeshDef>(); public double[][][] Compression = Array.Empty<double[][]>(); public double[] CoefficientsMapScale = Array.Empty<double>();
        public int[] ClusterLightmapImage = Array.Empty<int>(); public InstanceLightmap[] InstanceLightmaps = Array.Empty<InstanceLightmap>(); public int[] PerPixelVertexBuffer = Array.Empty<int>(), PerVertexVertexBuffer = Array.Empty<int>();
        public HalfProbe[] InstanceLightProbes = Array.Empty<HalfProbe>(); public SceneryLightProbe[] SceneryLightProbes = Array.Empty<SceneryLightProbe>();
        public RenderBuffer[] Vertices = Array.Empty<RenderBuffer>(), Indices = Array.Empty<RenderBuffer>();
        public Dictionary<int, LightmapImages> Images = new(); public Dictionary<int, RenderMaterial> Materials = new();
        public Func<string, byte[]> ReadBinary = _ => throw new InvalidOperationException("No reader");
        public byte[] Bytes(RenderBuffer b) { if (b.Data == null) { var v = ReadBinary(b.File); if (v.Length != b.Bytes) throw new InvalidOperationException("Original render buffer bytes required"); b.Data = v; } return b.Data; }
    }

    internal sealed class LightingHit { public bool Hit; public int Bsp = -1, Instance = -1, Surface = -1; public float Fraction; public float[] Point = new float[3]; }
    internal sealed class LightingResult { public LightingHit Query = new(); public Probe? Lighting; public SurfaceSample? Surface; public int Status; public int Material = -1; }

    internal sealed class SceneQuery
    {
        readonly List<BspEntry> entries; readonly MaterialSamplingContext materials; bool eldoLike;
        // The map's object-lighting route arrives with the first packet, after the resources have loaded.
        public bool EldoLike { set => eldoLike = value; }
        public SceneQuery(List<BspEntry> entries, MaterialSamplingContext materials, bool eldoLikeObjectLighting) { this.entries = entries; this.materials = materials; eldoLike = eldoLikeObjectLighting; entries.Sort((a, b) => a.Index.CompareTo(b.Index)); }
        public int ActiveMask { get { int m = 0; foreach (var e in entries) m |= 1 << e.Index; return m; } }

        static void IntersectBounds(double[][] bounds, float[] origin, float[] direction, out bool hit, out float lower)
        {
            lower = 0; float upper = F(1); hit = true;
            for (int i = 0; i < 3; i++)
            {
                float d = F(direction[i]), p = F(origin[i]), lo = F(bounds[i][0]), hi = F(bounds[i][1]);
                if (Math.Abs(d) < F(.0001)) { if (lo > p || p > hi) hit = false; }
                else { float inverse = F(1.0 / d), a = Mul(Sub(lo, p), inverse), b = Mul(Sub(hi, p), inverse); lower = Max(d > 0 ? a : b, lower); upper = Min(d > 0 ? b : a, upper); if (lower > upper) hit = false; }
                if (!hit) break;
            }
        }

        // castStatic with the viewer's fixed controls: queryFlags 0x4819 (world hit, cluster stage, render BSP for instances).
        public LightingHit CastStatic(float[] origin, float[] direction, int queryFlags, out List<int> traversedLeaves, out int traversedBsp)
        {
            int flags = queryFlags; if ((flags & 0x1800) == 0) flags |= 0x1800; int collisionFlags = (flags >> 11) & 63; bool anyHit = (flags & 0x10000) != 0;
            var candidates = new List<(BspEntry entry, float fraction)>();
            foreach (var entry in entries) { IntersectBounds(entry.Bounds, origin, direction, out bool h, out float lower); if (h) candidates.Add((entry, lower)); }
            candidates.Sort((a, b) => a.fraction.CompareTo(b.fraction));
            for (int i = 1; i < candidates.Count; i++) if (candidates[i - 1].fraction == candidates[i].fraction) throw new InvalidOperationException("Native qsort tie ordering requires a recovered multi-BSP binding");
            var traversed = new List<(int bsp, CastResult result)>(); CastResult? hit = null; float worldMaximum = 1;
            foreach (var (entry, entryFraction) in candidates)
            {
                if (hit != null && anyHit) break; if (worldMaximum < entryFraction) continue;
                var result = BspCollision.Cast(entry.World, origin, direction, collisionFlags, F(3.4028234663852886e38)); traversed.Add((entry.Index, result));
                if (result.Hit) { if ((flags & 1) != 0 && (hit?.Fraction ?? 1) > result.Fraction) { result.Bsp = entry.Index; result.Instance = -1; hit = result; } if (worldMaximum > result.Fraction && result.Leaves.Count > 0) worldMaximum = result.Fraction; }
            }
            if ((flags & 0x20002) != 0) throw new InvalidOperationException("Native outside-world or post-hit relocation route requires additional runtime binding");
            traversedLeaves = new List<int>(); traversedBsp = -1;
            if ((flags & 8) != 0) foreach (var (entry, entryFraction) in candidates)
            {
                if (hit != null && anyHit) break; if (worldMaximum < entryFraction) continue;
                CastResult? traversal = null; foreach (var t in traversed) if (t.bsp == entry.Index) { traversal = t.result; break; }
                if (traversal == null) continue;
                if (entry.SeamCount > 0) throw new InvalidOperationException("Native seam traversal requires active seam runtime data");
                traversedLeaves = traversal.Leaves; traversedBsp = entry.Index;
                var seenClusters = new HashSet<int>(); var seenInstances = new HashSet<uint>();
                foreach (var leaf in traversal.Leaves)
                {
                    if (leaf < 0 || leaf >= entry.LeafCluster.Length) throw new InvalidOperationException("Authored leaf-to-cluster entry missing");
                    int cluster = entry.LeafCluster[leaf]; if (!seenClusters.Add(cluster)) continue;
                    var clusterHit = CastCluster(entry, cluster, origin, direction, collisionFlags, hit?.Fraction ?? 1, flags, seenInstances);
                    if (clusterHit != null) { clusterHit.Bsp = entry.Index; hit = clusterHit; if (anyHit) break; }
                }
            }
            var point = new[] { Add(origin[0], Mul(direction[0], hit?.Fraction ?? 1)), Add(origin[1], Mul(direction[1], hit?.Fraction ?? 1)), Add(origin[2], Mul(direction[2], hit?.Fraction ?? 1)) };
            return new LightingHit { Hit = hit != null, Bsp = hit?.Bsp ?? -1, Instance = hit?.Instance ?? -1, Surface = hit?.Surface ?? -1, Fraction = hit?.Fraction ?? 1, Point = point };
        }

        CastResult? CastCluster(BspEntry entry, int clusterIndex, float[] origin, float[] direction, int collisionFlags, float maxFraction, int queryFlags, HashSet<uint> seenInstances)
        {
            if (clusterIndex < 0 || clusterIndex >= entry.ClusterMopps.Length) throw new InvalidOperationException("Native cluster missing");
            var codes = entry.ClusterMopps[clusterIndex];
            if (codes.Count == 0) return null;
            if (codes.Count != 1) throw new InvalidOperationException("Native multi-code cluster shape binding unresolved");
            CastResult? hit = null; float maximum = F(maxFraction);
            var end = new[] { F(F(origin[0]) + F(direction[0])), F(F(origin[1]) + F(direction[1])), F(F(origin[2]) + F(direction[2])) };
            MoppRay.Enumerate(codes[0], origin, end, maximum, (index, fraction) =>
            {
                if (!seenInstances.Add(index)) return fraction;
                if (index >= (uint)entry.Instances.Length) throw new InvalidOperationException("Native MOPP instance key has no authored placement");
                var descriptor = entry.Instances[(int)index];
                if (descriptor.DefinitionIndex < 0 || descriptor.DefinitionIndex >= entry.InstanceGeometry.Length) throw new InvalidOperationException("Native instance collision definition missing");
                var geometry = entry.InstanceGeometry[descriptor.DefinitionIndex];
                var next = BspCollision.InstanceCandidate(geometry.Collision, geometry.RenderBsp, descriptor, origin, direction, collisionFlags, maximum, queryFlags);
                if (next != null) { hit = next; maximum = next.Fraction; return (queryFlags & 0x10000) != 0 ? 0 : Min(fraction, maximum); }
                return fraction;
            });
            return hit;
        }

        public LightingResult SampleStaticLighting(float[] origin, float[] direction, float ambientStrength, bool ambientReplace)
        {
            // 2289e4: query flag 0x10 (an instance's render BSP in place of its collision BSP) only when the eldo-like bit is clear.
            var query = CastStatic(origin, direction, eldoLike ? 0x4809 : 0x4819, out _, out _);
            var result = new LightingResult { Query = query };
            if (!query.Hit) return result;
            BspEntry? entry = null; foreach (var e in entries) if (e.Index == query.Bsp) { entry = e; break; }
            if (entry == null) throw new InvalidOperationException("Original world and instance lighting resource bindings required");
            if (query.Instance == -1) SampleWorldLighting(entry, query.Surface, query.Point, ambientStrength, ambientReplace, result);
            else SampleInstanceLighting(entry, query.Instance, query.Surface, query.Point, ambientStrength, ambientReplace, result);
            return result;
        }

        // ---- world surfaces (halo3-surface-assets.js) ----
        Triangle? WorldTriangle(BspEntry entry, int mapping)
        {
            int cluster = entry.WorldMappingCluster[mapping]; if (cluster < 0 || cluster >= entry.ClusterMesh.Length) throw new IndexOutOfRangeException("Authored surface cluster missing");
            int meshIndex = entry.ClusterMesh[cluster]; if (meshIndex < 0 || meshIndex >= entry.Meshes.Length) throw new IndexOutOfRangeException("Authored cluster render mesh missing");
            var mesh = entry.Meshes[meshIndex]; int vi = mesh.VertexBufferIndices[0]; if (vi == -1) return null;
            var vertex = vi < entry.Vertices.Length ? entry.Vertices[vi] : null; int ii = mesh.IndexBufferIndices[0]; var index = ii >= 0 && ii < entry.Indices.Length ? entry.Indices[ii] : null;
            if (vertex == null || index == null || vertex.Stride != 44 || vertex.Format != "World") throw new InvalidOperationException("Native world float44 buffer binding required");
            var v = entry.Bytes(vertex); var b = entry.Bytes(index); if (b.Length % 2 != 0) throw new InvalidOperationException("Native uint16 index buffer alignment required");
            return SurfaceQuery.ReadTriangle(v, b, entry.WorldMappingTriangle[mapping], false, null);
        }
        SelectedTriangle? SelectWorld(BspEntry entry, int surface, float[] point)
        {
            if (surface < 0 || surface >= entry.WorldSurfaceFirst.Length) throw new IndexOutOfRangeException("Authored collision surface missing");
            int first = entry.WorldSurfaceFirst[surface], count = entry.WorldSurfaceCount[surface];
            if (first < 0 || count < 0 || first + count > entry.WorldMappingTriangle.Length) throw new IndexOutOfRangeException("Authored surface mapping range invalid");
            var selected = SurfaceQuery.SelectMappedTriangle(point, count, i => WorldTriangle(entry, first + i));
            if (selected != null) { selected.MappingIndex += first; selected.ClusterIndex = entry.WorldMappingCluster[selected.MappingIndex]; selected.TriangleIndex = entry.WorldMappingTriangle[selected.MappingIndex]; }
            return selected;
        }
        int WorldMaterial(BspEntry entry, int surface)
        {
            int first = entry.WorldSurfaceFirst[surface], count = entry.WorldSurfaceCount[surface];
            for (int i = 0; i < count; i++)
            {
                int mapping = first + i; var mesh = entry.Meshes[entry.ClusterMesh[entry.WorldMappingCluster[mapping]]]; int triangle = entry.WorldMappingTriangle[mapping];
                foreach (var part in mesh.Parts) if (triangle >= part.FirstIndex && triangle < part.FirstIndex + part.IndexCount && part.MaterialIndex != -1) return part.MaterialIndex;
            }
            return -1;
        }
        void SampleWorldLighting(BspEntry entry, int surface, float[] point, float strength, bool replace, LightingResult result)
        {
            var selected = SelectWorld(entry, surface, point); if (selected == null) return;
            int cluster = selected.ClusterIndex; var mesh = entry.Meshes[entry.ClusterMesh[cluster]]; int uvIndex = mesh.VertexBufferIndices[1];
            int[][]? lightmapUvs = null;
            if (uvIndex != -1)
            {
                var buffer = uvIndex < entry.Vertices.Length ? entry.Vertices[uvIndex] : null; if (buffer == null || buffer.Stride != 4 || buffer.Format != "StaticPerPixel") throw new InvalidOperationException("Original native lightmap UV stream required");
                var data = entry.Bytes(buffer); lightmapUvs = new int[3][]; for (int k = 0; k < 3; k++) { int index = selected.Triangle.Indices[k]; lightmapUvs[k] = new[] { (int)BitConverter.ToUInt16(data, index * 4), (int)BitConverter.ToUInt16(data, index * 4 + 2) }; }
            }
            var sample = Probes.InterpolateSurface(selected.Triangle, lightmapUvs, null, null, selected.U, selected.V)!;
            result.Surface = sample;
            int imageIndex = entry.ClusterLightmapImage[cluster];
            if (lightmapUvs == null || !entry.Images.TryGetValue(imageIndex, out var images)) throw new InvalidOperationException("Native selected lightmap image resources required");
            var probe = LightmapSampling.SampleProbe(images.Coefficients, images.Intensity, entry.CoefficientsMapScale, sample.LightmapUv, out _, out _);
            probe.Route = "world-surface";
            if (!(probe.Sh[0][0] > 0) || !(probe.Sh[1][0] > 0) || !(probe.Sh[2][0] > 0)) { result.Status = 3; result.Lighting = new Probe { Resolved = false, Status = 3 }; return; }
            int material = WorldMaterial(entry, surface); var ambient = materials.Ambient(entry, material, sample.Uv);
            Probes.ApplySurfaceAmbient(probe, sample.Normal, ambient, strength, replace);
            result.Lighting = probe; result.Material = material;
        }

        // ---- instance surfaces (halo3-instance-surface.js) ----
        static float? NearTriangle(float[] p, float[] a, float[] b, float[] c)
        {
            var q = new[] { Sub(p[0], a[0]), Sub(p[1], a[1]), Sub(p[2], a[2]) }; var v = new[] { Sub(b[0], a[0]), Sub(b[1], a[1]), Sub(b[2], a[2]) }; var w = new[] { Sub(c[0], a[0]), Sub(c[1], a[1]), Sub(c[2], a[2]) };
            var n = new[] { Sub(Mul(w[2], v[1]), Mul(w[1], v[2])), Sub(Mul(w[0], v[2]), Mul(w[2], v[0])), Sub(Mul(w[1], v[0]), Mul(v[1], w[0])) };
            float length = Sqrt(Add(Add(Mul(n[0], n[0]), Mul(n[1], n[1])), Mul(n[2], n[2]))); if (!(F(.0001) > Math.Abs(length))) { float inverse = F(1.0 / length); for (int i = 0; i < 3; i++) n[i] = Mul(n[i], inverse); }
            float distance = Math.Abs(Add(Add(Mul(q[1], n[1]), Mul(q[0], n[0])), Mul(q[2], n[2]))); if (distance > F(.1)) return null;
            float first = Add(Add(Mul(Sub(Mul(v[0], n[2]), Mul(v[2], n[0])), q[1]), Mul(Sub(Mul(v[2], n[1]), Mul(v[1], n[2])), q[0])), Mul(Sub(Mul(v[1], n[0]), Mul(v[0], n[1])), q[2])); if (0 > first) return null;
            float second = Add(Add(Mul(Sub(Mul(w[1], n[2]), Mul(w[2], n[1])), q[0]), Mul(Sub(Mul(w[2], n[0]), Mul(w[0], n[2])), q[1])), Mul(Sub(Mul(w[0], n[1]), Mul(w[1], n[0])), q[2])); if (0 > second) return null;
            var e = new[] { Sub(c[0], b[0]), Sub(c[1], b[1]), Sub(c[2], b[2]) }; var r = new[] { Sub(p[0], b[0]), Sub(p[1], b[1]), Sub(p[2], b[2]) };
            float third = Add(Add(Mul(Sub(Mul(e[0], n[2]), Mul(e[2], n[0])), r[1]), Mul(Sub(Mul(e[2], n[1]), Mul(e[1], n[2])), r[0])), Mul(Sub(Mul(e[1], n[0]), Mul(e[0], n[1])), r[2])); if (0 > third) return null;
            return distance;
        }
        sealed class Bound { public InstanceDescriptor Placement = null!; public InstanceGeometryDef Geometry = null!; public MeshDef Mesh = null!; public double[][] Bounds = null!; }
        Bound Binding(BspEntry entry, int instance)
        {
            if (instance < 0 || instance >= entry.Instances.Length) throw new InvalidOperationException("Authored instance placement/definition required");
            var placement = entry.Instances[instance]; if (placement.DefinitionIndex < 0 || placement.DefinitionIndex >= entry.InstanceGeometry.Length) throw new InvalidOperationException("Authored instance placement/definition required");
            var geometry = entry.InstanceGeometry[placement.DefinitionIndex];
            if (geometry.MeshIndex < 0 || geometry.MeshIndex >= entry.Meshes.Length || geometry.CompressionIndex < 0 || geometry.CompressionIndex >= entry.Compression.Length) throw new InvalidOperationException("Authored instance render mesh/compression required");
            return new Bound { Placement = placement, Geometry = geometry, Mesh = entry.Meshes[geometry.MeshIndex], Bounds = entry.Compression[geometry.CompressionIndex] };
        }
        Triangle InstanceTriangle(BspEntry entry, Bound bound, int triangleIndex)
        {
            int vi = bound.Mesh.VertexBufferIndices[0], ii = bound.Mesh.IndexBufferIndices[0];
            var vertex = vi >= 0 && vi < entry.Vertices.Length ? entry.Vertices[vi] : null; var index = ii >= 0 && ii < entry.Indices.Length ? entry.Indices[ii] : null;
            if (vertex == null || index == null || vertex.Stride != 36 || vertex.Format != "Rigid") throw new InvalidOperationException("Original instance rigid36 buffers required");
            return SurfaceQuery.ReadTriangle(entry.Bytes(vertex), entry.Bytes(index), triangleIndex, true, bound.Bounds);
        }
        // 2292d6..2293e8 eldo-like route: walk the mesh parts' render triangles.
        SelectedTriangle? SelectRenderTriangle(BspEntry entry, Bound bound, float[] point)
        {
            int vi = bound.Mesh.VertexBufferIndices[0], ii = bound.Mesh.IndexBufferIndices[0]; if (!(vi >= 0 && vi < 65535 && ii >= 0 && ii < 65535)) return null;
            var vertex = vi < entry.Vertices.Length ? entry.Vertices[vi] : null; var index = ii < entry.Indices.Length ? entry.Indices[ii] : null;
            if (vertex == null || index == null || vertex.Stride != 36 || vertex.Format != "Rigid") throw new InvalidOperationException("Original instance rigid36 buffers required");
            var vb = entry.Bytes(vertex); var ib = entry.Bytes(index); int indexCount = ib.Length / 2; float tolerance = F(.1), normalScale = F(1.0 / 32767), minimumZ = F(.7);
            var decoded = new[] { new float[3], new float[3], new float[3] }; var vertexAt = new int[3]; int chosen = -1; float u = 0, v = 0;
            foreach (var part in bound.Mesh.Parts)
            {
                int first = part.FirstIndex, end = first + part.IndexCount; bool done = false;
                for (int t = first; t < end; t += 3)
                {
                    if (t + 2 >= indexCount) throw new InvalidOperationException("Native render triangle outside resource");
                    for (int k = 0; k < 3; k++) { vertexAt[k] = BitConverter.ToUInt16(ib, (t + k) * 2) * 36; if (vertexAt[k] + 36 > vb.Length) throw new InvalidOperationException("Native triangle vertex outside resource"); }
                    bool rejected = false;
                    for (int axis = 0; axis < 3 && !rejected; axis++)
                    {
                        double lower = bound.Bounds[axis][0]; float span = Sub(bound.Bounds[axis][1], lower), p = F(point[axis]); bool above = true, below = true;
                        for (int k = 0; k < 3; k++) { float value = Add(Mul(span, F(BitConverter.ToUInt16(vb, vertexAt[k] + axis * 2) / 65535.0)), lower); decoded[k][axis] = value; if (!(p > Add(value, tolerance))) above = false; if (!(Sub(value, tolerance) > p)) below = false; }
                        if (above || below) rejected = true;
                    }
                    if (rejected) continue;
                    bool lowNormal = false; for (int k = 0; k < 3; k++) if (minimumZ > Max(-1f, Mul(BitConverter.ToInt16(vb, vertexAt[k] + 16), normalScale))) { lowNormal = true; break; }
                    if (lowNormal) continue;
                    var distance = NearTriangle(point, decoded[0], decoded[1], decoded[2]); if (distance == null) continue;
                    SurfaceQuery.TriangleWeights(point, decoded, out _, out float wu, out float wv); if (wu == 0 && wv == 0) continue;
                    chosen = t; u = wu; v = wv; if (F(.001) > distance.Value) { done = true; break; }
                }
                if (done) break;
            }
            return chosen == -1 ? null : new SelectedTriangle { Triangle = InstanceTriangle(entry, bound, chosen + 2), TriangleIndex = chosen + 2, U = u, V = v };
        }
        SelectedTriangle? SelectInstance(BspEntry entry, Bound bound, int surface, float[] point)
        {
            BspCollision.InverseRay(bound.Placement.Transform, point, new float[3], out var localPoint, out _);
            if (eldoLike) return SelectRenderTriangle(entry, bound, localPoint);
            if (bound.Geometry.SurfacePlaneFirst.Length == 0) return null;
            if (surface < 0 || surface >= bound.Geometry.SurfacePlaneFirst.Length) throw new InvalidOperationException("Authored instance collision surface mapping required");
            int first = bound.Geometry.SurfacePlaneFirst[surface], count = bound.Geometry.SurfacePlaneCount[surface];
            var selected = SurfaceQuery.SelectMappedTriangle(localPoint, count, i => InstanceTriangle(entry, bound, bound.Geometry.MappingTriangle[first + i]));
            if (selected != null) { selected.MappingIndex += first; selected.TriangleIndex = bound.Geometry.MappingTriangle[selected.MappingIndex]; }
            return selected;
        }
        int InstanceMaterial(Bound bound, int surface)
        {
            if (eldoLike) return -1;
            var geometry = bound.Geometry; if (surface < 0 || surface >= geometry.SurfacePlaneFirst.Length) throw new InvalidOperationException("Authored instance material mapping required");
            int first = geometry.SurfacePlaneFirst[surface], count = geometry.SurfacePlaneCount[surface];
            for (int i = 0; i < count; i++) { int triangle = geometry.MappingTriangle[first + i]; foreach (var part in bound.Mesh.Parts) if (triangle >= part.FirstIndex && triangle < part.FirstIndex + part.IndexCount && part.MaterialIndex != -1) return part.MaterialIndex; }
            return -1;
        }
        void SampleInstanceLighting(BspEntry entry, int instance, int surface, float[] point, float strength, bool replace, LightingResult result)
        {
            var bound = Binding(entry, instance); if (instance >= entry.InstanceLightmaps.Length) throw new InvalidOperationException("Original instance lightmap record required");
            var record = entry.InstanceLightmaps[instance];
            var selected = SelectInstance(entry, bound, surface, point); if (selected == null) return;
            int[][]? lightmapUvs = null; byte[]? lightingData = null; int[]? lightingOffsets = null; float[][]? fixedSh = null; string route = "none"; int policy = bound.Placement.LightmappingPolicy;
            if (policy == 0 || policy == 3)
            {
                int block = bound.Placement.LightmapTexcoordBlockIndex; if (block < 0 || block >= entry.PerPixelVertexBuffer.Length || entry.PerPixelVertexBuffer[block] == -1) return;
                int bi = entry.PerPixelVertexBuffer[block]; var buffer = bi < entry.Vertices.Length ? entry.Vertices[bi] : null; if (buffer == null || buffer.Stride != 4 || buffer.Format != "StaticPerPixel") throw new InvalidOperationException("Original instance lightmap UV stream required");
                var data = entry.Bytes(buffer); lightmapUvs = new int[3][]; for (int k = 0; k < 3; k++) { int i = selected.Triangle.Indices[k]; lightmapUvs[k] = new[] { (int)BitConverter.ToUInt16(data, i * 4), (int)BitConverter.ToUInt16(data, i * 4 + 2) }; }
                route = "lightmap";
            }
            else if (policy == 1)
            {
                if (record.StaticPerVertexLightingIndex == -1) return;
                int si = record.StaticPerVertexLightingIndex; int bi = si < entry.PerVertexVertexBuffer.Length ? entry.PerVertexVertexBuffer[si] : -1; var buffer = bi >= 0 && bi < entry.Vertices.Length ? entry.Vertices[bi] : null;
                if (buffer == null || buffer.Stride != 20 || buffer.Format != "StaticPerVertex") throw new InvalidOperationException("Original instance CPU lighting stream required");
                lightingData = entry.Bytes(buffer); lightingOffsets = new int[3]; for (int k = 0; k < 3; k++) lightingOffsets[k] = selected.Triangle.Indices[k] * 20; route = "per-vertex";
            }
            else if (policy == 2)
            {
                if (record.InstancedGeometryLightProbesIndex == -1) return;
                int pi = record.InstancedGeometryLightProbesIndex; if (pi < 0 || pi >= entry.InstanceLightProbes.Length) throw new InvalidOperationException("Original instance fixed SH probe required");
                var p = entry.InstanceLightProbes[pi]; fixedSh = Probes.DecodeFixedProbe(p.DirectionHalf, p.IntensityHalf, p.ShHalf).Sh; route = "fixed-sh";
            }
            else return;
            var sample = Probes.InterpolateSurface(selected.Triangle, lightmapUvs, lightingData, lightingOffsets, selected.U, selected.V); if (sample == null) return;
            result.Surface = sample;
            Probe probe;
            if (route == "per-vertex") probe = Probes.ExpandSurfaceLighting(sample.LightingIntensity, sample.LightingCoefficients);
            else if (route == "fixed-sh") probe = Probes.ExpandFullSh(fixedSh!);
            else
            {
                if (!entry.Images.TryGetValue(record.LightmapBitmapsImageIndex, out var images)) throw new InvalidOperationException("Original selected instance lightmap arrays required");
                probe = LightmapSampling.SampleProbe(images.Coefficients, images.Intensity, entry.CoefficientsMapScale, sample.LightmapUv, out _, out _);
                if (!(probe.Sh[0][0] > 0) || !(probe.Sh[1][0] > 0) || !(probe.Sh[2][0] > 0)) { result.Status = 3; result.Lighting = new Probe { Resolved = false, Status = 3 }; return; }
            }
            probe.Route = "instance-surface";
            int material = InstanceMaterial(bound, surface); var ambient = materials.Ambient(entry, material, sample.Uv);
            Probes.ApplySurfaceAmbient(probe, sample.Normal, ambient, strength, replace);
            result.Lighting = probe; result.Material = material;
        }
    }

    // halo3-material-sampling.js create(): the surface material's ambient colour from its queryable textures.
    internal sealed class MaterialSamplingContext
    {
        readonly Dictionary<int, List<MaterialTextureRecord>> records = new(); readonly Dictionary<string, MaterialTexture> loaded = new(); readonly Func<string, byte[]> readBinary; readonly FunctionTables tables;
        public double GameTick;
        public MaterialSamplingContext(List<MaterialTextureRecord> textures, Func<string, byte[]> readBinary, FunctionTables tables)
        {
            this.readBinary = readBinary; this.tables = tables;
            foreach (var t in textures) { if (!records.TryGetValue(t.TagId, out var list)) records[t.TagId] = list = new List<MaterialTextureRecord>(); while (list.Count <= t.Submap) list.Add(null!); list[t.Submap] = t; }
        }
        double[] TransformOf(ShaderProperty property, TextureConstant t)
        {
            if ((t.TransformConstantIndex & 255) == 255) return new double[] { 1, 1, 0, 0 };
            var b = property.RealConstants[t.TransformConstantIndex]; int overlay = t.OverlayInteger, count = (int)((uint)overlay >> 10); if (count == 0) return b;
            int first = overlay & 1023; var transform = new[] { b[0], b[1], b[2], b[3] };
            for (int i = first; i < first + count; i++)
            {
                if (i >= property.Functions.Length) throw new InvalidOperationException("Unsupported native texture query overlay");
                var fn = property.Functions[i]; if (property.FunctionInputValue[i] != 0 || property.FunctionRangeValue[i] != 0 || fn.Type < 2 || fn.Type > 6) throw new InvalidOperationException("Unsupported native texture query overlay");
                float y = NativeFunctions.DefinitionCurve(tables, fn.Data, NativeFunctions.RenderMethodTimeInput(fn.Data, fn.Period, GameTick / 60), 0);
                NativeFunctions.RouteRenderMethodAnimation(transform, fn.Type, fn.Type == 1 ? NativeFunctions.DefinitionColor(fn.Data, y) : new[] { NativeFunctions.DefinitionScalar(fn.Data, y) });
            }
            return transform;
        }
        float[]? Query(ShaderProperty property, int index, float[] uv, int mip)
        {
            int qi = property.QueryableProperties[index]; if (qi == -1) return null;
            if (qi < 0 || qi >= property.TextureConstants.Length) throw new InvalidOperationException("Authored material query texture missing");
            var t = property.TextureConstants[qi]; if (t.BitmapId == -1) return null;
            var transform = TransformOf(property, t);
            var transformed = new[] { Add(Mul(uv[0], transform[0]), transform[2]), Add(Mul(uv[1], transform[1]), transform[3]) };
            if (!records.TryGetValue(t.BitmapId, out var images) || images.Count == 0) throw new InvalidOperationException("Original query texture resource missing");
            var record = images[Math.Max(0, Math.Min(images.Count - 1, t.BitmapIndex))]; if (record == null) throw new InvalidOperationException("Original query texture submap missing");
            if (!loaded.TryGetValue(record.File, out var texture)) loaded[record.File] = texture = MaterialSampling.ReadDds(readBinary(record.File), record);
            return MaterialSampling.Sample(texture, transformed, mip, false);
        }
        public float[] Ambient(BspEntry entry, int materialIndex, float[] uv)
        {
            if (materialIndex == -1) return new float[3];
            if (!entry.Materials.TryGetValue(materialIndex, out var material)) throw new InvalidOperationException("Authored surface material missing");
            if (!material.HasData || material.Property == null) return new float[3];
            var property = material.Property; var control = Query(property, 0, uv, 3);
            if (control != null)
            {
                float sum = 0; var color = new float[3];
                foreach (var (index, channel) in new[] { (1, 1), (2, 2), (3, 3), (5, 0) })
                    if (control[channel] > 0) { var value = Query(property, index, uv, 0); if (value != null) { sum = Add(sum, control[channel]); for (int i = 0; i < 3; i++) color[i] = Add(color[i], Mul(value[i + 1], control[channel])); } }
                float inverse = Div(1, Max(sum, F(.0001))); for (int i = 0; i < 3; i++) color[i] = Mul(color[i], inverse); return color;
            }
            var q = Query(property, 1, uv, 0); var c = q != null ? new[] { q[1], q[2], q[3] } : new float[] { 1, 1, 1 };
            int ri = property.QueryableProperties[4]; if (ri != -1) for (int i = 0; i < 3; i++) c[i] = Mul(c[i], property.RealConstants[ri][i]);
            return c;
        }
    }
}
