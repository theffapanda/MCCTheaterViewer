// SPDX-License-Identifier: GPL-3.0-or-later
// Halo 3 decorators live in sbsp grids, outside Reclaimer's BSP scene graph.
using System.IO;
using System.Numerics;
using System.Text.Json;
using Reclaimer.Blam.Common;
using Reclaimer.Blam.Halo3;
using Reclaimer.Geometry;
using TagTool.Cache;
using TagTool.Geometry;
using TagTool.Tags.Definitions;
using BitmapTag = Reclaimer.Blam.Halo3.BitmapTag;
using Model = Reclaimer.Geometry.Model;

internal static class DecoratorAssets
{
    private sealed record Mesh(Vector3[] Positions, Vector3[] Normals, Vector2[] Uvs, int[] Indices);

    // decorator_set "render shader" enum (H3EK tag_test 14123DD80..14123DDF8 strings) in
    // native order; tag_test 1408CDB90 / halo3.dll 18027FC75 index the explicit-shader
    // table with it: 0 decorator_default, 1 _no_wind, 2 _static, 3 _sun, 4 _wavy, 5 _shaded.
    private static readonly string[] ShaderNames = { "WindDynamicLights", "StillDynamicLights", "StillNoLights",
        "StillSunLightOnly", "WavyDynamicLights", "ShadedDynamicLights" };

    public static int Append(string map, ICacheFile source, string output, TexturePreparation textures,
        SurfaceTexturePrototype surfaces, Dictionary<int,string> textureFiles, Dictionary<string,string> textureIdentities,
        List<object> materials, List<object> parts, ref int vertexCount, ref int indexCount,
        float[][] bounds, List<string> warnings)
    {
        var cache = GameCache.Open(map);
        if (cache.Platform != TagTool.Cache.CachePlatform.MCC || cache.Version != CacheVersion.Halo3Retail)
            throw new InvalidDataException("Halo 3 MCC decorator geometry required.");
        using var stream = cache.OpenCacheRead();
        var scenario = cache.Deserialize<Scenario>(stream, cache.TagCache.NonNull().Single(t => t.Group.Tag.ToString() == "scnr"));
        if (scenario.StructureBsps.Count != 1) return 0;
        var bsp = cache.Deserialize<ScenarioStructureBsp>(stream, scenario.StructureBsps[0].StructureBsp);
        if (bsp.DecoratorGeometry?.Resource == null) return 0;
        var resource = cache.ResourceCache.GetRenderGeometryApiResourceDefinition(bsp.DecoratorGeometry.Resource);
        if (resource == null) return 0;
        var grids = bsp.Clusters.SelectMany(c => c.DecoratorGrids).ToArray();
        var placed = 0;
        var vertexBase = vertexCount;
        var sets = new Dictionary<string, object>();
        using var vertices = new BinaryWriter(new FileStream(Path.Combine(output, "vertices.bin"), FileMode.Append));
        using var indices = new BinaryWriter(new FileStream(Path.Combine(output, "indices.bin"), FileMode.Append));
        using var lighting = new BinaryWriter(new FileStream(Path.Combine(output, "lighting.bin"), FileMode.Append));
        using var tangents = new BinaryWriter(new FileStream(Path.Combine(output, "tangents.bin"), FileMode.Append));
        // Per decorator vertex (vertexBase + n): model-space vertex_position and its instance;
        // per instance: decompressed instance_position + motion_scale, raw quaternion (v4).
        using var decoratorVertices = new BinaryWriter(File.Create(Path.Combine(output, "decorator-vertices.bin")));
        using var decoratorInstances = new BinaryWriter(File.Create(Path.Combine(output, "decorator-instances.bin")));
        var instanceCount = 0;
        for (var palette = 0; palette < bsp.Decorators.Count; palette++)
        {
            var decorator = cache.Deserialize<DecoratorSet>(stream, bsp.Decorators[palette].Instance);
            var shader = Array.IndexOf(ShaderNames, decorator.RenderShader.ToString());
            if (shader < 0) { warnings.Add("Decorator " + decorator.RenderModel?.Name + ": render shader " + decorator.RenderShader + " is not a Halo 3 decorator shader"); continue; }
            if (decorator.RenderModel == null || decorator.Texture == null) continue;
            var relevant = grids.Where(g => g.Gen3Info.PaletteIndex == palette && g.Amount > 0).ToArray();
            if (relevant.Length == 0) continue;
            try
            {
                var tag = source.TagIndex.Single(t => t.ClassCode == "mode" && t.TagName == decorator.RenderModel.Name);
                if (!ContentFactory.TryGetGeometryContent(tag, out var provider)) throw new InvalidDataException("Decorator render model is unavailable.");
                var scene = provider.GetContent();
                var model = scene.EnumerateGroupHierarchy().SelectMany(g => g.ChildObjects).Select(o => o.Object).OfType<Model>().Single();
                var variants = model.Regions.SelectMany(r => r.Permutations).Select(p => p.MeshIndices.Select(id => ReadMesh(model, p, id)).ToArray()).ToArray();
                if (variants.Length == 0 || variants.Any(v => v.Length == 0)) throw new InvalidDataException("Decorator render model has no meshes.");
                var bitmapTag = source.TagIndex.Single(t => t.ClassCode == "bitm" && t.TagName == decorator.Texture.Name);
                var bitmap = bitmapTag.ReadMetadata<BitmapTag>();
                var texture = new Texture { Id = bitmapTag.Id, ContentProvider = bitmap, Gamma = ((Reclaimer.Drawing.IBitmap)bitmap).GetSubmapGamma(0) };
                if (!textureFiles.TryGetValue(texture.Id, out var file))
                {
                    // Same transport as map surfaces (Program.cs material slots): the source
                    // DDS keeps the authored mip chain (e.g. Ghost Town decorator_plate DXT3
                    // 1024^2, 10 mips) instead of a PNG whose mips the viewer box-filters. Formats the
                    // prototype refuses, or a disabled prototype, keep the PNG conversion.
                    var nativeFile = surfaces.TryExport(texture);
                    if (nativeFile != null) { file = nativeFile; textureIdentities[file] = SurfaceTexturePrototype.Hash(Path.Combine(output, file)); }
                    else
                    {
                        file = $"texture-{texture.Id}.png";
                        textureIdentities[file] = textures.Export(texture, Path.Combine(output, file));
                    }
                    textureFiles.Add(texture.Id, file);
                }
                var binding = new { url = file, tiling = new[] { 1f, 1f }, gamma = texture.Gamma };
                var material = materials.Count;
                // decorators.hlsl (DX11): clip(texture.a * LOD fade - k_decorator_alpha_test_threshold 0.3).
                materials.Add(new { name = decorator.RenderModel.Name + " (decorator)", alphaMode = "clip", alphaCutoff = 0.3f, baseMap = binding, opacityMap = binding, decoratorSet = palette });
                // tag_test 1408E0799..1408E07C7 / halo3.dll 18027FCE5..18027FD13 upload the set
                // fields verbatim: translucency = {A,B,C,translucency} (+0x34), wave_flow =
                // {wavelength X, Y, wave speed, wave frequency} (+0x44), contrast = {shaded dark,
                // shaded bright, unused} (+0x54, pixel shader). LOD distances: +0x64/+0x68/+0x6C.
                sets[palette.ToString()] = new
                {
                    name = decorator.RenderModel.Name, shader, shaderName = ShaderNames[shader],
                    translucency = new[] { decorator.TranslucencyABC.Red, decorator.TranslucencyABC.Green, decorator.TranslucencyABC.Blue, decorator.Translucency },
                    waveFlow = new[] { decorator.WavelengthXY.Lower, decorator.WavelengthXY.Upper, decorator.WaveSpeed, decorator.WaveFrequency },
                    contrast = new[] { decorator.ShadedDark, decorator.ShadedBright, 0f },
                    startFade = decorator.LodSettings.StartFade, endFade = decorator.LodSettings.EndFade, earlyCull = decorator.LodSettings.EarlyCull
                };
                foreach (var grid in relevant)
                {
                    if (grid.Gen3Info.VertexBufferIndex >= resource.VertexBuffers.Count) throw new InvalidDataException("Decorator vertex buffer index is invalid.");
                    var buffer = resource.VertexBuffers[grid.Gen3Info.VertexBufferIndex].Definition;
                    if (buffer.Format != VertexBufferFormat.TinyPosition || buffer.VertexSize != 16 || grid.VertexBufferOffset < 0 || grid.VertexBufferOffset + grid.Amount * 16 > buffer.Data.Data.Length)
                        throw new InvalidDataException("Decorator grid has an invalid packed vertex range.");
                    var starts = grid.ModelStartIndex.Select(x => (int)x).ToArray();
                    if (starts.Length != variants.Length - 1 || starts.Any(x => x < 0 || x > grid.Amount) || !starts.SequenceEqual(starts.Order()))
                        throw new InvalidDataException("Decorator model variant ranges are invalid.");
                    var data = buffer.Data.Data;
                    var partStart = indexCount;
                    for (var i = 0; i < grid.Amount; i++)
                    {
                        // halo3.dll input layout (rva 0x8ad0a0 table, decorator entry): instance
                        // slot 1 = TEXCOORD1 R16G16B16A16_UINT @0, TEXCOORD2 R8G8B8A8_UNORM @8,
                        // TEXCOORD3 R8G8B8A8_UNORM @12. See DecoratorInstance for the
                        // decorator_default.vertex_shader (vs_5_0) semantics.
                        var instance = DecoratorInstance.Read(data, grid.VertexBufferOffset + i * 16);
                        var variant = 0;
                        while (variant < starts.Length && i >= starts[variant]) variant++;
                        if (instance.Model != variant) throw new InvalidDataException("Decorator variant disagrees with grid model ranges.");
                        // instance_compression_offset / _scale (DecoratorsVS 0x160000, two float4) are the
                        // cluster block's +0x08 position and +0x18 grid size: tag_test 1408E0862,
                        // halo3.dll 18027FDED. TagTool names them Position / GridSize.
                        var anchor = new Vector3(
                            grid.Position.X + instance.X * grid.GridSize.X,
                            grid.Position.Y + instance.Y * grid.GridSize.Y,
                            grid.Position.Z + instance.Z * grid.GridSize.Z);
                        if (instance.Rotation.LengthSquared() <= 0) throw new InvalidDataException("Invalid decorator quaternion.");
                        foreach (var value in new[] { anchor.X, anchor.Y, anchor.Z, instance.MotionWeight, instance.Rotation.X, instance.Rotation.Y, instance.Rotation.Z, instance.Rotation.W }) decoratorInstances.Write(value);
                        var light = instance.Lighting;
                        var lightBytes = new byte[12];
                        BitConverter.TryWriteBytes(lightBytes.AsSpan(0, 4), light.X);
                        BitConverter.TryWriteBytes(lightBytes.AsSpan(4, 4), light.Y);
                        BitConverter.TryWriteBytes(lightBytes.AsSpan(8, 4), light.Z);
                        foreach (var mesh in variants[variant])
                        {
                            var first = vertexCount;
                            for (var v = 0; v < mesh.Positions.Length; v++)
                            {
                                // Static (zero-wind) pose of the native shader: q v q* + instance.
                                var point = DecoratorInstance.Sandwich(instance.Rotation, mesh.Positions[v]) + anchor;
                                var normal = Vector3.Normalize(DecoratorInstance.Sandwich(instance.Rotation, mesh.Normals[v]));
                                var uv = mesh.Uvs[v];
                                if (!float.IsFinite(point.X) || !float.IsFinite(point.Y) || !float.IsFinite(point.Z)) throw new InvalidDataException("Nonfinite decorator position.");
                                foreach (var value in new[] { point.X, point.Y, point.Z, normal.X, normal.Y, normal.Z, uv.X, uv.Y }) vertices.Write(value);
                                foreach (var value in new[] { mesh.Positions[v].X, mesh.Positions[v].Y, mesh.Positions[v].Z, (float)instanceCount }) decoratorVertices.Write(value);
                                // Native decorator lighting is the per-instance TEXCOORD3 colour
                                // (plus dynamic simple lights); it never samples lightmaps or probes.
                                // Route 3 carries one linear RGB radiance per vertex.
                                BakedLighting.WriteVertex(lighting, (-1, 3, lightBytes), 0);
                                for (var axis = 0; axis < 6; axis++) tangents.Write(0f);
                                for (var axis = 0; axis < 3; axis++) { bounds[axis][0] = Math.Min(bounds[axis][0], point[axis]); bounds[axis][1] = Math.Max(bounds[axis][1], point[axis]); }
                                vertexCount++;
                            }
                            foreach (var index in mesh.Indices) indices.Write((uint)(first + index));
                            indexCount += mesh.Indices.Length;
                        }
                        instanceCount++;
                        placed++;
                    }
                    // Block cull (tag_test 1408E05CD..1408E0649, halo3.dll 18027FBCF..18027FC44):
                    // |camera - block +0x24 centre| > (1 - early cull) * (block +0x14 radius + end fade').
                    parts.Add(new { start = partStart, count = indexCount - partStart, material, lightAtlas = -1, singleProbe = -1, sky = false,
                        reflectionCube = (int?)null, scenarioObject = false, model = decorator.RenderModel.Name, decorator = true,
                        twoSided = (decorator.RenderFlags & DecoratorSet.DecoratorFlags.RenderTwoSided) != 0,
                        decoratorBlock = new { center = new[] { grid.BoundingSphereOffset.X, grid.BoundingSphereOffset.Y, grid.BoundingSphereOffset.Z }, radius = grid.Radius } });
                }
            }
            catch (Exception error) { warnings.Add("Decorator " + decorator.RenderModel.Name + ": " + error.Message); }
        }
        decoratorVertices.Flush(); decoratorInstances.Flush();
        if (placed > 0)
        {
            var manifest = new Dictionary<string, object>
            {
                ["schema"] = "mcc-decorators/v1",
                ["vertexBase"] = vertexBase, ["vertexCount"] = vertexCount - vertexBase, ["instanceCount"] = instanceCount,
                ["vertices"] = "decorator-vertices.bin", ["instances"] = "decorator-instances.bin",
                ["sets"] = sets,
                ["fadeDistanceScale"] = FadeDistanceScale(cache, stream, scenario),
                ["wind"] = Wind(cache, stream, source, scenario, output),
                ["sun"] = Sun(cache, stream, scenario, warnings)
            };
            File.WriteAllText(Path.Combine(output, "decorators.json"), JsonSerializer.Serialize(manifest));
        }
        else
        {
            // The writers stay open until the method returns; close them before deleting.
            decoratorVertices.Dispose(); decoratorInstances.Dispose();
            File.Delete(Path.Combine(output, "decorator-vertices.bin")); File.Delete(Path.Combine(output, "decorator-instances.bin"));
        }
        Console.WriteLine($"Prepared {placed} decorator clumps");
        return placed;
    }

    // tag_test 1408D0890..1408D097C / halo3.dll: the runtime throttle is element (view count - 1)
    // of scenario +0x6C8 'perf'; when that reference is none, rasterizer globals (globals +0x4C8
    // 'rasg') +0x74 'perf'; when that is none too, or the block has fewer elements than views, the
    // built-in table 0x141888B20 (stride 0x3C), whose element 0 +0x08 is 1.0. A theater film renders
    // one view, so element 0 is used. Its +0x08 "decorator fade dist scale" multiplies both fade distances.
    private const float DefaultDecoratorFadeDistanceScale = 1.0f;
    private static float FadeDistanceScale(GameCache cache, Stream stream, Scenario scenario)
    {
        var candidates = ThrottleReferences(cache, stream, scenario, out var source);
        if (candidates.Length == 0) { Console.WriteLine("Decorator fade scale from the built-in default throttle (" + source + ")"); return DefaultDecoratorFadeDistanceScale; }
        var values = candidates.Select(t => cache.Deserialize<PerformanceThrottles>(stream, t).PerformanceThrottle).Select(b => b.Count > 0 ? b[0].DecoratorFadeDistanceScale : DefaultDecoratorFadeDistanceScale).Distinct().ToArray();
        if (values.Length != 1) throw new InvalidDataException("Scenario performance throttle references disagree on decorator fade scale.");
        return values[0];
    }

    // The same runtime throttle element also carries the projected-shadow budget that halo3.dll
    // 18018553c copies and 1800d862c scales (halo3-shadow-jobs.js throttleControls): +0x00 flags,
    // +0x30 max shadow casting objects, +0x34 shadow quality lod; and +0x38 anisotropy level, which
    // 1800D88BB scales by the MCC filtering byte and 1802ACD98 uses to cap anisotropic samplers.
    // Resolved per map through the chain above; the built-in table 0x141888B20 is not exported, so
    // that path is reported unresolved. Dynamic light budgets: +0x20 max cpu lights, +0x24 cpu fade
    // distance scale, +0x28 max gpu lights, +0x2C gpu fade distance scale; 1800d862c scales the counts
    // by MCC graphics byte 182d3a24a (not in films) and the selector 14090DD90 reads the counts.
    public static object RuntimeThrottle(string map)
    {
        var cache = GameCache.Open(map);
        using var stream = cache.OpenCacheRead();
        var scenario = cache.Deserialize<Scenario>(stream, cache.TagCache.NonNull().Single(t => t.Group.Tag.ToString() == "scnr"));
        var candidates = ThrottleReferences(cache, stream, scenario, out var source);
        if (candidates.Length == 0) return new { schema = "mcc-performance-throttle/v1", source, unresolved = "built-in throttle table 0x141888B20 element 0 is not exported" };
        var blocks = candidates.Select(t => (tag: t.Name, block: cache.Deserialize<PerformanceThrottles>(stream, t).PerformanceThrottle)).ToArray();
        if (blocks.Any(b => b.block.Count == 0)) return new { schema = "mcc-performance-throttle/v1", source, tags = blocks.Select(b => b.tag).ToArray(), unresolved = "throttle block is empty; runtime uses built-in table 0x141888B20" };
        var values = blocks.Select(b => (flags: Convert.ToInt64(b.block[0].Flags), max: b.block[0].MaxShadowCastingObjects, lod: b.block[0].ShadowQualityLod, fade: b.block[0].DecoratorFadeDistanceScale, anisotropy: Convert.ToSingle(b.block[0].AnisotropyLevel), cpu: Convert.ToInt64(b.block[0].MaxCpuDynamicLights), cpuFade: Convert.ToSingle(b.block[0].CpuLightFadeDistanceScale), gpu: Convert.ToInt64(b.block[0].MaxGpuDynamicLights), gpuFade: Convert.ToSingle(b.block[0].GpuLightFadeDistanceScale), objectFade: Convert.ToSingle(b.block[0].ObjectFadeModifier))).Distinct().ToArray();
        if (values.Length != 1) throw new InvalidDataException("Scenario performance throttle references disagree on element 0.");
        var v = values[0];
        return new { schema = "mcc-performance-throttle/v1", source, tags = blocks.Select(b => b.tag).ToArray(), flags = v.flags, maxShadowCastingObjects = v.max, shadowQualityLod = v.lod, decoratorFadeDistanceScale = v.fade, anisotropyLevel = v.anisotropy, maxCpuDynamicLights = v.cpu, cpuLightFadeDistanceScale = v.cpuFade, maxGpuDynamicLights = v.gpu, gpuLightFadeDistanceScale = v.gpuFade,
            // performance_throttles +0x14 "object fade modifier"; halo3.dll 20B868 reads it
            // through [180A7E074], scaled by MCC DetailsQuality in 1800D862C.
            objectFadeModifier = v.objectFade };
    }

    private static TagTool.Cache.CachedTag[] ThrottleReferences(GameCache cache, Stream stream, Scenario scenario, out string source)
    {
        var candidates = new[] { scenario.PerformanceThrottles, scenario.GamePerformanceThrottles }.Where(t => t != null).ToArray();
        source = "scenario";
        bool rasterizerFound = false, rasterizerType = false;
        if (candidates.Length == 0)
        {
            var rasterizer = cache.TagCache.NonNull().FirstOrDefault(t => t.Group.Tag.ToString() == "rasg");
            // GetTypes() throws here (optional TagTool dependencies are not shipped), so resolve by name.
            var type = typeof(Globals).Assembly.GetType(typeof(Globals).Namespace + ".RasterizerGlobals");
            rasterizerFound = rasterizer != null; rasterizerType = type != null;
            if (rasterizer != null && type != null)
            {
                var definition = cache.Deserialize(stream, rasterizer);
                // H3EK rasterizer_globals "default performance throttles" (globals\default.perf);
                // TagTool names the field DefaultPerformanceTemplate.
                var reference = type.GetField("DefaultPerformanceTemplate")?.GetValue(definition) as TagTool.Cache.CachedTag;
                if (reference != null) { candidates = new[] { reference }; source = "rasterizer-globals"; }
            }
            if (candidates.Length == 0) source = $"built-in (rasg tag {(rasterizerFound ? "found" : "missing")}, type {(rasterizerType ? "found" : "missing")})";
        }
        return candidates;
    }

    // Wind source: tag_test 140E00B90 (scenario structure bsp +0x64 'wind', else globals +0x4E8);
    // the gust noise bitmap (+0x74) is the vertex-shader wind_texture (140E00C80). The five
    // functions are evaluated per frame by the web module (wind model 14053F7B0 / 180600940).
    private static object Wind(GameCache cache, Stream stream, ICacheFile source, Scenario scenario, string output)
    {
        var windTag = scenario.StructureBsps[0].Wind;
        if (windTag == null)
        {
            var globals = cache.Deserialize<Globals>(stream, cache.TagCache.NonNull().Single(t => t.Group.Tag.ToString() == "matg"));
            windTag = (TagTool.Cache.CachedTag)typeof(Globals).GetField("DefaultWindSettings")?.GetValue(globals) ?? throw new InvalidDataException("Decorator wind needs the structure bsp wind or the globals default wind.");
        }
        var wind = cache.Deserialize<TagTool.Tags.Definitions.Wind>(stream, windTag);
        if (wind.GustNoiseBitmap == null) throw new InvalidDataException("Wind gust noise bitmap missing (rasterizer default bitmap fallback is not exported).");
        var bitmapTag = source.TagIndex.Single(t => t.ClassCode == "bitm" && t.TagName == wind.GustNoiseBitmap.Name);
        var bitmap = bitmapTag.ReadMetadata<BitmapTag>();
        if (bitmap.Bitmaps.Count < 1 || bitmap.Bitmaps[0].BitmapFormat.ToString() != "DXN") throw new InvalidDataException("Wind gust noise bitmap is not DXN.");
        var dds = new Texture { Id = bitmapTag.Id, ContentProvider = bitmap }.GetDds();
        var width = dds.Width; var height = dds.Height;
        var pixels = dds.CopyPixelData();
        if (width % 4 != 0 || height % 4 != 0 || pixels.Length < width * height) throw new InvalidDataException("Wind gust noise bitmap has an unexpected DXN payload.");
        // halo3.dll format table 180801D30: bitmap format 33 (dxn) -> DXGI 84 BC5_SNORM, so the
        // shader reads signed [-1, 1] x/y. Decode level 0 as BC5 SNORM to float pairs.
        var values = DecodeBc5Snorm(pixels, width, height);
        using (var writer = new BinaryWriter(File.Create(Path.Combine(output, "decorator-wind.bin")))) foreach (var v in values) writer.Write(v);
        return new
        {
            tag = windTag.Name,
            direction = Convert.ToBase64String(wind.Direction.Data), speed = Convert.ToBase64String(wind.Speed.Data),
            bend = Convert.ToBase64String(wind.Bend.Data), oscillation = Convert.ToBase64String(wind.Oscillation.Data),
            frequency = Convert.ToBase64String(wind.Frequency.Data), gustSize = wind.GustSize,
            gust = new { file = "decorator-wind.bin", width, height, format = "RG32F", source = wind.GustNoiseBitmap.Name }
        };
    }

    private static float[] DecodeBc5Snorm(byte[] data, int width, int height)
    {
        var result = new float[width * height * 2];
        var blocks = width / 4;
        for (var by = 0; by < height / 4; by++)
            for (var bx = 0; bx < blocks; bx++)
            {
                var offset = (by * blocks + bx) * 16;
                for (var channel = 0; channel < 2; channel++)
                {
                    var o = offset + channel * 8;
                    float e0 = Math.Max(-127, (int)(sbyte)data[o]) / 127f, e1 = Math.Max(-127, (int)(sbyte)data[o + 1]) / 127f;
                    var palette = new float[8];
                    palette[0] = e0; palette[1] = e1;
                    if ((sbyte)data[o] > (sbyte)data[o + 1]) for (var i = 1; i < 7; i++) palette[i + 1] = ((7 - i) * e0 + i * e1) / 7f;
                    else { for (var i = 1; i < 5; i++) palette[i + 1] = ((5 - i) * e0 + i * e1) / 5f; palette[6] = -1f; palette[7] = 1f; }
                    ulong bits = 0;
                    for (var i = 0; i < 6; i++) bits |= (ulong)data[o + 2 + i] << (8 * i);
                    for (var p = 0; p < 16; p++)
                    {
                        var x = bx * 4 + (p & 3); var y = by * 4 + (p >> 2);
                        result[(y * width + x) * 2 + channel] = palette[(int)((bits >> (3 * p)) & 7)];
                    }
                }
            }
        return result;
    }

    // tag_test 1405F5840 / dominant light for decorator_sun and decorator_shaded: scenario sky
    // reference -> scenery -> model -> render model +0xE8 (TagTool LightgenLights, 0x1C stride),
    // last element: sun_direction = direction, sun_color = radiant intensity * magnitude * 0.2
    // (1413CE7F8) * 14188F864 (static 1.0). The per-cluster sky choice (140494E00) is not
    // traced, so only single-sky scenarios export a sun.
    private static object Sun(GameCache cache, Stream stream, Scenario scenario, List<string> warnings)
    {
        if (scenario.SkyReferences.Count != 1) { warnings.Add("Decorator sun: " + scenario.SkyReferences.Count + " skies; per-cluster sky selection is untraced"); return new { resolved = false, reason = "multiple skies" }; }
        var sky = scenario.SkyReferences[0].SkyObject;
        if (sky == null) return new { resolved = false, reason = "no sky object" };
        var scenery = cache.Deserialize<Scenery>(stream, sky);
        if (scenery.Model == null) return new { resolved = false, reason = "sky has no model" };
        var model = cache.Deserialize<TagTool.Tags.Definitions.Model>(stream, scenery.Model);
        if (model.RenderModel == null) return new { resolved = false, reason = "sky model has no render model" };
        var render = cache.Deserialize<RenderModel>(stream, model.RenderModel);
        if (render.LightgenLights == null || render.LightgenLights.Count == 0) return new { resolved = false, reason = "sky render model has no lights" };
        var light = render.LightgenLights[^1];
        var scale = light.Magnitude * 0.2f;
        return new { resolved = true, direction = new[] { light.Direction.I, light.Direction.J, light.Direction.K },
            color = new[] { light.RadiantIntensity.Red * scale, light.RadiantIntensity.Green * scale, light.RadiantIntensity.Blue * scale } };
    }

    // One 16-byte decorator instance as decorator_default.vertex_shader consumes it:
    //   v3 = uint4(x,y,z,w): position = float(xyz) * instance_compression_scale + offset;
    //        w high byte = model variant, w low byte / 256 = wind motion weight
    //        (multiplied by saturate(local z) and the wind texture sample). It is not a scale.
    //   v4 = unorm4 * 2 - 1 = quaternion (xyz vector, w scalar), NOT normalised; vertices and
    //        normals are transformed by the sandwich q v q*, so instance scale = |q|^2.
    //   v5 = unorm4: rgb * exp2(a * 63.75 - 31.75) = baked instance lighting, added to the
    //        dynamic simple-light sum; the pixel shader outputs texture * lighting * exposure.
    internal readonly record struct DecoratorInstance(int X, int Y, int Z, int Model, float MotionWeight, Quaternion Rotation, Vector3 Lighting)
    {
        public static DecoratorInstance Read(byte[] data, int offset)
        {
            if (offset < 0 || offset + 16 > data.Length) throw new InvalidDataException("Decorator instance is outside its vertex buffer.");
            int U16(int at) => data[offset + at] | data[offset + at + 1] << 8;
            float Snorm(int at) => data[offset + at] / 255f * 2f - 1f;
            var w = U16(6);
            var exponent = MathF.Pow(2f, data[offset + 15] / 255f * 63.75f - 31.75f);
            return new DecoratorInstance(U16(0), U16(2), U16(4), w >> 8, (w & 255) / 256f,
                new Quaternion(Snorm(8), Snorm(9), Snorm(10), Snorm(11)),
                new Vector3(data[offset + 12] / 255f, data[offset + 13] / 255f, data[offset + 14] / 255f) * exponent);
        }

        // q v q* for an unnormalised quaternion (equals |q|^2 * rotate(v)).
        public static Vector3 Sandwich(Quaternion q, Vector3 v)
        {
            var u = new Vector3(q.X, q.Y, q.Z);
            return (q.W * q.W - u.LengthSquared()) * v + 2f * Vector3.Dot(u, v) * u + 2f * q.W * Vector3.Cross(u, v);
        }
    }

    private static Mesh ReadMesh(Model model, ModelPermutation permutation, int id)
    {
        var mesh = model.Meshes[id];
        var transform = mesh.PositionBounds.CreateExpansionMatrix() * permutation.GetFinalTransform();
        if (mesh.BoneIndex is byte bone && bone < model.Bones.Count) transform *= model.GetBoneWorldTransform(bone);
        if (!Matrix4x4.Invert(transform, out var inverse)) throw new InvalidDataException("Decorator mesh transform is singular.");
        var normalTransform = Matrix4x4.Transpose(inverse);
        var uvTransform = mesh.TextureBounds.CreateExpansionMatrix();
        var positions = mesh.GetPositions().Select(p => Vector3.Transform(p, transform)).ToArray();
        var normals = (mesh.GetNormals()?.ToArray() ?? Enumerable.Repeat(Vector3.UnitZ, positions.Length).ToArray())
            .Select(n => Vector3.Normalize(Vector3.TransformNormal(n, normalTransform))).ToArray();
        var uvs = (mesh.GetTexCoords()?.ToArray() ?? Enumerable.Repeat(Vector2.Zero, positions.Length).ToArray())
            .Select(uv => Vector2.Transform(uv, uvTransform)).ToArray();
        var indices = mesh.Segments.SelectMany(s => mesh.GetTriangleIndicies(s)).Select(i => (int)i).ToArray();
        if (indices.Length % 3 != 0 || indices.Any(i => i < 0 || i >= positions.Length)) throw new InvalidDataException("Decorator mesh indices are invalid.");
        return new Mesh(positions, normals, uvs, indices);
    }
}
