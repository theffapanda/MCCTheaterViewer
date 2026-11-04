// SPDX-License-Identifier: GPL-3.0-or-later
// Separate local conversion process. No Reclaimer assembly is linked by the viewer.
using System.IO;
using System.Numerics;
using System.Security.Cryptography;
using System.Text.Json;
using System.Windows.Media.Imaging;
using System.Windows.Media;
using Reclaimer.Blam.Common;
using Reclaimer.Blam.Halo3;
using Reclaimer.Drawing;
using Reclaimer.Geometry;

internal static class Program
{
    [STAThread]
    static int Main(string[] args)
    {
        try
        {
            if (args.Length == 3 && args[0] == "--extract-shields") { ShieldImpactAssets.Export(args[1], args[2]); return 0; }
            if (args.Length == 3 && args[0] == "--native-lighting-only") { NativeLightingAssets.Export(args[1], args[2],false); return 0; }
            if (args.Length == 2 && args[0] == "--inspect-query-formats") { NativeLightingAssets.InspectMaterialFormats(args[1]); return 0; }
            if (args.Length == 3 && args[0] == "--export-query-bitmap") { NativeLightingAssets.ExportMaterialTag(args[1],int.Parse(args[2])); return 0; }
            if (args.Length == 4 && args[0] == "--runtime-bitmaps") { RuntimeBitmaps.Export(args[1], args[2], args[3]); return 0; }
            if (args.Length == 4 && args[0] == "--inspect-bitmap-resource") {
                var bitmapCache = CacheFactory.ReadCacheFile(args[1]);
                var bitmapTag = bitmapCache.TagIndex.Single(t => t.ClassCode == "bitm" && t.TagName == args[2]);
                var bitmap = bitmapTag.ReadMetadata<BitmapTag>();
                if (bitmap.Bitmaps.Count != 1) throw new InvalidDataException("Expected one bitmap submap for resource audit.");
                var submap = bitmap.Bitmaps[0];
                var pointer = bitmap.InterleavedResources.Count > 0
                    ? bitmap.InterleavedResources[submap.InterleavedIndex].ResourcePointer
                    : bitmap.Resources[0].ResourcePointer;
                var gestalt = bitmapCache.TagIndex.GetGlobalTag("zone").ReadMetadata<CacheFileResourceGestaltTag>();
                var layout = bitmapCache.TagIndex.GetGlobalTag("play").ReadMetadata<CacheFileResourceLayoutTableTag>();
                var entry = gestalt.ResourceEntries[pointer.ResourceIndex];
                var segment = layout.Segments[entry.SegmentIndex];
                var primaryGroup = segment.PrimarySizeIndex >= 0 ? layout.SizeGroups[segment.PrimarySizeIndex] : null;
                var secondaryGroup = segment.SecondarySizeIndex >= 0 ? layout.SizeGroups[segment.SecondarySizeIndex] : null;
                object ReadPage(PageType page, int maxLength) {
                    try { var data = pointer.ReadData(page, maxLength); return new { bytes = data.Length,
                        sha256 = Convert.ToHexString(SHA256.HashData(data)).ToLowerInvariant(), error = (string?)null }; }
                    catch (Exception e) { return new { bytes = 0, sha256 = (string?)null, error = e.GetType().Name + ": " + e.Message }; }
                }
                var baseDds = bitmap.ToDds(0);
                var basePixels = baseDds.CopyPixelData();
                var exportedMips = TexturePreparation.ExportAuthoredMips(new Texture { Id = bitmapTag.Id,
                    ContentProvider = bitmap }, Path.Combine(Path.GetDirectoryName(Path.GetFullPath(args[3]))!, $"mips-{bitmapTag.Id}.bin"),bitmapCache);
                var decoded = new FormatConvertedBitmap(baseDds.ToBitmapSource(), PixelFormats.Bgra32, null, 0);
                var decodedPixels = new byte[checked(submap.Width * submap.Height * 4)];
                decoded.CopyPixels(decodedPixels, submap.Width * 4, 0);
                var baseDecodeMatchesRaw = decodedPixels.SequenceEqual(basePixels);
                // For an uncompressed ARGB8 2D bitmap, test whether the
                // primary segment begins with the authored mip tail. This is
                // a diagnostic; do not publish the candidate as texture data.
                object? mipCandidate = null; var mipExpectedBytes = 0;
                if (submap.BitmapType == TextureType.Texture2D && submap.BitmapFormat.ToString() == "A8R8G8B8" &&
                    basePixels.Length == submap.Width * submap.Height * 4 && submap.MipmapCount > 0) {
                    var levels = Enumerable.Range(1, submap.MipmapCount)
                        .Select(level => new { width = Math.Max(1, submap.Width >> level),
                            height = Math.Max(1, submap.Height >> level) }).ToArray();
                    var expected = levels.Sum(level => checked(level.width * level.height * 4));
                    mipExpectedBytes = expected;
                    var candidate = pointer.ReadData(PageType.Primary, expected);
                    var previous = basePixels; var previousWidth = (int)submap.Width; var previousHeight = (int)submap.Height;
                    var levelChecks = new List<object>(); var offset = 0;
                    foreach (var level in levels) {
                        var length = checked(level.width * level.height * 4);
                        if (offset + length > candidate.Length) break;
                        var pixels = candidate.AsSpan(offset, length).ToArray();
                        double sum = 0; long samples = 0; var maximum = 0.0;
                        for (var y = 0; y < level.height; y++) for (var x = 0; x < level.width; x++)
                        for (var channel = 0; channel < 4; channel++) {
                            var actual = pixels[(y * level.width + x) * 4 + channel];
                            var x0 = Math.Min(x * 2, previousWidth - 1); var x1 = Math.Min(x0 + 1, previousWidth - 1);
                            var y0 = Math.Min(y * 2, previousHeight - 1); var y1 = Math.Min(y0 + 1, previousHeight - 1);
                            var average = (previous[(y0 * previousWidth + x0) * 4 + channel] +
                                previous[(y0 * previousWidth + x1) * 4 + channel] +
                                previous[(y1 * previousWidth + x0) * 4 + channel] +
                                previous[(y1 * previousWidth + x1) * 4 + channel]) / 4.0;
                            var error = Math.Abs(actual - average); sum += error * error;
                            maximum = Math.Max(maximum, error); samples++;
                        }
                        levelChecks.Add(new { level = levelChecks.Count + 1, level.width, level.height, bytes = length,
                            sha256 = Convert.ToHexString(SHA256.HashData(pixels)).ToLowerInvariant(),
                            downsampleRmse = Math.Sqrt(sum / samples), maximumDownsampleError = maximum });
                        previous = pixels; previousWidth = level.width; previousHeight = level.height; offset += length;
                    }
                    mipCandidate = new { expectedBytes = expected, returnedBytes = candidate.Length,
                        sha256 = Convert.ToHexString(SHA256.HashData(candidate)).ToLowerInvariant(),
                        levels = levelChecks };
                }
                File.WriteAllText(args[3], JsonSerializer.Serialize(new { schema = "mcc-bitmap-resource-audit/v1",
                    map = Path.GetFileName(args[1]), tag = bitmapTag.TagName, tagId = bitmapTag.Id,
                    width = submap.Width, height = submap.Height, format = submap.BitmapFormat.ToString(),
                    type = submap.BitmapType.ToString(), rawMipmapCount = submap.MipmapCount,
                    basePixelsBytes = basePixels.Length,
                    basePixelsSha256 = Convert.ToHexString(SHA256.HashData(basePixels)).ToLowerInvariant(),
                    baseDecodedBgraSha256 = Convert.ToHexString(SHA256.HashData(decodedPixels)).ToLowerInvariant(),
                    baseDecodeMatchesRaw,
                    exportedMips,
                    mipCandidate,
                    segment = new { primaryPage = segment.PrimaryPageIndex, primaryOffset = segment.PrimaryPageOffset,
                        primarySizeIndex = segment.PrimarySizeIndex, primarySize = primaryGroup?.TotalSize,
                        primaryFragments = primaryGroup?.Sizes.Select(s => new {s.Offset, s.DataSize}),
                        secondaryPage = segment.SecondaryPageIndex, secondaryOffset = segment.SecondaryPageOffset,
                        secondarySizeIndex = segment.SecondarySizeIndex, secondarySize = secondaryGroup?.TotalSize,
                        secondaryFragments = secondaryGroup?.Sizes.Select(s => new {s.Offset, s.DataSize}) },
                    pages = new { automatic = ReadPage(PageType.Auto, basePixels.Length),
                        primary = ReadPage(PageType.Primary, mipExpectedBytes),
                        secondary = ReadPage(PageType.Secondary, basePixels.Length) }
                }, new JsonSerializerOptions { WriteIndented = true }));
                return 0;
            }
            if (args.Length == 3 && args[0] == "--export-exposure-weight") { Directory.CreateDirectory(args[2]);File.WriteAllText(Path.Combine(args[2],"manifest.json"),JsonSerializer.Serialize(CameraEffects.ExportMeter(CacheFactory.ReadCacheFile(args[1]),args[2])));return 0; }
            if (args.Length == 3 && args[0] == "--inspect-lighting-spatial") { File.WriteAllText(args[2],JsonSerializer.Serialize(LightingSpatialAssets.Read(args[1]))); return 0; }
            if (args.Length == 3 && args[0] == "--inspect-atmosphere") { AtmosphereData.Inspect(args[1], args[2]); return 0; }
            if (args.Length == 3 && args[0] == "--inspect-cook-inputs") { CookTorranceAssets.Inspect(args[1], args[2]); return 0; }
            if (args.Length == 3 && args[0] == "--inspect-skies") { SkyAssets.Inspect(args[1], args[2]); return 0; }
            if (args.Length == 3 && args[0] == "--inspect-reflections") { ReflectionAudit.Export(args[1], args[2]); return 0; }
            if (args.Length == 3 && args[0] == "--inspect-camera-fx") { CameraEffects.Inspect(args[1], args[2]); return 0; }
            if (args.Length == 3 && args[0] == "--export-material-contracts") { var materialCache=CacheFactory.ReadCacheFile(args[1]);File.WriteAllText(args[2],JsonSerializer.Serialize(materialCache.TagIndex.Where(t=>t.ClassCode=="rmsh").Select(t=>MaterialLighting.Extract(materialCache,t.Id)).ToArray())); return 0; }
            if (args.Length == 3 && args[0] == "--inspect-materials") { MaterialLighting.Inspect(args[1], args[2]); return 0; }
            if (args.Length == 3 && args[0] == "--inspect-lighting") { BakedLighting.Inspect(args[1], args[2]); return 0; }
            if (args.Length == 3 && args[0] == "--extract-mp-palette") {
                using var mapStream=File.OpenRead(args[1]);var mapHash=Convert.ToHexString(SHA256.HashData(mapStream)).ToLowerInvariant();
                Directory.CreateDirectory(args[2]);var paletteWarnings=new List<string>();
                var manifest=MultiplayerPaletteAssets.Export(args[1],args[2],mapHash,paletteWarnings);
                Console.WriteLine(JsonSerializer.Serialize(new {manifest,warnings=paletteWarnings}));return 0;
            }
            if (args.Length == 3 && args[0] == "--extract-viewfinders") {
                using var mapStream=File.OpenRead(args[1]);var mapHash=Convert.ToHexString(SHA256.HashData(mapStream)).ToLowerInvariant();
                Directory.CreateDirectory(args[2]);var viewfinderWarnings=new List<string>();
                var manifest=ViewfinderAssets.Export(args[1],args[2],mapHash,viewfinderWarnings);
                Console.WriteLine(JsonSerializer.Serialize(new {manifest,warnings=viewfinderWarnings}));return 0;
            }
            if (args.Length == 3 && args[0] == "--extract-chud-equipment") {
                using var mapStream=File.OpenRead(args[1]);var mapHash=Convert.ToHexString(SHA256.HashData(mapStream)).ToLowerInvariant();
                Directory.CreateDirectory(args[2]);var chudWarnings=new List<string>();
                var manifest=ChudEquipmentAssets.Export(args[1],args[2],mapHash,chudWarnings);
                Console.WriteLine(JsonSerializer.Serialize(new {manifest,warnings=chudWarnings}));return 0;
            }
            if (args.Length == 3 && args[0] == "--extract-chud-shield") {
                using var mapStream=File.OpenRead(args[1]);var mapHash=Convert.ToHexString(SHA256.HashData(mapStream)).ToLowerInvariant();
                Directory.CreateDirectory(args[2]);var chudWarnings=new List<string>();
                var manifest=ChudShieldAssets.Export(args[1],args[2],mapHash,chudWarnings);
                Console.WriteLine(JsonSerializer.Serialize(new {manifest,warnings=chudWarnings}));return 0;
            }
            if (args.Length == 3 && args[0] == "--extract-weapon-state") {
                using var mapStream=File.OpenRead(args[1]);var mapHash=Convert.ToHexString(SHA256.HashData(mapStream)).ToLowerInvariant();
                Directory.CreateDirectory(args[2]);var weaponWarnings=new List<string>();
                var manifest=WeaponStateAssets.Export(args[1],args[2],mapHash,weaponWarnings);
                Console.WriteLine(JsonSerializer.Serialize(new {manifest,warnings=weaponWarnings}));return 0;
            }
            if (args.Length == 3 && args[0] == "--extract-vehicle-animations") {
                using var mapStream=File.OpenRead(args[1]);var mapHash=Convert.ToHexString(SHA256.HashData(mapStream)).ToLowerInvariant();
                Directory.CreateDirectory(args[2]);var vehicleWarnings=new List<string>();
                var manifest=VehicleAnimationAssets.Export(args[1],args[2],mapHash,vehicleWarnings);
                Console.WriteLine(JsonSerializer.Serialize(new {manifest,warnings=vehicleWarnings}));return 0;
            }
            if (args.Length == 3 && args[0] == "--extract-equipment") {
                var equipmentCache=CacheFactory.ReadCacheFile(args[1]);Directory.CreateDirectory(args[2]);var equipmentWarnings=new List<string>();
                var equipment=new EquipmentAssets(equipmentCache,args[2],equipmentWarnings).Export();
                File.WriteAllText(Path.Combine(args[2],"equipment.json"),JsonSerializer.Serialize(new {equipment,warnings=equipmentWarnings}));return 0;
            }
            if (args.Length == 3 && args[0] == "--extract-effects") {
                var effectCache=CacheFactory.ReadCacheFile(args[1]);Directory.CreateDirectory(args[2]);var effectWarnings=new List<string>();
                var extractedEffects=new MapEffects(effectCache,args[2],effectWarnings).Export();
                File.WriteAllText(Path.Combine(args[2],"effects.json"),JsonSerializer.Serialize(new {effects=extractedEffects,warnings=effectWarnings}));return 0;
            }
            // Response-effect sounds for an --extract-effects folder; --audit-effect-sounds writes every
            // sound tag's definition without decoding, to compare with the packaged audio library.
            if (args.Length == 3 && (args[0] == "--extract-effect-sounds" || args[0] == "--audit-effect-sounds")) {
                Directory.CreateDirectory(args[2]);var soundWarnings=new List<string>();string mapHash;
                using(var mapStream=File.OpenRead(args[1]))mapHash=Convert.ToHexString(SHA256.HashData(mapStream)).ToLowerInvariant();
                var audit=args[0]=="--audit-effect-sounds";
                ISet<int>? all=null;if(audit){var auditCache=TagTool.Cache.GameCache.Open(args[1]);all=auditCache.TagCache.NonNull().Where(t=>t.Group.Tag.ToString()=="snd!").Select(t=>t.Index).ToHashSet();}
                var manifest=EffectSoundAssets.Export(args[1],args[2],mapHash,soundWarnings,all,!audit);
                Console.WriteLine(JsonSerializer.Serialize(new {manifest,warnings=soundWarnings}));return 0;
            }
            if (args.Length == 4 && args[0] == "--extract-foot-contact-descriptor") {
                using var mapStream=File.OpenRead(args[1]);
                var mapHash=Convert.ToHexString(SHA256.HashData(mapStream)).ToLowerInvariant();
                using var descriptor=JsonDocument.Parse(File.ReadAllText(args[3]));
                var source=descriptor.RootElement;
                if(source.GetProperty("sourceMapHash").GetString()!=mapHash)
                    throw new InvalidDataException("Foot-contact descriptor map hash mismatch");
                var unitId=source.GetProperty("unitTagIndex").GetInt32();
                var effectId=source.GetProperty("effectTagIndex").GetInt32();
                var effectPath=source.GetProperty("effectPath").GetString();
                var movement=source.GetProperty("movement").GetInt32();
                var material=source.GetProperty("materialIndex").GetInt32();
                if(movement<0||material<0)throw new InvalidDataException("Invalid foot-contact movement/material index");
                var contactCache=CacheFactory.ReadCacheFile(args[1]);
                var unitTag=contactCache.TagIndex.Single(t=>t.Id==unitId&&t.ClassCode=="bipd");
                var contactTag=contactCache.TagIndex.Single(t=>t.Id==effectId&&t.ClassCode=="effe"&&t.TagName==effectPath);
                Directory.CreateDirectory(args[2]);var contactWarnings=new List<string>();
                var effect=new MapEffects(contactCache,args[2],contactWarnings).ExportFootContact(contactTag);
                File.WriteAllText(Path.Combine(args[2],"foot-contact-"+effectId+".json"),
                    JsonSerializer.Serialize(new{sourceMapHash=mapHash,unitTagIndex=unitTag.Id,movement,materialIndex=material,
                        responseBinding="descriptor-supplied-foot-chain-unverified",effect,warnings=contactWarnings}));return 0;
            }
            if (args.Length == 3 && args[0] == "--extract-foot-contact") {
                using var mapStream=File.OpenRead(args[1]);
                var mapHash=Convert.ToHexString(SHA256.HashData(mapStream)).ToLowerInvariant();
                if(mapHash!="92d261eba365fab4ecb8e226b86fecb60d76858d6c23a539bc597990fb9ed1a7")
                    throw new InvalidDataException("Snow walk contact requires the audited Icebox map");
                var contactCache=CacheFactory.ReadCacheFile(args[1]);
                var contactTag=contactCache.TagIndex.Single(t=>t.Id==9486&&t.ClassCode=="effe"&&
                    t.TagName==@"fx\material_effects\objects\characters\contact\walk\footsteps_snow");
                Directory.CreateDirectory(args[2]);var contactWarnings=new List<string>();
                var effect=new MapEffects(contactCache,args[2],contactWarnings).ExportFootContact(contactTag);
                File.WriteAllText(Path.Combine(args[2],"foot-contact-snow-walk.json"),
                    JsonSerializer.Serialize(new{sourceMapHash=mapHash,effect,warnings=contactWarnings}));return 0;
            }
            // Optional trailing pair: an earlier complete scene of the same installed files (SceneReuse).
            string? reuseFrom=null;if(args.Length>=4&&args[^2]=="--reuse-from"){reuseFrom=args[^1];args=args[..^2];}
            bool objectsOnly=args.Length==3 && args[2]=="--objects-only";
            bool hasObjectMaterialCatalog=args.Length==4 && args[2]=="--object-material-catalog";
            if (args.Length != 2 && !objectsOnly && !hasObjectMaterialCatalog) throw new Exception("Usage: MCCSceneExtractor MAP_FILE OUTPUT_DIRECTORY [--objects-only | --object-material-catalog CATALOG_FILE]");
            var objectMaterialCatalog=hasObjectMaterialCatalog?ObjectMaterialCatalog.Load(Path.GetFullPath(args[3])):null;
            var input=Path.GetFullPath(args[0]);var output=Path.GetFullPath(args[1]);Directory.CreateDirectory(output);
            using var sourceLock=new FileStream(input,FileMode.Open,FileAccess.Read,FileShare.Read);
            var sourceHash=Convert.ToHexString(SHA256.HashData(sourceLock)).ToLowerInvariant();
            var reuse=new SceneReuse(output,objectsOnly?null:reuseFrom,sourceHash);
            var catalogHash=hasObjectMaterialCatalog?Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(Path.GetFullPath(args[3])))).ToLowerInvariant():null;
            Console.WriteLine("Reading installed map geometry");
            // Reuse immutable decoded resource pages only during this locked conversion.
            using var resourceData=new ResourceDataScope();
            var cache=CacheFactory.ReadCacheFile(input);
            var bsp=cache.TagIndex.Where(t=>t.ClassCode=="sbsp").ToArray();
            if(bsp.Length!=1)throw new Exception("Only single-BSP multiplayer maps are supported.");
            if(!ContentFactory.TryGetGeometryContent(bsp[0],out var provider))throw new Exception("Map geometry is unsupported by this converter.");
            var scene=objectsOnly?new Scene():provider.GetContent();
            var warnings=new List<string>();
            var objectPlacements=ScenarioObjects.Append(cache,scene,warnings);
            var skies=objectsOnly?new Dictionary<ObjectPlacement,SkyAssets.Lighting>():SkyAssets.Append(cache,scene,warnings);
            var lighting=objectsOnly?null:new BakedLighting(cache,bsp[0]);
            var reflections=objectsOnly?null:new ReflectionAssets(cache,bsp[0],output);
            var neededMaterials=new HashSet<int>();
            foreach(var item in scene.EnumerateGroupHierarchy().SelectMany(g=>g.ChildObjects))if(item.Object is Model sourceModel){
                if(skies.TryGetValue(item,out var sky))foreach(var meshId in sky.DrawableMeshes)foreach(var segment in sourceModel.Meshes[meshId].Segments){if(segment.Material!=null&&sky.Materials.Contains(segment.Material.Id))neededMaterials.Add(segment.Material.Id);}
                else foreach(var material in sourceModel.EnumerateMaterials())neededMaterials.Add(material.Id);
            }
            var materials=scene.EnumerateMaterials().Where(m=>neededMaterials.Contains(m.Id)).DistinctBy(m=>m.Id).ToArray();
            var materialIndex=materials.Select((m,i)=>(m.Id,i)).ToDictionary(p=>p.Id,p=>p.i);
            var textureFiles=new Dictionary<int,string>();
            var authoredMipChains=new Dictionary<int,object?>();
            var texturePreparation=new TexturePreparation(output);
            var textureIdentities=new Dictionary<string,string>();
            var surfaces=new SurfaceTexturePrototype(cache,materials,output);
            var materialData=new List<object>();
            // Static terrain environment cubes (TerrainMaterials) use the native lighting query cube exporter.
            var cubeGestalt=new Lazy<CacheFileResourceGestaltTag>(()=>cache.TagIndex.GetGlobalTag("zone").ReadMetadata<CacheFileResourceGestaltTag>());var cubeLayout=new Lazy<CacheFileResourceLayoutTableTag>(()=>cache.TagIndex.GetGlobalTag("play").ReadMetadata<CacheFileResourceLayoutTableTag>());
            foreach(var material in objectsOnly?Array.Empty<Material>():materials)
            {
                var slots=new Dictionary<string,object?>();
                foreach(var slot in new[]{("base",TextureUsage.Diffuse),("baseMasked",TextureUsage.Diffuse),("chameleonMask",TextureUsage.Other),("normal",TextureUsage.Normal),("emissive",TextureUsage.SelfIllumination),("opacity",TextureUsage.Transparency),("detail",TextureUsage.Diffuse),("detail2",TextureUsage.Diffuse),("detailOverlay",TextureUsage.Diffuse),("normalDetail",TextureUsage.Normal),("normalDetailMask",TextureUsage.Other),("emissiveDetail",TextureUsage.SelfIllumination),("height",TextureUsage.Other),("noiseA",TextureUsage.Diffuse),("noiseB",TextureUsage.Diffuse),("plasmaMask",TextureUsage.Transparency),("cookMaterial",TextureUsage.Other),("specular",TextureUsage.Specular),("colorMask",TextureUsage.Other),("detail3",TextureUsage.Diffuse),("overlay",TextureUsage.Other),("overlayDetail",TextureUsage.Other),("overlayMultiply",TextureUsage.Other),("warp",TextureUsage.Other),("watercolor",TextureUsage.Other),("globalShape",TextureUsage.Other),("foam",TextureUsage.Other),("foamDetail",TextureUsage.Other)})
                {
                    var named=slot.Item1 switch{"baseMasked"=>"base_masked_map","chameleonMask"=>"chameleon_mask_map","detail"=>"detail_map","detail2"=>"detail_map2","detailOverlay"=>"detail_map_overlay","normalDetail"=>"bump_detail_map","normalDetailMask"=>"bump_detail_mask_map","emissiveDetail"=>"self_illum_detail_map","height"=>"height_map","noiseA"=>"noise_map_a","noiseB"=>"noise_map_b","plasmaMask"=>"alpha_mask_map","cookMaterial"=>"material_texture","specular"=>"specular_mask_texture","colorMask"=>"color_mask_map","detail3"=>"detail_map3","overlay"=>"overlay_map","overlayDetail"=>"overlay_detail_map","overlayMultiply"=>"overlay_multiply_map","warp"=>"warp_map","watercolor"=>"watercolor_texture","globalShape"=>"global_shape_texture","foam"=>"foam_texture","foamDetail"=>"foam_texture_detail",_=>null};
                    var binding=named!=null?MaterialLighting.Map(cache,material.Id,named):material.TextureMappings.FirstOrDefault(t=>t.Usage==slot.Item2);
                    if(binding?.Texture is not Texture texture){slots[slot.Item1]=null;continue;}
                    if(!textureFiles.TryGetValue(texture.Id,out var file))
                    {
                        Console.WriteLine("Preparing texture "+textureFiles.Count+" / "+scene.EnumerateTextures().Count());
                        file="texture-"+texture.Id+".png";
                        try {
                            var nativeFile=surfaces.TryExport(texture);
                            if(nativeFile!=null){file=nativeFile;textureIdentities[file]=SurfaceTexturePrototype.Hash(Path.Combine(output,file));}
                            else{var name=file;texturePreparation.ExportDeferred(texture,Path.Combine(output,name),identity=>textureIdentities[name]=identity);textureIdentities[name]=null!;}
                            textureFiles.Add(texture.Id,file);
                        } catch(Exception e){warnings.Add(texture.Name+": "+e.Message);slots[slot.Item1]=null;continue;}
                    }
                    object? mipChain=null;
                    if(!file.EndsWith(".dds") && (slot.Item1 is "base" or "baseMasked" or "chameleonMask" or "detail" or "detail2" or "detailOverlay" or "emissive" or "emissiveDetail" or "detail3" or "overlay" or "overlayDetail" or "overlayMultiply" or "watercolor" or "foam" or "foamDetail")) {
                        if(!authoredMipChains.TryGetValue(texture.Id,out mipChain)) {
                            mipChain=TexturePreparation.ExportAuthoredMips(texture,Path.Combine(output,$"mips-{texture.Id}.bin"));
                            authoredMipChains.Add(texture.Id,mipChain);
                        }
                    }
                    slots[slot.Item1]=new {url=file,tiling=new[]{binding.Tiling.X,binding.Tiling.Y},gamma=texture.Gamma,mipChain};
                }
                var terrain=TerrainMaterials.Export(cache,material.Id,texture=>{
                    if(!textureFiles.TryGetValue(texture.Id,out var file)){
                        file="texture-"+texture.Id+".png";var name=file;
                        texturePreparation.ExportDeferred(texture,Path.Combine(output,name),identity=>textureIdentities[name]=identity);textureIdentities[name]=null!;
                        textureFiles.Add(texture.Id,file);
                    }
                    if(!authoredMipChains.TryGetValue(texture.Id,out var mipChain)){
                        mipChain=TexturePreparation.ExportAuthoredMips(texture,Path.Combine(output,$"mips-{texture.Id}.bin"),cache);
                        authoredMipChains.Add(texture.Id,mipChain);
                    }
                    return new{url=file,gamma=texture.Gamma,mipChain};
                },warnings,(bitmap,id)=>NativeLightingAssets.ExportObjectCube(cache,cubeGestalt.Value,cubeLayout.Value,bitmap,id,output,"query-terrain-cube"));
                var nativeParameters=MaterialLighting.Extract(cache,material.Id);
                foreach(var sky in skies.Values)if(sky.RequiredTextures.TryGetValue(material.Id,out var required)&&required.Any(name=>slots[name]==null)){sky.Materials.Remove(material.Id);warnings.Add("Sky material missing required texture: "+material.Name);}
                materialData.Add(new {name=material.Name,alphaMode=material.AlphaMode,baseMap=slots["base"],baseMaskedMap=slots["baseMasked"],chameleonMaskMap=slots["chameleonMask"],normalMap=slots["normal"],normalDetailMap=slots["normalDetail"],normalDetailMaskMap=slots["normalDetailMask"],emissiveMap=slots["emissive"],emissiveDetailMap=slots["emissiveDetail"],heightMap=slots["height"],opacityMap=slots["opacity"],detailMap=slots["detail"],detail2Map=slots["detail2"],detailOverlayMap=slots["detailOverlay"],noiseAMap=slots["noiseA"],noiseBMap=slots["noiseB"],plasmaMaskMap=slots["plasmaMask"],cookMaterialMap=slots["cookMaterial"],specularMap=slots["specular"],colorMaskMap=slots["colorMask"],detail3Map=slots["detail3"],overlayMap=slots["overlay"],overlayDetailMap=slots["overlayDetail"],overlayMultiplyMap=slots["overlayMultiply"],warpMap=slots["warp"],watercolorMap=slots["watercolor"],globalShapeMap=slots["globalShape"],foamMap=slots["foam"],foamDetailMap=slots["foamDetail"],terrain,nativeParameters});
            }
            texturePreparation.Report();
            Console.WriteLine("Assembling map surfaces");
            var parts=new List<object>();int vertexCount=0,indexCount=0;var bounds=new[]{new[]{float.PositiveInfinity,float.NegativeInfinity},new[]{float.PositiveInfinity,float.NegativeInfinity},new[]{float.PositiveInfinity,float.NegativeInfinity}};
            using(var vertices=new BinaryWriter(File.Create(Path.Combine(output,"vertices.bin"))))
            using(var indices=new BinaryWriter(File.Create(Path.Combine(output,"indices.bin"))))
            using(var lightVertices=new BinaryWriter(File.Create(Path.Combine(output,"lighting.bin"))))
            using(var tangentVertices=new BinaryWriter(File.Create(Path.Combine(output,"tangents.bin"))))
            foreach(var placement in scene.EnumerateGroupHierarchy().SelectMany(g=>g.ChildObjects))
            {
                if(placement.Object is not Model model)continue;
                var isSky=skies.TryGetValue(placement,out var skyLighting);
                foreach(var permutation in model.Regions.SelectMany(r=>objectPlacements.Contains(placement)?r.Permutations.Where(p=>p.IsInstanced).Concat(r.Permutations.Where(p=>!p.IsInstanced).Take(1)):r.Permutations))
                foreach(var meshId in permutation.MeshIndices)
                {
                    var mesh=model.Meshes[meshId];if(mesh==null||mesh.VertexCount==0)continue;
                    if(isSky&&!skyLighting!.DrawableMeshes.Contains(meshId)){warnings.Add("Sky mesh "+meshId+": unsupported vertex lighting stream");continue;}
                    if(isSky&&!mesh.Segments.Any(s=>s.Material!=null&&skyLighting!.Materials.Contains(s.Material.Id)))continue;
                    var transform=permutation.GetFinalTransform()*placement.Transform;
                    // Render-model vertices are stored in bind pose (model space). Native node matrices are
                    // current pose x render_model node inverse (identity at the default pose), so a static sky
                    // must not be moved by its root node's default transform (Ghost Town/Standoff root
                    // rotation -102.5 deg about Z put the sundisk at az -96 instead of the native az 7).
                    if(objectPlacements.Contains(placement) && mesh.BoneIndex is byte bone && bone<model.Bones.Count)
                        transform=model.GetBoneWorldTransform(bone)*transform;
                    if(!Matrix4x4.Invert(transform,out var inverse))throw new Exception("Invalid instance transform");
                    var normalTransform=Matrix4x4.Transpose(inverse);
                    var posTransform=mesh.PositionBounds.CreateExpansionMatrix()*transform;
                    var uvTransform=mesh.TextureBounds.CreateExpansionMatrix();
                    var positions=mesh.GetPositions().ToArray();var normals=mesh.GetNormals()?.ToArray();var uvs=mesh.GetTexCoords()?.ToArray();int startVertex=vertexCount;
                    var lightStream=isSky?skyLighting!.Bind(meshId,positions.Length):lighting==null?(-1,0,Array.Empty<byte>()):objectPlacements.Contains(placement)?lighting.Fallback(positions.Length):lighting.Bind(permutation,meshId,positions.Length);lighting?.ExportAtlas(lightStream.Item1,output);
                    if(isSky&&lightStream.Item2==3)lighting?.RecordSky(positions.Length);
                    for(int i=0;i<positions.Length;i++)
                    {
                        var p=Vector3.Transform(positions[i],posTransform);var n=normals==null?Vector3.UnitZ:Vector3.Normalize(Vector3.TransformNormal(normals[i],normalTransform));var uv=uvs==null?Vector2.Zero:Vector2.Transform(uvs[i],uvTransform);
                        var values=new[]{p.X,p.Y,p.Z,n.X,n.Y,n.Z,uv.X,uv.Y};if(values.Any(v=>!float.IsFinite(v)))throw new Exception("Non-finite geometry");foreach(var v in values)vertices.Write(v);
                        BakedLighting.WriteVertex(lightVertices,lightStream,i);
                        foreach(var channel in new[]{mesh.VertexBuffer.TangentChannels,mesh.VertexBuffer.BinormalChannels}){
                            var tangent=Vector3.Zero;
                            if(channel.Count>0&&channel[0].Count>i){var source=channel[0][i];tangent=Vector3.TransformNormal(new Vector3(source.X,source.Y,source.Z),normalTransform);if(tangent.LengthSquared()>1e-20f)tangent=Vector3.Normalize(tangent);}
                            if(!float.IsFinite(tangent.X)||!float.IsFinite(tangent.Y)||!float.IsFinite(tangent.Z))throw new Exception("Non-finite tangent frame");tangentVertices.Write(tangent.X);tangentVertices.Write(tangent.Y);tangentVertices.Write(tangent.Z);
                        }
                        if(!isSky)for(int a=0;a<3;a++){bounds[a][0]=Math.Min(bounds[a][0],values[a]);bounds[a][1]=Math.Max(bounds[a][1],values[a]);}vertexCount++;
                    }
                    foreach(var segment in mesh.Segments)
                    {
                        if(!isSky&&!objectPlacements.Contains(placement)&&lighting!.IsLightmapOnly(meshId,mesh.Segments.IndexOf(segment),segment))continue;
                        if(isSky&&(segment.Material==null||!skyLighting!.Materials.Contains(segment.Material.Id)))continue;
                        var triangleIndices=mesh.GetTriangleIndicies(segment).ToArray();if(triangleIndices.Length%3!=0)throw new Exception("Incomplete triangles");
                        foreach(var index in triangleIndices){if(index<0||index>=mesh.VertexCount)throw new Exception("Invalid triangle index");indices.Write((uint)(startVertex+index));}
                        parts.Add(new {start=indexCount,count=triangleIndices.Length,material=segment.Material==null?-1:materialIndex[segment.Material.Id],lightAtlas=lightStream.Item1,singleProbe=lightStream.Item2==4?lighting!.SingleProbe:-1,sky=isSky,reflectionCube=isSky||objectPlacements.Contains(placement)?null:reflections?.For(permutation,meshId),scenarioObject=objectPlacements.Contains(placement),scenarioPlacement=ScenarioObjects.Identities.GetValueOrDefault(placement),scenarioMesh=meshId,scenarioPermutation=permutation.Name,scenarioVertexStart=startVertex,scenarioVertexCount=positions.Length,model=model.OriginalPath});indexCount+=triangleIndices.Length;
                    }
                }
            }
            if(!objectsOnly)DecoratorAssets.Append(input,cache,output,texturePreparation,surfaces,textureFiles,textureIdentities,materialData,parts,ref vertexCount,ref indexCount,bounds,warnings);
            if(!objectsOnly && (indexCount==0||textureFiles.Count==0))throw new Exception("No textured geometry could be prepared.");
            Console.WriteLine("Map surfaces ready; preparing authored effects");
            // Equipment re-exports effect textures under the same names: one stage.
            var effectStage=objectsOnly?null:reuse.Stage("map-effects",new[]{"effects","equipment"},new[]{typeof(MapEffects),typeof(EquipmentAssets)},new object?[]{input,sourceHash},warnings,()=>{
                var exported=new MapEffects(cache,output,warnings).Export();
                Console.WriteLine("Preparing authored equipment assets");
                return new[]{exported,new EquipmentAssets(cache,output,warnings).Export()};});
            var effects=effectStage?[0];var equipmentAssets=effectStage?[1];
            Console.WriteLine("Preparing original camera and spatial lighting data");
            var cameraFx=objectsOnly?null:CameraEffects.Read(cache);
            var exposureWeight=objectsOnly?null:CameraEffects.ExportMeter(cache,output);
            var motionBlur=objectsOnly?null:CameraEffects.ReadMotionBlur(cache);
            object? performanceThrottle=null;if(!objectsOnly)try{performanceThrottle=DecoratorAssets.RuntimeThrottle(input);}catch(Exception e){warnings.Add("Performance throttle unavailable: "+e.Message);}
            var atmosphere=objectsOnly?null:AtmosphereData.Read(cache,AtmosphereData.FogTextureExporter(texturePreparation,surfaces,textureFiles,textureIdentities,output,warnings));
            var lightingSpatial=objectsOnly?null:LightingSpatialAssets.Read(input);
            Console.WriteLine("Preparing original surface queries and object materials");
            var nativeLightingQuery=objectsOnly?null:reuse.Stage("native-lighting-query",new[]{"nativeLightingQuery"},new[]{typeof(NativeLightingAssets),typeof(ObjectMaterialCatalog)},new object?[]{input,sourceHash,catalogHash,neededMaterials.Order().ToArray()},null,()=>new[]{NativeLightingAssets.Export(input,output,true,objectMaterialCatalog,neededMaterials)})[0];
            Console.WriteLine("Preparing original Cook-Torrance lighting data");
            var cookLighting=objectsOnly?null:CookTorranceAssets.Export(cache,output);
            Console.WriteLine("Preparing original acoustics");object? acoustics=null;if(!objectsOnly)try{acoustics=AcousticsAssets.Export(input,output,sourceHash,warnings);}catch(Exception e){warnings.Add("Acoustics unavailable: "+e.Message);}
            Console.WriteLine("Preparing original effect sounds");object? effectSounds=null;if(!objectsOnly)try{effectSounds=EffectSoundAssets.Export(input,output,sourceHash,warnings);}catch(Exception e){warnings.Add("Effect sounds unavailable: "+e.Message);}
            Console.WriteLine("Writing prepared scene manifest");
            Console.WriteLine("Preparing original devices");object? devices=null;if(!objectsOnly)try{devices=DeviceAssets.Export(input,output,sourceHash,warnings);}catch(Exception e){warnings.Add("Devices unavailable: "+e.Message);}
Console.WriteLine("Preparing weapon state");object? weaponState=null;if(!objectsOnly)try{weaponState=WeaponStateAssets.Export(input,output,sourceHash,warnings);}catch(Exception e){warnings.Add("Weapon state unavailable: "+e.Message);}
Console.WriteLine("Preparing vehicle animations");object? vehicleAnimations=null;if(!objectsOnly)try{vehicleAnimations=VehicleAnimationAssets.Export(input,output,sourceHash,warnings);}catch(Exception e){warnings.Add("Vehicle animations unavailable: "+e.Message);}
Console.WriteLine("Preparing HUD shield meter");object? hudShield=null;if(!objectsOnly)try{hudShield=ChudShieldAssets.Export(input,output,sourceHash,warnings);}catch(Exception e){warnings.Add("HUD shield meter unavailable: "+e.Message);}
Console.WriteLine("Preparing HUD equipment");object? hudEquipment=null;if(!objectsOnly)try{hudEquipment=ChudEquipmentAssets.Export(input,output,sourceHash,warnings);}catch(Exception e){warnings.Add("HUD equipment unavailable: "+e.Message);}
Console.WriteLine("Preparing weapon viewfinders");object? viewfinders=null;if(!objectsOnly)try{viewfinders=ViewfinderAssets.Export(input,output,sourceHash,warnings);}catch(Exception e){warnings.Add("Weapon viewfinders unavailable: "+e.Message);}
Console.WriteLine("Preparing multiplayer palette");object? mpPalette=null;if(!objectsOnly)try{mpPalette=MultiplayerPaletteAssets.Export(input,output,sourceHash,warnings);}catch(Exception e){warnings.Add("Multiplayer palette unavailable: "+e.Message);}
            var result=new {schema="mcc-local-scene/v1",sourceMapHash=sourceHash,sourceFile=Path.GetFileName(input),extractor="reclaimer-36224d7a/v6",effects,scenarioObjectCount=objectPlacements.Count,scenarioObjectLimitations="Default scenario placements and first render permutation per region; moving objects, Forge overrides and named model variants are not reconstructed.",vertexStride=8,vertexCount,triangleCount=indexCount/3,vertices="vertices.bin",indices="indices.bin",bounds,parts,materials=materialData,textureIdentities,surfaceTextures=surfaces.Manifest,surfaceTexturePrototype=surfaces.Status,warnings,
                sky=new{schema="mcc-native-sky/v1",models=skies.Count,vertexLighting="float32-rgb",limitations="Single-sky coverage is partial: some shader permutations, soft-Z depth fade, periodic sky intensity/color, native atmosphere, and zone/PVS sky selection remain unresolved."},cameraFx,exposureWeight,motionBlur,performanceThrottle,atmosphere,lightingSpatial,nativeLightingQuery,cookLighting,acoustics,effectSounds,devices,weaponState,vehicleAnimations,hudShield,hudEquipment,viewfinders,mpPalette,reflections=reflections?.Manifest(),tangents=new{schema="mcc-tangent-frame/v1",vertices="tangents.bin",vertexStride=6},equipment=equipmentAssets,lighting=lighting?.Manifest(),sceneReuse=reuse.Manifest()};
            File.WriteAllText(Path.Combine(output,"scene.json"),JsonSerializer.Serialize(result));
            Console.WriteLine("Prepared "+vertexCount+" vertices, "+indexCount/3+" triangles and "+textureFiles.Count+" textures");return 0;
        }
        catch(Exception e){Console.Error.WriteLine(e.ToString());return 1;}
    }
}


