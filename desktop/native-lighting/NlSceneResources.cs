// The scene cache's object-lighting query resources for the host (the browser's halo3-playback-probes.js create()):
// query-manifest.json and its BSP files, the lightmap DXT arrays, the material query textures, the object bindings and
// scene.json's lightingSpatial / reflections / atmosphere.minimumLuminance. Large JSON files (the collision BSP is
// ~130 MB on Assembly) are read a row at a time with NlJsonRows.cs; only the needed blocks are kept.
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

        // ---- reading helpers ----
        static double D(JsonRow t) => t.Double;
        static int I(JsonRow t) => t.Int;
        static int EnumValue(JsonRow t) => t.IsObject ? t["value"].Int : t.Int;
        static double D(JToken? t) => t == null || t.Type == JTokenType.Null ? 0 : (double)t;
        // JS numbers used as int32 (bit operations) or as plain indices: a uint32 field (FirstBsp2dReference of an unreferenced leaf) wraps.
        static int I(JToken? t) => t == null || t.Type == JTokenType.Null ? 0 : t.Type == JTokenType.Integer ? unchecked((int)(long)t) : (int)(double)t;
        static int EnumValue(JToken? t) => t == null ? 0 : (t.Type == JTokenType.Object ? I(t["value"]) : I(t));

        // The blocks of a compact collision BSP (Bsp3dNodes ... Vertices), one row each; the same rows whether the BSP is streamed (the world) or part of a row (an instance).
        static readonly Dictionary<string, Action<CollisionBsp.Builder, JsonRow>> GeometryRows = new()
        {
            ["Bsp3dNodes"] = (b, r) => b.Node(r["Value"]["uint64"].UInt64Text),
            ["Planes"] = (b, r) => { var v = r["Value"]; var d = v["Distance"]; b.Plane(D(v["I"]), D(v["J"]), D(v["K"]), D(d.Exists ? d : v["D"])); },
            ["Leaves"] = (b, r) => b.Leaf(EnumValue(r["Flags"]), I(r["Bsp2dReferenceCount"]), I(r["FirstBsp2dReference"])),
            ["Bsp2dReferences"] = (b, r) => b.Reference(I(r["PlaneIndex"]), I(r["Bsp2dNodeIndex"])),
            ["Bsp2dNodes"] = (b, r) => { var p = r["Plane"]; var d = p["Distance"]; b.Node2d(D(p["I"]), D(p["J"]), D(d.Exists ? d : p["D"]), I(r["LeftChild"]), I(r["RightChild"])); },
            ["Surfaces"] = (b, r) => b.Surface(I(r["Plane"]), I(r["FirstEdge"]), I(r["MaterialIndex"]), I(r["BreakableSurfaceSet"]), I(r["BreakableSurfaceIndex"]), EnumValue(r["Flags"])),
            ["Edges"] = (b, r) => b.Edge(I(r["StartVertex"]), I(r["EndVertex"]), I(r["ForwardEdge"]), I(r["ReverseEdge"]), I(r["LeftSurface"]), I(r["RightSurface"])),
            ["Vertices"] = (b, r) => { var p = r["Point"]; b.Vertex(D(p["X"]), D(p["Y"]), D(p["Z"])); },
        };
        static CollisionBsp CompileGeometry(JsonRows reader)
        {
            var builder = new CollisionBsp.Builder();
            reader.Object(name => { if (!GeometryRows.TryGetValue(name, out var add)) return false; reader.Rows(row => add(builder, row)); return true; });
            return builder.Build();
        }
        static CollisionBsp CompileGeometry(JsonRow source)
        {
            var builder = new CollisionBsp.Builder();
            foreach (var block in GeometryRows) foreach (var row in source[block.Key].Required()) block.Value(builder, row);
            return builder.Build();
        }

        static void LoadCollision(BspEntry entry, string path)
        {
            using var reader = new JsonRows(path);
            int bspCount = 0, largeCount = 0; var geometry = new List<InstanceGeometryDef>();
            reader.Object(name =>
            {
                switch (name)
                {
                    case "CollisionBsps": reader.Elements(() => { bspCount++; entry.World = CompileGeometry(reader); }); return true;
                    case "LargeCollisionBsps": reader.Rows(_ => largeCount++); return true;
                    case "InstancedGeometry":
                        reader.Rows(row =>
                        {
                            var g = new InstanceGeometryDef { Collision = CompileGeometry(row["CollisionInfo"]), MeshIndex = I(row["MeshIndex"]), CompressionIndex = I(row["CompressionIndex"]) };
                            if (row["RenderBsp"].Count > 0) g.RenderBsp = CompileGeometry(row["RenderBsp"][0]);
                            var planes = row["SurfacePlanes"]; g.SurfacePlaneFirst = new int[planes.Count]; g.SurfacePlaneCount = new int[planes.Count]; int i = 0;
                            foreach (var p in planes.Items()) { g.SurfacePlaneFirst[i] = I(p["FirstSurfaceToTriangleMappingIndex"]); g.SurfacePlaneCount[i++] = I(p["SurfaceToTriangleMappingCount"]); }
                            var mappings = row["Planes"]; g.MappingTriangle = new int[mappings.Count]; g.MappingCluster = new int[mappings.Count]; i = 0;
                            foreach (var p in mappings.Items()) { g.MappingTriangle[i] = I(p["TriangleIndex"]); g.MappingCluster[i++] = I(p["ClusterIndex"]); }
                            geometry.Add(g);
                        }, "CollisionMoppCodes", "BreakableSurfaces", "Polyhedra", "PolyhedraFourVectors", "PolyhedraPlaneEquations", "SmallSurfacesPlanes", "ExtraData", "MeshMopp"); return true;
                    default: return false;
                }
            });
            if (bspCount != 1 || largeCount != 0) throw new InvalidDataException("Original compact scene BSP binding required");
            entry.InstanceGeometry = geometry.ToArray();
        }

        static MoppCode ReadMopp(JsonRow code)
        {
            var data = code["Data"].Required(); var bytes = new byte[data.Count]; int n = 0; foreach (var b in data) bytes[n++] = (byte)I(b);
            var offset = code["Info"]["Offset"]; return new MoppCode { Data = bytes, OffsetI = D(offset["I"]), OffsetJ = D(offset["J"]), OffsetK = D(offset["K"]), OffsetW = D(offset["W"]) };
        }
        static void LoadDefinition(BspEntry entry, string path)
        {
            using var reader = new JsonRows(path);
            var leaves = new List<int>(); var mopps = new List<List<MoppCode>>(); var meshes = new List<int>(); var cubemaps = new List<List<ClusterCubemap>>(); var instances = new List<InstanceDescriptor>();
            reader.Object(name =>
            {
                switch (name)
                {
                    case "Physics":
                        reader.Object(inner =>
                        {
                            if (inner == "MoppBoundsMin" || inner == "MoppBoundsMax") { var v = reader.Read(); int k = inner == "MoppBoundsMin" ? 0 : 1; for (int i = 0; i < 3; i++) { entry.Bounds[i] ??= new double[2]; entry.Bounds[i][k] = D(v[i == 0 ? "X" : i == 1 ? "Y" : "Z"]); } return true; }
                            return false;
                        }); return true;
                    case "SeamIdentifiers": { int count = 0; reader.Rows(_ => count++); entry.SeamCount = count; return true; }
                    case "Leaves": reader.Rows(row => { leaves.Add(row["ClusterNew"].Exists ? I(row["ClusterNew"]) : int.MinValue); }); return true;
                    case "Clusters":
                        reader.Rows(row =>
                        {
                            meshes.Add(I(row["MeshIndex"]));
                            var codes = new List<MoppCode>(); foreach (var c in row["InstancedGeometryPhysics"]["MoppCodes"].Items()) codes.Add(ReadMopp(c));
                            mopps.Add(codes);
                            var cubes = new List<ClusterCubemap>(); foreach (var c in row["ClusterCubemaps"].Items()) { var p = c["Position"]; cubes.Add(new ClusterCubemap { Position = new[] { (float)D(p["X"]), (float)D(p["Y"]), (float)D(p["Z"]) }, Bitmap = I(c["CubemapBitmapIndex"]) }); }
                            cubemaps.Add(cubes);
                        }); return true;
                    case "InstancedGeometryInstances":
                        reader.Rows(p =>
                        {
                            var d = new InstanceDescriptor { Index = instances.Count, Flags = EnumValue(p["Flags"]), DefinitionIndex = I(p["DefinitionIndex"]), LightmapTexcoordBlockIndex = I(p["LightmapTexcoordBlockIndex"]), MeshIndex = I(p["MeshIndex"]), CompressionIndex = I(p["CompressionIndex"]), LightmappingPolicy = EnumValue(p["LightmappingPolicy"]) };
                            d.Transform[0] = D(p["Scale"]); var m = p["Matrix"]; int k = 1; for (int row = 1; row <= 4; row++) for (int col = 1; col <= 3; col++) d.Transform[k++] = D(m["m" + row + col]);
                            var c = p["WorldBoundingSphereCenter"]; d.Center = new[] { D(c["X"]), D(c["Y"]), D(c["Z"]) }; d.Radius = D(p["BoundingSphereRadiusBounds"]["Lower"]);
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
            using var reader = new JsonRows(path);
            var first = new List<int>(); var count = new List<int>(); var tri = new List<int>(); var cluster = new List<int>();
            reader.Object(name =>
            {
                switch (name)
                {
                    case "SurfacePlanes": reader.Rows(row => { first.Add(I(row["FirstSurfaceToTriangleMappingIndex"])); count.Add(I(row["SurfaceToTriangleMappingCount"])); }); return true;
                    case "Planes": reader.Rows(row => { tri.Add(I(row["TriangleIndex"])); cluster.Add(I(row["ClusterIndex"])); }); return true;
                    default: return false;
                }
            });
            entry.WorldSurfaceFirst = first.ToArray(); entry.WorldSurfaceCount = count.ToArray(); entry.WorldMappingTriangle = tri.ToArray(); entry.WorldMappingCluster = cluster.ToArray();
        }
        static int[] Ints(JToken? t) { if (t is not JArray a) return Array.Empty<int>(); var r = new int[a.Count]; for (int i = 0; i < r.Length; i++) r[i] = I(a[i]); return r; }
        static int[] Ints(JsonRow t) { if (!t.IsArray) return Array.Empty<int>(); var r = new int[t.Count]; int i = 0; foreach (var v in t.Items()) r[i++] = I(v); return r; }
        static T[] Each<T>(JsonRow t, Func<JsonRow, T> read) { var items = t.Required(); var r = new T[items.Count]; int i = 0; foreach (var v in items) r[i++] = read(v); return r; }
        static HalfProbe ReadHalfProbe(JsonRow p) => new HalfProbe { DirectionHalf = Ints(p["DominantLightDirection"]), IntensityHalf = Ints(p["DominantLightIntensity"]), ShHalf = new[] { Ints(p["SHRed"]), Ints(p["SHGreen"]), Ints(p["SHBlue"]) } };
        static void LoadLightmap(BspEntry entry, string path)
        {
            using var reader = new JsonRows(path);
            reader.Object(name =>
            {
                switch (name)
                {
                    case "CoefficientsMapScale": entry.CoefficientsMapScale = Each(reader.Read(), v => D(v["Scale"])); return true;
                    case "ClusterStaticPerVertexLightingBuffers": entry.ClusterLightmapImage = Each(reader.Read(), v => I(v["LightmapBitmapsImageIndex"])); return true;
                    case "InstancedGeometry": entry.InstanceLightmaps = Each(reader.Read(), v => new InstanceLightmap { LightmapBitmapsImageIndex = I(v["LightmapBitmapsImageIndex"]), StaticPerVertexLightingIndex = I(v["StaticPerVertexLightingIndex"]), InstancedGeometryLightProbesIndex = I(v["InstancedGeometryLightProbesIndex"]) }); return true;
                    case "StaticPerVertexLightingBuffers": entry.PerVertexVertexBuffer = Each(reader.Read(), v => I(v["VertexBufferIndex"])); return true;
                    case "InstancedGeometryLightProbes": entry.InstanceLightProbes = Each(reader.Read(), v => ReadHalfProbe(v["LightProbe"])); return true;
                    case "SceneryLightProbes":
                        {
                            entry.SceneryLightProbes = Each(reader.Read(), v => { var o = v["ObjectId"]; return new SceneryLightProbe { UniqueId = unchecked((uint)(long)D(o["UniqueHandle"]["Value"])), OriginBsp = I(o["OriginBspIndex"]), ObjectType = EnumValue(o["ObjectType"]["Halo3Retail"]), Source = EnumValue(o["Source"]), Probe = ReadHalfProbe(v["LightProbe"]) }; });
                            return true;
                        }
                    case "Geometry":
                        reader.Object(inner =>
                        {
                            switch (inner)
                            {
                                case "Meshes":
                                    {
                                        var list = new List<MeshDef>();
                                        reader.Rows(m =>
                                        {
                                            var mesh = new MeshDef { VertexBufferIndices = Ints(m["VertexBufferIndices"]), IndexBufferIndices = Ints(m["IndexBufferIndices"]) };
                                            var parts = m["Parts"]; mesh.Parts = new MeshPart[parts.Count]; int i = 0;
                                            foreach (var p in parts.Items()) { var first = p["FirstIndex"]; var count = p["IndexCount"]; mesh.Parts[i++] = new MeshPart { MaterialIndex = I(p["MaterialIndex"]), FirstIndex = I(first.IsObject ? first["Value"] : first), IndexCount = I(count.IsObject ? count["Value"] : count) }; }
                                            list.Add(mesh);
                                        });
                                        entry.Meshes = list.ToArray(); return true;
                                    }
                                case "Compression":
                                    {
                                        var list = new List<double[][]>();
                                        reader.Rows(c => { var b = new double[5][]; int k = 0; foreach (var axis in new[] { "X", "Y", "Z", "U", "V" }) b[k++] = new[] { D(c[axis]["Lower"]), D(c[axis]["Upper"]) }; list.Add(b); });
                                        entry.Compression = list.ToArray(); return true;
                                    }
                                case "InstancedGeometryPerPixelLighting": { var list = new List<int>(); reader.Rows(e => { list.Add(I(e["VertexBufferIndex"])); }); entry.PerPixelVertexBuffer = list.ToArray(); return true; }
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
            using var reader = new JsonRows(path);
            reader.Object(name =>
            {
                if (name != "objects") return false;
                reader.Rows(o =>
                {
                    var data = o["data"]; var offset = data["BoundingOffset"];
                    var d = new ObjectDefinition { TagId = I(o["tagId"]), Tag = o["tag"].Text ?? "", BoundingRadius = D(data["BoundingRadius"]), OffsetX = D(offset["X"]), OffsetY = D(offset["Y"]), OffsetZ = D(offset["Z"]), ObjectType = EnumValue(data["ObjectType"]["Halo3Retail"]) };
                    var fns = data["Functions"]; if (fns.IsArray)
                    {
                        d.Functions = new Dictionary<string, ObjectFunctionDefinition>();
                        foreach (var f in fns.Items())
                        {
                            string? b64 = f["DefaultFunction"]["Data"]["base64"].Text;
                            var def = new ObjectFunctionDefinition { Flags = EnumValue(f["Flags"]), ImportValue = I(f["ImportName"]["value"]), ImportName = f["ImportName"]["text"].Text ?? "", ExportValue = I(f["ExportName"]["value"]), ExportName = f["ExportName"]["text"].Text ?? "", TurnOffValue = I(f["TurnOffWith"]["value"]), TurnOffName = f["TurnOffWith"]["text"].Text ?? "", ScaleByValue = I(f["ScaleBy"]["value"]), ScaleByName = f["ScaleBy"]["text"].Text ?? "", MinimumValue = (float)D(f["MinimumValue"]), Data = b64 != null ? Convert.FromBase64String(b64) : Array.Empty<byte>() };
                            // exportsOf: a Map from the export name; a later duplicate name replaces the earlier one.
                            d.Functions[def.ExportName] = def;
                        }
                    }
                    var colors = data["ChangeColors"]; if (colors.IsArray) { d.ChangeColorCount = colors.Count; AuthoredChangeColors(d, colors); }
                    r.ObjectsByTag[d.Tag] = d; r.ObjectsById[d.TagId] = d;
                });
                return true;
            });
        }
        // native-object-lighting.js authoredChangeColors(definition): the vehicle fallback colours.
        static void AuthoredChangeColors(ObjectDefinition d, JsonRow entries)
        {
            var colors = new float[entries.Count][];
            int slot = -1; foreach (var entry in entries.Items())
            {
                slot++; var permutations = entry["InitialPermutations"];
                if (entry["Functions"].IsArray && entry["Functions"].Count > 0) { colors[slot] = new float[] { 1, 1, 1 }; d.AuthoredUnresolved.Add(slot + ": runtime change-color functions"); continue; }
                bool variant = false; foreach (var p in permutations.Items()) if (I(p["VariantName"]["value"]) != 0) variant = true;
                if (variant) { colors[slot] = new float[] { 1, 1, 1 }; d.AuthoredUnresolved.Add(slot + ": variant-specific permutations need the recorded object variant"); continue; }
                var weighted = new List<JsonRow>(); foreach (var p in permutations.Items()) if (D(p["Weight"]) > 0) weighted.Add(p);
                if (weighted.Count == 0) { colors[slot] = new float[] { 1, 1, 1 }; continue; }
                double[] Rgb(JsonRow b) => new[] { D(b["Red"]), D(b["Green"]), D(b["Blue"]) };
                var first = Rgb(weighted[0]["ColorLowerBound"]); bool same = true;
                foreach (var p in weighted) foreach (var c in new[] { Rgb(p["ColorLowerBound"]), Rgb(p["ColorUpperBound"]) }) for (int i = 0; i < 3; i++) if (c[i] != first[i]) same = false;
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
