// The scene cache's object-lighting query resources for the host (the browser's halo3-playback-probes.js create()):
// query-manifest.json and its BSP files, the lightmap DXT arrays, the material query textures, the object bindings and
// scene.json's lightingSpatial / reflections / atmosphere.minimumLuminance. Large JSON files (the collision BSP is
// ~90 MB on Cyberdyne) are streamed with Newtonsoft's reader; only the needed blocks are materialized.
using System;
using System.Collections.Generic;
using System.IO;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace MCCTheaterViewer.NativeLighting
{
    internal sealed class ObjectDefinition
    {
        public int TagId; public string Tag = ""; public double BoundingRadius, OffsetX, OffsetY, OffsetZ; public int ObjectType;
        public Dictionary<string, ObjectFunctionDefinition>? Functions; public int ChangeColorCount = -1; public float[][]? AuthoredChangeColors; public List<string> AuthoredUnresolved = new();
    }
    internal sealed class ReflectionCluster { public int Cluster, Cube; public int Bsp = int.MinValue; }
    internal sealed class MinimumLuminanceTable { public bool Valid; public double[]? DefaultMinimum; public List<double[]?> Mountains = new(); public List<int> ZoneSetMountain = new(); }

    internal sealed class SceneLightingResources
    {
        public string MapSha256 = ""; public readonly List<BspEntry> Entries = new(); public SceneQuery Query = null!; public MaterialSamplingContext Materials = null!;
        public readonly List<SpatialBsp> SpatialBsps = new(); public readonly List<Airprobe> Airprobes = new();
        // lightingSpatial.skyFallback (3af450): the render-model SH of each scenario sky (null where it has none) and each BSP's
        // sky index by cluster (the zone-set PVS VisibleSkyIndices, 2316dc). Empty on scenes prepared before the export.
        public readonly List<float[][]?> SkySh = new(); public readonly Dictionary<int, int[]> SkyClusters = new();
        public readonly Dictionary<string, ObjectDefinition> ObjectsByTag = new(); public readonly Dictionary<int, ObjectDefinition> ObjectsById = new();
        public readonly List<ReflectionCluster> ReflectionClusters = new(); public HashSet<int>? PickableCubes; public readonly HashSet<int> UnexportableOutsideCubes = new();
        public MinimumLuminanceTable MinimumLuminance = new(); public FunctionTables Tables = new(); public string ScopeNote = "";
        public double LoadMs; public int FilesRead, PreloadedFiles; public long PreloadedBytes;

        static string Local(string directory, string file) { if (Path.GetFileName(file) != file) throw new InvalidDataException("Asset path must be local"); return Path.Combine(directory, file); }

        public static SceneLightingResources Load(string directory, bool eldoLikeObjectLighting, FunctionTables tables)
        {
            var started = System.Diagnostics.Stopwatch.StartNew();
            var r = new SceneLightingResources();
            // The tables object is shared with the caller: the periodic and transition tables arrive with the packet (BLOBS) and may land after the load.
            r.Tables = tables;
            // Every query buffer is read here, on the loading thread (the browser's loadQueryBuffers does the same): a first-touch
            // read during a tick would run on the UI thread under the renderer lock.
            var preloaded = new Dictionary<string, byte[]>();
            byte[] ReadBinary(string file) { if (preloaded.TryGetValue(file, out var cached)) return cached; r.FilesRead++; return File.ReadAllBytes(Local(directory, file)); }
            var scene = JObject.Parse(File.ReadAllText(Path.Combine(directory, "scene.json")));
            r.MapSha256 = (string?)scene["sourceMapHash"] ?? "";
            var q = scene["nativeLightingQuery"] as JObject ?? throw new InvalidDataException("Prepared map has no original object-lighting query resources");
            if ((string?)q["schema"] != "mcc-native-lighting-query/v1") throw new InvalidDataException("Prepared map has no original object-lighting query resources");
            if (q["files"] is JArray files) foreach (var f in files) { string name = (string?)f ?? ""; if (System.Text.RegularExpressions.Regex.IsMatch(name, @"\.(bin|dds)$") && !name.StartsWith("query-object-texture-")) { preloaded[name] = File.ReadAllBytes(Local(directory, name)); r.PreloadedBytes += preloaded[name].Length; } }
            r.PreloadedFiles = preloaded.Count;
            var manifest = JObject.Parse(File.ReadAllText(Local(directory, (string)q["manifest"]!)));
            var textures = JObject.Parse(File.ReadAllText(Local(directory, (string)q["lightmaps"]!)));
            var materialTextures = JObject.Parse(File.ReadAllText(Local(directory, (string)q["materials"]!)));
            if ((string?)manifest["mapSha256"] != r.MapSha256 || (string?)textures["mapSha256"] != r.MapSha256 || (string?)materialTextures["mapSha256"] != r.MapSha256) throw new InvalidDataException("Object lighting resource map mismatch");
            var textureRecords = new List<MaterialTextureRecord>();
            foreach (var t in (JArray)materialTextures["textures"]!)
                textureRecords.Add(new MaterialTextureRecord { TagId = (int)t["tagId"]!, Submap = (int)t["submap"]!, File = (string)t["file"]!, Width = (int)t["width"]!, Height = (int)t["height"]!, Mipmaps = (int)t["mipmaps"]!, FormatValue = (int)t["formatValue"]!, CurveValue = (int?)t["curveValue"] ?? -1, Type = (string?)t["type"] ?? "" });
            r.Materials = new MaterialSamplingContext(textureRecords, ReadBinary, r.Tables);
            foreach (var b in (JArray)manifest["bsps"]!)
            {
                var entry = new BspEntry { Index = (int)b["index"]!, ReadBinary = ReadBinary };
                string FileOf(string key) => (string)b[key]!["file"]!;
                LoadDefinition(entry, Local(directory, FileOf("definition")));
                LoadCollision(entry, Local(directory, FileOf("collision")));
                LoadSurfaceMappings(entry, Local(directory, FileOf("surfaceMappings")));
                LoadLightmap(entry, Local(directory, FileOf("lightmapDefinition")));
                LoadRenderBuffers(entry, Local(directory, FileOf("renderBuffers")));
                LoadRenderMaterials(entry, Local(directory, FileOf("renderMaterials")));
                foreach (var t in (JArray)textures["textures"]!)
                {
                    if ((int)t["bsp"]! != entry.Index) continue; int submap = (int)t["submap"]!;
                    if (!entry.Images.TryGetValue(submap, out var images)) entry.Images[submap] = images = new LightmapImages();
                    var dds = LightmapSampling.ReadDds(ReadBinary((string)t["file"]!));
                    if ((string?)t["role"] == "LightmapSHCoefficientsBitmap") images.Coefficients = dds; else images.Intensity = dds;
                }
                r.Entries.Add(entry);
            }
            r.Query = new SceneQuery(r.Entries, r.Materials, eldoLikeObjectLighting);
            LoadBindings(r, Local(directory, "query-object-bindings.json"));
            LoadSpatial(r, scene["lightingSpatial"] as JObject);
            LoadReflections(r, scene["reflections"] as JObject);
            LoadMinimumLuminance(r, scene["atmosphere"]?["minimumLuminance"] as JObject);
            r.LoadMs = started.Elapsed.TotalMilliseconds;
            return r;
        }

        // ---- streaming helpers ----
        static void Expect(JsonTextReader reader, JsonToken token) { if (reader.TokenType != token) throw new InvalidDataException("Expected " + token + " at " + reader.Path); }
        // reader at StartObject: calls onProperty(name) with the reader on the value's first token; a handler that does not consume the value returns false.
        static void StreamObject(JsonTextReader reader, Func<string, bool> onProperty)
        {
            Expect(reader, JsonToken.StartObject);
            while (reader.Read())
            {
                if (reader.TokenType == JsonToken.EndObject) return;
                Expect(reader, JsonToken.PropertyName); string name = (string)reader.Value!;
                if (!reader.Read()) throw new InvalidDataException("Truncated JSON");
                if (!onProperty(name)) { if (reader.TokenType == JsonToken.StartObject || reader.TokenType == JsonToken.StartArray) reader.Skip(); }
            }
        }
        // reader at StartArray: onElement with the reader on each element's first token; the handler consumes the element.
        static void StreamArray(JsonTextReader reader, Action<JsonTextReader> onElement)
        {
            Expect(reader, JsonToken.StartArray);
            while (reader.Read()) { if (reader.TokenType == JsonToken.EndArray) return; onElement(reader); }
        }
        static JsonTextReader Open(string path) => new(new StreamReader(path)) { DateParseHandling = DateParseHandling.None, FloatParseHandling = FloatParseHandling.Double };
        static double D(JToken? t) => t == null || t.Type == JTokenType.Null ? 0 : (double)t;
        // JS numbers used as int32 (bit operations) or as plain indices: a uint32 field (FirstBsp2dReference of an unreferenced leaf) wraps.
        static int I(JToken? t) => t == null || t.Type == JTokenType.Null ? 0 : t.Type == JTokenType.Integer ? unchecked((int)(long)t) : (int)(double)t;
        static int EnumValue(JToken? t) => t == null ? 0 : (t.Type == JTokenType.Object ? I(t["value"]) : I(t));

        static void CompileGeometry(CollisionBsp.Builder builder, JsonTextReader reader)
        {
            // reader at the StartObject of a compact collision block (Bsp3dNodes ... Vertices).
            StreamObject(reader, name =>
            {
                switch (name)
                {
                    case "Bsp3dNodes": StreamArray(reader, rd => { var row = JToken.ReadFrom(rd); builder.Node(ulong.Parse((string)row["Value"]!["uint64"]!)); }); return true;
                    case "Planes": StreamArray(reader, rd => { var v = JToken.ReadFrom(rd)["Value"]!; builder.Plane(D(v["I"]), D(v["J"]), D(v["K"]), D(v["Distance"] ?? v["D"])); }); return true;
                    case "Leaves": StreamArray(reader, rd => { var row = JToken.ReadFrom(rd); builder.Leaf(EnumValue(row["Flags"]), I(row["Bsp2dReferenceCount"]), I(row["FirstBsp2dReference"])); }); return true;
                    case "Bsp2dReferences": StreamArray(reader, rd => { var row = JToken.ReadFrom(rd); builder.Reference(I(row["PlaneIndex"]), I(row["Bsp2dNodeIndex"])); }); return true;
                    case "Bsp2dNodes": StreamArray(reader, rd => { var row = JToken.ReadFrom(rd); var p = row["Plane"]!; builder.Node2d(D(p["I"]), D(p["J"]), D(p["Distance"] ?? p["D"]), I(row["LeftChild"]), I(row["RightChild"])); }); return true;
                    case "Surfaces": StreamArray(reader, rd => { var row = JToken.ReadFrom(rd); builder.Surface(I(row["Plane"]), I(row["FirstEdge"]), I(row["MaterialIndex"]), I(row["BreakableSurfaceSet"]), I(row["BreakableSurfaceIndex"]), EnumValue(row["Flags"])); }); return true;
                    case "Edges": StreamArray(reader, rd => { var row = JToken.ReadFrom(rd); builder.Edge(I(row["StartVertex"]), I(row["EndVertex"]), I(row["ForwardEdge"]), I(row["ReverseEdge"]), I(row["LeftSurface"]), I(row["RightSurface"])); }); return true;
                    case "Vertices": StreamArray(reader, rd => { var row = JToken.ReadFrom(rd); var p = row["Point"]!; builder.Vertex(D(p["X"]), D(p["Y"]), D(p["Z"])); }); return true;
                    default: return false;
                }
            });
        }
        static CollisionBsp CompileGeometry(JToken source)
        {
            var builder = new CollisionBsp.Builder();
            foreach (var n in (JArray)source["Bsp3dNodes"]!) builder.Node(ulong.Parse((string)n["Value"]!["uint64"]!));
            foreach (var p in (JArray)source["Planes"]!) { var v = p["Value"]!; builder.Plane(D(v["I"]), D(v["J"]), D(v["K"]), D(v["Distance"] ?? v["D"])); }
            foreach (var l in (JArray)source["Leaves"]!) builder.Leaf(EnumValue(l["Flags"]), I(l["Bsp2dReferenceCount"]), I(l["FirstBsp2dReference"]));
            foreach (var x in (JArray)source["Bsp2dReferences"]!) builder.Reference(I(x["PlaneIndex"]), I(x["Bsp2dNodeIndex"]));
            foreach (var n in (JArray)source["Bsp2dNodes"]!) { var p = n["Plane"]!; builder.Node2d(D(p["I"]), D(p["J"]), D(p["Distance"] ?? p["D"]), I(n["LeftChild"]), I(n["RightChild"])); }
            foreach (var s in (JArray)source["Surfaces"]!) builder.Surface(I(s["Plane"]), I(s["FirstEdge"]), I(s["MaterialIndex"]), I(s["BreakableSurfaceSet"]), I(s["BreakableSurfaceIndex"]), EnumValue(s["Flags"]));
            foreach (var e in (JArray)source["Edges"]!) builder.Edge(I(e["StartVertex"]), I(e["EndVertex"]), I(e["ForwardEdge"]), I(e["ReverseEdge"]), I(e["LeftSurface"]), I(e["RightSurface"]));
            foreach (var v in (JArray)source["Vertices"]!) { var p = v["Point"]!; builder.Vertex(D(p["X"]), D(p["Y"]), D(p["Z"])); }
            return builder.Build();
        }

        static void LoadCollision(BspEntry entry, string path)
        {
            using var reader = Open(path); reader.Read();
            int bspCount = 0, largeCount = 0; var geometry = new List<InstanceGeometryDef>();
            StreamObject(reader, name =>
            {
                switch (name)
                {
                    case "CollisionBsps": StreamArray(reader, rd => { bspCount++; var builder = new CollisionBsp.Builder(); CompileGeometry(builder, rd); entry.World = builder.Build(); }); return true;
                    case "LargeCollisionBsps": StreamArray(reader, rd => { largeCount++; JToken.ReadFrom(rd); }); return true;
                    case "InstancedGeometry":
                        StreamArray(reader, rd =>
                        {
                            var row = JToken.ReadFrom(rd); var g = new InstanceGeometryDef { Collision = CompileGeometry(row["CollisionInfo"]!), MeshIndex = I(row["MeshIndex"]), CompressionIndex = I(row["CompressionIndex"]) };
                            if (row["RenderBsp"] is JArray render && render.Count > 0) g.RenderBsp = CompileGeometry(render[0]);
                            var planes = row["SurfacePlanes"] as JArray ?? new JArray(); g.SurfacePlaneFirst = new int[planes.Count]; g.SurfacePlaneCount = new int[planes.Count];
                            for (int i = 0; i < planes.Count; i++) { g.SurfacePlaneFirst[i] = I(planes[i]["FirstSurfaceToTriangleMappingIndex"]); g.SurfacePlaneCount[i] = I(planes[i]["SurfaceToTriangleMappingCount"]); }
                            var mappings = row["Planes"] as JArray ?? new JArray(); g.MappingTriangle = new int[mappings.Count]; g.MappingCluster = new int[mappings.Count];
                            for (int i = 0; i < mappings.Count; i++) { g.MappingTriangle[i] = I(mappings[i]["TriangleIndex"]); g.MappingCluster[i] = I(mappings[i]["ClusterIndex"]); }
                            geometry.Add(g);
                        }); return true;
                    default: return false;
                }
            });
            if (bspCount != 1 || largeCount != 0) throw new InvalidDataException("Original compact scene BSP binding required");
            entry.InstanceGeometry = geometry.ToArray();
        }

        static MoppCode ReadMopp(JToken code)
        {
            var data = (JArray)code["Data"]!; var bytes = new byte[data.Count]; for (int i = 0; i < bytes.Length; i++) bytes[i] = (byte)I(data[i]);
            var offset = code["Info"]!["Offset"]!; return new MoppCode { Data = bytes, OffsetI = D(offset["I"]), OffsetJ = D(offset["J"]), OffsetK = D(offset["K"]), OffsetW = D(offset["W"]) };
        }
        static void LoadDefinition(BspEntry entry, string path)
        {
            using var reader = Open(path); reader.Read();
            var leaves = new List<int>(); var mopps = new List<List<MoppCode>>(); var meshes = new List<int>(); var cubemaps = new List<List<ClusterCubemap>>(); var instances = new List<InstanceDescriptor>();
            StreamObject(reader, name =>
            {
                switch (name)
                {
                    case "Physics":
                        StreamObject(reader, inner =>
                        {
                            if (inner == "MoppBoundsMin" || inner == "MoppBoundsMax") { var v = JToken.ReadFrom(reader); int k = inner == "MoppBoundsMin" ? 0 : 1; for (int i = 0; i < 3; i++) { entry.Bounds[i] ??= new double[2]; entry.Bounds[i][k] = D(v[i == 0 ? "X" : i == 1 ? "Y" : "Z"]); } return true; }
                            return false;
                        }); return true;
                    case "SeamIdentifiers": { int count = 0; StreamArray(reader, rd => { count++; JToken.ReadFrom(rd); }); entry.SeamCount = count; return true; }
                    case "Leaves": StreamArray(reader, rd => { var row = JToken.ReadFrom(rd); leaves.Add(row["ClusterNew"] == null || row["ClusterNew"]!.Type == JTokenType.Null ? int.MinValue : I(row["ClusterNew"])); }); return true;
                    case "Clusters":
                        StreamArray(reader, rd =>
                        {
                            var row = JToken.ReadFrom(rd); meshes.Add(I(row["MeshIndex"]));
                            var codes = new List<MoppCode>(); if (row["InstancedGeometryPhysics"]?["MoppCodes"] is JArray list) foreach (var c in list) codes.Add(ReadMopp(c));
                            mopps.Add(codes);
                            var cubes = new List<ClusterCubemap>(); if (row["ClusterCubemaps"] is JArray cl) foreach (var c in cl) { var p = c["Position"]!; cubes.Add(new ClusterCubemap { Position = new[] { (float)D(p["X"]), (float)D(p["Y"]), (float)D(p["Z"]) }, Bitmap = I(c["CubemapBitmapIndex"]) }); }
                            cubemaps.Add(cubes);
                        }); return true;
                    case "InstancedGeometryInstances":
                        StreamArray(reader, rd =>
                        {
                            var p = JToken.ReadFrom(rd); var d = new InstanceDescriptor { Index = instances.Count, Flags = EnumValue(p["Flags"]), DefinitionIndex = I(p["DefinitionIndex"]), LightmapTexcoordBlockIndex = I(p["LightmapTexcoordBlockIndex"]), MeshIndex = I(p["MeshIndex"]), CompressionIndex = I(p["CompressionIndex"]), LightmappingPolicy = EnumValue(p["LightmappingPolicy"]) };
                            d.Transform[0] = D(p["Scale"]); var m = p["Matrix"]!; int k = 1; for (int row = 1; row <= 4; row++) for (int col = 1; col <= 3; col++) d.Transform[k++] = D(m["m" + row + col]);
                            var c = p["WorldBoundingSphereCenter"]!; d.Center = new[] { D(c["X"]), D(c["Y"]), D(c["Z"]) }; d.Radius = D(p["BoundingSphereRadiusBounds"]!["Lower"]);
                            instances.Add(d);
                        }); return true;
                    default: return false;
                }
            });
            entry.LeafCluster = leaves.ToArray(); entry.ClusterMopps = mopps.ToArray(); entry.ClusterMesh = meshes.ToArray(); entry.ClusterCubemaps = cubemaps.ToArray(); entry.Instances = instances.ToArray();
            for (int i = 0; i < 3; i++) entry.Bounds[i] ??= new double[2];
        }
        static void LoadSurfaceMappings(BspEntry entry, string path)
        {
            using var reader = Open(path); reader.Read();
            var first = new List<int>(); var count = new List<int>(); var tri = new List<int>(); var cluster = new List<int>();
            StreamObject(reader, name =>
            {
                switch (name)
                {
                    case "SurfacePlanes": StreamArray(reader, rd => { var row = JToken.ReadFrom(rd); first.Add(I(row["FirstSurfaceToTriangleMappingIndex"])); count.Add(I(row["SurfaceToTriangleMappingCount"])); }); return true;
                    case "Planes": StreamArray(reader, rd => { var row = JToken.ReadFrom(rd); tri.Add(I(row["TriangleIndex"])); cluster.Add(I(row["ClusterIndex"])); }); return true;
                    default: return false;
                }
            });
            entry.WorldSurfaceFirst = first.ToArray(); entry.WorldSurfaceCount = count.ToArray(); entry.WorldMappingTriangle = tri.ToArray(); entry.WorldMappingCluster = cluster.ToArray();
        }
        static int[] Ints(JToken? t) { if (t is not JArray a) return Array.Empty<int>(); var r = new int[a.Count]; for (int i = 0; i < r.Length; i++) r[i] = I(a[i]); return r; }
        static HalfProbe ReadHalfProbe(JToken p) => new HalfProbe { DirectionHalf = Ints(p["DominantLightDirection"]), IntensityHalf = Ints(p["DominantLightIntensity"]), ShHalf = new[] { Ints(p["SHRed"]), Ints(p["SHGreen"]), Ints(p["SHBlue"]) } };
        static void LoadLightmap(BspEntry entry, string path)
        {
            using var reader = Open(path); reader.Read();
            StreamObject(reader, name =>
            {
                switch (name)
                {
                    case "CoefficientsMapScale": { var a = (JArray)JToken.ReadFrom(reader); entry.CoefficientsMapScale = new double[a.Count]; for (int i = 0; i < a.Count; i++) entry.CoefficientsMapScale[i] = D(a[i]["Scale"]); return true; }
                    case "ClusterStaticPerVertexLightingBuffers": { var a = (JArray)JToken.ReadFrom(reader); entry.ClusterLightmapImage = new int[a.Count]; for (int i = 0; i < a.Count; i++) entry.ClusterLightmapImage[i] = I(a[i]["LightmapBitmapsImageIndex"]); return true; }
                    case "InstancedGeometry": { var a = (JArray)JToken.ReadFrom(reader); entry.InstanceLightmaps = new InstanceLightmap[a.Count]; for (int i = 0; i < a.Count; i++) entry.InstanceLightmaps[i] = new InstanceLightmap { LightmapBitmapsImageIndex = I(a[i]["LightmapBitmapsImageIndex"]), StaticPerVertexLightingIndex = I(a[i]["StaticPerVertexLightingIndex"]), InstancedGeometryLightProbesIndex = I(a[i]["InstancedGeometryLightProbesIndex"]) }; return true; }
                    case "StaticPerVertexLightingBuffers": { var a = (JArray)JToken.ReadFrom(reader); entry.PerVertexVertexBuffer = new int[a.Count]; for (int i = 0; i < a.Count; i++) entry.PerVertexVertexBuffer[i] = I(a[i]["VertexBufferIndex"]); return true; }
                    case "InstancedGeometryLightProbes": { var a = (JArray)JToken.ReadFrom(reader); entry.InstanceLightProbes = new HalfProbe[a.Count]; for (int i = 0; i < a.Count; i++) entry.InstanceLightProbes[i] = ReadHalfProbe(a[i]["LightProbe"]!); return true; }
                    case "SceneryLightProbes":
                        {
                            var a = (JArray)JToken.ReadFrom(reader); entry.SceneryLightProbes = new SceneryLightProbe[a.Count];
                            for (int i = 0; i < a.Count; i++) { var o = a[i]["ObjectId"]!; entry.SceneryLightProbes[i] = new SceneryLightProbe { UniqueId = unchecked((uint)(long)D(o["UniqueHandle"]!["Value"])), OriginBsp = I(o["OriginBspIndex"]), ObjectType = EnumValue(o["ObjectType"]!["Halo3Retail"]), Source = EnumValue(o["Source"]), Probe = ReadHalfProbe(a[i]["LightProbe"]!) }; }
                            return true;
                        }
                    case "Geometry":
                        StreamObject(reader, inner =>
                        {
                            switch (inner)
                            {
                                case "Meshes":
                                    {
                                        var list = new List<MeshDef>();
                                        StreamArray(reader, rd =>
                                        {
                                            var m = JToken.ReadFrom(rd); var mesh = new MeshDef { VertexBufferIndices = Ints(m["VertexBufferIndices"]), IndexBufferIndices = Ints(m["IndexBufferIndices"]) };
                                            var parts = m["Parts"] as JArray ?? new JArray(); mesh.Parts = new MeshPart[parts.Count];
                                            for (int i = 0; i < parts.Count; i++) mesh.Parts[i] = new MeshPart { MaterialIndex = I(parts[i]["MaterialIndex"]), FirstIndex = I(parts[i]["FirstIndex"]?["Value"] ?? parts[i]["FirstIndex"]), IndexCount = I(parts[i]["IndexCount"]?["Value"] ?? parts[i]["IndexCount"]) };
                                            list.Add(mesh);
                                        });
                                        entry.Meshes = list.ToArray(); return true;
                                    }
                                case "Compression":
                                    {
                                        var list = new List<double[][]>();
                                        StreamArray(reader, rd => { var c = JToken.ReadFrom(rd); var b = new double[5][]; int k = 0; foreach (var axis in new[] { "X", "Y", "Z", "U", "V" }) b[k++] = new[] { D(c[axis]!["Lower"]), D(c[axis]!["Upper"]) }; list.Add(b); });
                                        entry.Compression = list.ToArray(); return true;
                                    }
                                case "InstancedGeometryPerPixelLighting": { var list = new List<int>(); StreamArray(reader, rd => { var e = JToken.ReadFrom(rd); list.Add(I(e["VertexBufferIndex"])); }); entry.PerPixelVertexBuffer = list.ToArray(); return true; }
                                default: return false;
                            }
                        }); return true;
                    default: return false;
                }
            });
        }
        static void LoadRenderBuffers(BspEntry entry, string path)
        {
            var root = JObject.Parse(File.ReadAllText(path));
            RenderBuffer Read(JToken v) => new RenderBuffer { Index = I(v["index"]), Count = I(v["count"]), Stride = I(v["stride"]), Format = (string?)v["format"]?["name"] ?? "", File = (string)v["data"]!["file"]!, Bytes = I(v["data"]!["bytes"]) };
            var vertices = (JArray)root["vertices"]!; entry.Vertices = new RenderBuffer[vertices.Count]; for (int i = 0; i < vertices.Count; i++) entry.Vertices[i] = Read(vertices[i]);
            var indices = (JArray)root["indices"]!; entry.Indices = new RenderBuffer[indices.Count]; for (int i = 0; i < indices.Count; i++) entry.Indices[i] = Read(indices[i]);
        }
        static void LoadRenderMaterials(BspEntry entry, string path)
        {
            var root = JToken.Parse(File.ReadAllText(path));
            IEnumerable<(int index, JToken value)> Rows()
            {
                if (root is JArray arr) { for (int i = 0; i < arr.Count; i++) yield return (i, arr[i]); }
                else if (root is JObject obj) foreach (var p in obj.Properties()) if (int.TryParse(p.Name, out int idx)) yield return (idx, p.Value);
            }
            foreach (var (index, value) in Rows())
            {
                var material = new RenderMaterial(); var data = value["data"];
                if (data != null && data.Type == JTokenType.Object)
                {
                    material.HasData = true; var sp = data["ShaderProperties"]?[0];
                    if (sp != null)
                    {
                        var property = new ShaderProperty { QueryableProperties = Ints(sp["QueryableProperties"]) };
                        var tcs = sp["TextureConstants"] as JArray ?? new JArray(); property.TextureConstants = new TextureConstant[tcs.Count];
                        for (int i = 0; i < tcs.Count; i++) { var t = tcs[i]; property.TextureConstants[i] = new TextureConstant { BitmapId = t["Bitmap"] == null || t["Bitmap"]!.Type == JTokenType.Null ? -1 : I(t["Bitmap"]!["id"]), BitmapIndex = I(t["BitmapIndex"]), TransformConstantIndex = I(t["TextureTransformConstantIndex"]), OverlayInteger = I(t["TextureTransformOverlayIndices"]?["Integer"]) }; }
                        var rcs = sp["RealConstants"] as JArray ?? new JArray(); property.RealConstants = new double[rcs.Count][];
                        for (int i = 0; i < rcs.Count; i++) { var vals = rcs[i]["Values"] as JArray ?? new JArray(); property.RealConstants[i] = new double[vals.Count]; for (int k = 0; k < vals.Count; k++) property.RealConstants[i][k] = D(vals[k]); }
                        var fns = sp["Functions"] as JArray ?? new JArray(); property.Functions = new MaterialAnimationFunction[fns.Count]; property.FunctionInputValue = new int[fns.Count]; property.FunctionRangeValue = new int[fns.Count];
                        for (int i = 0; i < fns.Count; i++)
                        {
                            var f = fns[i]; string? b64 = (string?)f["Function"]?["Data"]?["base64"];
                            property.Functions[i] = new MaterialAnimationFunction { Type = EnumValue(f["Type"]), Period = D(f["TimePeriod"]), Data = b64 != null ? Convert.FromBase64String(b64) : Array.Empty<byte>() };
                            property.FunctionInputValue[i] = EnumValue(f["InputName"]); property.FunctionRangeValue[i] = EnumValue(f["RangeName"]);
                        }
                        material.Property = property;
                    }
                }
                entry.Materials[index] = material;
            }
        }
        static void LoadBindings(SceneLightingResources r, string path)
        {
            using var reader = Open(path); reader.Read();
            StreamObject(reader, name =>
            {
                if (name != "objects") return false;
                StreamArray(reader, rd =>
                {
                    var o = JToken.ReadFrom(rd); var data = o["data"]!; var offset = data["BoundingOffset"]!;
                    var d = new ObjectDefinition { TagId = I(o["tagId"]), Tag = (string?)o["tag"] ?? "", BoundingRadius = D(data["BoundingRadius"]), OffsetX = D(offset["X"]), OffsetY = D(offset["Y"]), OffsetZ = D(offset["Z"]), ObjectType = EnumValue(data["ObjectType"]?["Halo3Retail"]) };
                    if (data["Functions"] is JArray fns)
                    {
                        d.Functions = new Dictionary<string, ObjectFunctionDefinition>();
                        foreach (var f in fns)
                        {
                            string? b64 = (string?)f["DefaultFunction"]?["Data"]?["base64"];
                            var def = new ObjectFunctionDefinition { Flags = EnumValue(f["Flags"]), ImportValue = I(f["ImportName"]?["value"]), ImportName = (string?)f["ImportName"]?["text"] ?? "", ExportValue = I(f["ExportName"]?["value"]), ExportName = (string?)f["ExportName"]?["text"] ?? "", TurnOffValue = I(f["TurnOffWith"]?["value"]), TurnOffName = (string?)f["TurnOffWith"]?["text"] ?? "", ScaleByValue = I(f["ScaleBy"]?["value"]), ScaleByName = (string?)f["ScaleBy"]?["text"] ?? "", MinimumValue = (float)D(f["MinimumValue"]), Data = b64 != null ? Convert.FromBase64String(b64) : Array.Empty<byte>() };
                            // exportsOf: a Map from the export name; a later duplicate name replaces the earlier one.
                            d.Functions[def.ExportName] = def;
                        }
                    }
                    if (data["ChangeColors"] is JArray colors) { d.ChangeColorCount = colors.Count; AuthoredChangeColors(d, colors); }
                    r.ObjectsByTag[d.Tag] = d; r.ObjectsById[d.TagId] = d;
                });
                return true;
            });
        }
        // native-object-lighting.js authoredChangeColors(definition): the vehicle fallback colours.
        static void AuthoredChangeColors(ObjectDefinition d, JArray entries)
        {
            var colors = new float[entries.Count][];
            for (int slot = 0; slot < entries.Count; slot++)
            {
                var entry = entries[slot]; var permutations = entry["InitialPermutations"] as JArray ?? new JArray();
                if (entry["Functions"] is JArray fns && fns.Count > 0) { colors[slot] = new float[] { 1, 1, 1 }; d.AuthoredUnresolved.Add(slot + ": runtime change-color functions"); continue; }
                bool variant = false; foreach (var p in permutations) if (I(p["VariantName"]?["value"]) != 0) variant = true;
                if (variant) { colors[slot] = new float[] { 1, 1, 1 }; d.AuthoredUnresolved.Add(slot + ": variant-specific permutations need the recorded object variant"); continue; }
                var weighted = new List<JToken>(); foreach (var p in permutations) if (D(p["Weight"]) > 0) weighted.Add(p);
                if (weighted.Count == 0) { colors[slot] = new float[] { 1, 1, 1 }; continue; }
                double[] Rgb(JToken b) => new[] { D(b["Red"]), D(b["Green"]), D(b["Blue"]) };
                var first = Rgb(weighted[0]["ColorLowerBound"]!); bool same = true;
                foreach (var p in weighted) foreach (var c in new[] { Rgb(p["ColorLowerBound"]!), Rgb(p["ColorUpperBound"]!) }) for (int i = 0; i < 3; i++) if (c[i] != first[i]) same = false;
                if (!same) { colors[slot] = new float[] { 1, 1, 1 }; d.AuthoredUnresolved.Add(slot + ": color depends on the position-seeded pick"); continue; }
                colors[slot] = new[] { (float)Math.Min(1, Math.Max(0, first[0])), (float)Math.Min(1, Math.Max(0, first[1])), (float)Math.Min(1, Math.Max(0, first[2])) };
            }
            d.AuthoredChangeColors = colors;
        }
        static void LoadSpatial(SceneLightingResources r, JObject? spatial)
        {
            if (spatial == null || (string?)spatial["schema"] != "mcc-lighting-spatial/v1") return;
            foreach (var b in (JArray)spatial["bsps"]!)
            {
                var bsp = new SpatialBsp { Index = I(b["index"]), ChildBits = I(b["childBits"]), ClusterCount = (b["clusters"] as JArray)?.Count ?? 0 };
                var nodes = (JArray)b["nodes"]!; bsp.Nodes = new int[nodes.Count * 3]; for (int i = 0; i < nodes.Count; i++) { bsp.Nodes[i * 3] = I(nodes[i][0]); bsp.Nodes[i * 3 + 1] = I(nodes[i][1]); bsp.Nodes[i * 3 + 2] = I(nodes[i][2]); }
                var planes = (JArray)b["planes"]!; bsp.Planes = new float[planes.Count * 4]; for (int i = 0; i < planes.Count; i++) for (int k = 0; k < 4; k++) bsp.Planes[i * 4 + k] = (float)D(planes[i][k]);
                bsp.Leaves = Ints(b["leaves"]);
                r.SpatialBsps.Add(bsp);
            }
            if (spatial["skyFallback"] is JObject sky)
            {
                if (sky["skies"] is JArray skies) foreach (var s in skies)
                {
                    float[][]? sh = null;
                    if (s is JObject so && so["sh"] is JArray channels && channels.Count == 3)
                    {
                        sh = new float[3][]; for (int c = 0; c < 3; c++) { var row = channels[c] as JArray; if (row == null || row.Count != 9) { sh = null; break; } sh[c] = new float[9]; for (int j = 0; j < 9; j++) sh[c][j] = (float)D(row[j]); }
                    }
                    r.SkySh.Add(sh);
                }
                if (sky["bsps"] is JArray skyBsps) foreach (var b in skyBsps) r.SkyClusters[I(b["bsp"])] = Ints(b["clusterSky"]);
            }
            var lightmaps = new List<JToken>(); if (spatial["lightmaps"] is JArray lm) foreach (var l in lm) lightmaps.Add(l);
            lightmaps.Sort((a, b) => I(a["bsp"]).CompareTo(I(b["bsp"])));
            foreach (var data in lightmaps)
            {
                if (data["airprobes"] is not JArray probes) continue;
                foreach (var p in probes)
                {
                    var pos = p["position"] as JArray ?? new JArray(0, 0, 0); var probe = p["probe"]!;
                    r.Airprobes.Add(new Airprobe { Bsp = I(data["bsp"]), Index = I(p["index"]), Flags = I(p["flags"]), Position = new[] { D(pos[0]), D(pos[1]), D(pos[2]) }, DirectionHalf = Ints(probe["directionHalf"]), IntensityHalf = Ints(probe["intensityHalf"]), ShHalf = new[] { Ints(probe["shHalf"]![0]), Ints(probe["shHalf"]![1]), Ints(probe["shHalf"]![2]) } });
                }
            }
        }
        static void LoadReflections(SceneLightingResources r, JObject? reflections)
        {
            if (reflections == null) return;
            if (reflections["clusters"] is JArray clusters) foreach (var c in clusters) r.ReflectionClusters.Add(new ReflectionCluster { Cluster = I(c["cluster"]), Cube = I(c["cube"]), Bsp = c["bsp"] == null || c["bsp"]!.Type == JTokenType.Null ? int.MinValue : I(c["bsp"]) });
            if (reflections["pickableCubes"] is JArray pickable) { r.PickableCubes = new HashSet<int>(); foreach (var p in pickable) r.PickableCubes.Add(I(p)); }
            if (reflections["unexportableCubes"] is JArray unexportable) foreach (var u in unexportable) if (((string?)u["reason"] ?? "").Contains("outside scenario cube bitmap")) r.UnexportableOutsideCubes.Add(I(u["bitmap"]));
        }
        static void LoadMinimumLuminance(SceneLightingResources r, JObject? table)
        {
            var t = r.MinimumLuminance; if (table == null || (string?)table["schema"] != "halo3-min-luminance/v1") return;
            t.Valid = true;
            double[]? Values(JToken? mountain) { if (mountain == null || mountain.Type != JTokenType.Object || mountain["minLuminance"] is not JArray a) return null; var v = new double[a.Count]; for (int i = 0; i < v.Length; i++) v[i] = D(a[i]); return v; }
            t.DefaultMinimum = Values(table["defaultMountain"]);
            if (table["mountains"] is JArray mountains) foreach (var m in mountains) t.Mountains.Add(Values(m["mountain"]));
            if (table["zoneSets"] is JArray zones) foreach (var z in zones) t.ZoneSetMountain.Add(I(z["mountainIndex"]));
        }
    }
}
