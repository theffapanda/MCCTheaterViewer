// SPDX-License-Identifier: GPL-3.0-or-later
using System.IO;
using System.Text.Json;
using Reclaimer.Blam.Common;
using Reclaimer.Blam.Halo3;
using Reclaimer.Geometry;
using System.Numerics;
using Reclaimer.IO;
using Reclaimer.Blam.Utilities;

// Preserve native argument names and shader permutations for capture comparison.
// This diagnostic does not substitute one captured material's values globally.
internal static class MaterialLighting
{
    // render_method groups that world geometry, scenario objects and skies bind
    // (shader, halogram, decal, terrain, foliage, water, custom, cortana, black,
    // z-only). All share the render_method header that ShaderTag reads.
    public static readonly HashSet<string> WorldGroups = new() { "rmsh", "rmhg", "rmd ", "rmtr", "rmfl", "rmw ", "rmcs", "rmct", "rmbk", "rmzo" };
    public static TextureMapping? Detail(ICacheFile cache, int tagId)
        => Map(cache, tagId, "detail_map");
    public static TextureMapping? Map(ICacheFile cache, int tagId, string usage)
    {
        var tag=cache.TagIndex[tagId];if(tag.ClassCode!="rmsh"&&tag.ClassCode!="rmhg"&&tag.ClassCode!="rmtr"&&tag.ClassCode!="rmfl"&&tag.ClassCode!="rmw "&&tag.ClassCode!="rmcs")return null;
        var shader=tag.ReadMetadata<ShaderTag>();if(shader.ShaderProperties.Count!=1)return null;
        var p=shader.ShaderProperties[0];var template=p.TemplateReference.Tag.ReadMetadata<RenderMethodTemplateTag>();
        var index=template.Usages.ToList().FindIndex(u=>u.Value==usage);
        if(index<0||index>=p.ShaderMaps.Count||p.ShaderMaps[index].BitmapReference.TagId<0)return null;
        var bitmapTag=p.ShaderMaps[index].BitmapReference.Tag;var bitmap=bitmapTag.ReadMetadata<BitmapTag>();
        var argument=template.Arguments.ToList().FindIndex(a=>a.Value==usage);
        var tile=argument>=0?p.TilingData[argument]:default;
        return new TextureMapping {Texture=new Texture {Id=bitmapTag.Id,ContentProvider=bitmap,Gamma=((Reclaimer.Drawing.IBitmap)bitmap).GetSubmapGamma(0)},Tiling=argument>=0?new Vector2(tile.X,tile.Y):Vector2.One};
    }
    public static object? Extract(ICacheFile cache, int tagId)
    {
        var tag = cache.TagIndex[tagId];
        if (!WorldGroups.Contains(tag.ClassCode)) return null;
        if (tag.ClassCode is "rmsh" or "rmhg" or "rmd " or "rmtr") return ExtractChecked(cache, tag);
        // Groups added after the first four: callers convert whole maps without a
        // guard, so a layout this reader cannot prove is reported, not thrown.
        try { return ExtractChecked(cache, tag); }
        catch (Exception e) when (e is InvalidDataException or InvalidOperationException or ArgumentException or IndexOutOfRangeException or NullReferenceException)
        {
            return new { schema = "mcc-material-parameters/v1", sourceTag = tag.TagName, sourceGroup = tag.ClassCode, unsupported = e.Message,
                arguments = Array.Empty<object>(), categories = Array.Empty<object>(), booleans = Array.Empty<object>(), integers = Array.Empty<object>(), animations = Array.Empty<object>(), diffuseCoefficient = 1f };
        }
    }
    static object? ExtractChecked(ICacheFile cache, IIndexItem tag)
    {
        var shader = tag.ReadMetadata<ShaderTag>();
        if (shader.ShaderProperties.Count != 1) return null;
        var property = shader.ShaderProperties[0];
        var template = property.TemplateReference.Tag.ReadMetadata<RenderMethodTemplateTag>();
        if (template.Arguments.Count != property.TilingData.Count)
            throw new InvalidDataException("Native material argument count mismatch: " + tag.TagName);
        var arguments = template.Arguments.Select((a, i) => new {
            name = a.Value,
            value = new[] { property.TilingData[i].X, property.TilingData[i].Y, property.TilingData[i].Z, property.TilingData[i].W }
        }).ToArray();
        var diffuse = arguments.FirstOrDefault(a => a.name == "diffuse_coefficient")?.value[0] ?? 1f;
        var definition=shader.RenderMethodDefinitionReference.Tag.ReadMetadata<RenderMethodDefinitionTag>();
        var categories=shader.ShaderOptions.Select((o,i)=>new {name=definition.Categories[i].Name.Value,value=definition.Categories[i].Options[o.OptionIndex].Name.Value}).ToArray();
        if (!float.IsFinite(diffuse) || diffuse < 0)
            throw new InvalidDataException("Invalid native diffuse coefficient: " + tag.TagName);
        var compiled=tag.ReadMetadata<AnimatedShader>().Properties[0];
        var constantNames=property.TemplateReference.Tag.ReadMetadata<MaterialConstantNames>();
        if(constantNames.Booleans.Count>32||constantNames.Integers.Count!=compiled.Integers.Count)
            throw new InvalidDataException("Native integer/boolean material constant layout mismatch: "+tag.TagName);
        var booleans=constantNames.Booleans.Select((name,i)=>new{name=name.Name.Value,value=(compiled.Booleans&(1u<<i))!=0}).ToArray();
        var integers=constantNames.Integers.Select((name,i)=>new{name=name.Name.Value,value=compiled.Integers[i].Value}).ToArray();
        var animationBindings=new Dictionary<string,HashSet<int>>();
        foreach(var pass in compiled.Passes)foreach(var range in new[]{(pass.Texture,true),(pass.Vertex,false),(pass.Pixel,false)}){
            var begin=range.Item1&1023;var count=range.Item1>>10;
            for(var i=begin;i<begin+count;i++){
                if(i>=compiled.Routes.Count)throw new InvalidDataException("Invalid material animation route");var route=compiled.Routes[i];
                if(route.Function>=compiled.Functions.Count)continue;
                var names=range.Item2?template.Usages:template.Arguments;
                if(route.Source>=names.Count)throw new InvalidDataException("Invalid material animation source");var name=names[route.Source].Value;
                if(!animationBindings.TryGetValue(name,out var list))animationBindings[name]=list=new();list.Add(route.Function);
            }
        }
        var animations=animationBindings.Select(p=>new{name=p.Key,functions=p.Value.Order().Select(index=>{var f=compiled.Functions[index];
            if(f.Size<0||f.Size>65536)throw new InvalidDataException("Invalid material function length");
            using var reader=cache.CreateReader(cache.DefaultAddressTranslator);reader.Seek(f.Data.Address,SeekOrigin.Begin);
            return new{type=f.Type,input=f.Input.Value,range=f.Range.Value,period=f.Period,data=Convert.ToBase64String(reader.ReadBytes(f.Size))};
        }).ToArray()}).ToArray();
        var fog=tag.ReadMetadata<MaterialFog>();
        return new { schema = "mcc-material-parameters/v1", sourceTag = tag.TagName, sourceGroup = tag.ClassCode, renderFlags=fog.Flags, customFogSettingIndex=fog.Setting,
            template = property.TemplateReference.Tag.TagName,
            options = shader.ShaderOptions.Select(o => o.OptionIndex).ToArray(),
            arguments, categories, booleans, integers, animations, diffuseCoefficient = diffuse };
    }

    public static void Inspect(string input, string output)
    {
        var cache = CacheFactory.ReadCacheFile(input);
        if (!cache.Metadata.IsMcc || cache.CacheType < CacheType.MccHalo3U4)
            throw new InvalidDataException("Material inspection requires an MCC Halo 3 cache.");
        var materials = new List<object>();
        var errors = new List<object>();
        foreach (var tag in cache.TagIndex.Where(t => WorldGroups.Contains(t.ClassCode)))
        {
            try
            {
                var shader = tag.ReadMetadata<ShaderTag>();
                var definition = shader.RenderMethodDefinitionReference.Tag.ReadMetadata<RenderMethodDefinitionTag>();
                var options = shader.ShaderOptions.Select((o, i) => new {
                    category = definition.Categories[i].Name.Value,
                    index = o.OptionIndex,
                    selected = definition.Categories[i].Options[o.OptionIndex].Name.Value
                }).ToArray();
                // Halo3MCC rmsh parameter layout: preserve authored sampler words
                // separately from the render-method template's texture slots.
                var samplers = tag.ReadMetadata<AnimatedShader>().Parameters
                    .Where(p => p.Kind == 0)
                    .Select(p => new { name = p.Name.Value, flags = p.BitmapFlags,
                        filterMode = p.FilterMode, comparison = p.Comparison,
                        addressMode = p.AddressMode, addressX = p.AddressX,
                        addressY = p.AddressY, anisotropy = p.Anisotropy,
                        externRttMode = p.ExternRttMode }).ToArray();
                var properties = shader.ShaderProperties.Select(p => {
                    var template = p.TemplateReference.Tag.ReadMetadata<RenderMethodTemplateTag>();
                    if (template.Arguments.Count != p.TilingData.Count || template.Usages.Count != p.ShaderMaps.Count)
                        throw new InvalidDataException("Template argument counts differ from material data.");
                    return new {
                        template = p.TemplateReference.Tag.TagName,
                        arguments = template.Arguments.Select((a, i) => new {
                            name = a.Value,
                            value = new[] { p.TilingData[i].X, p.TilingData[i].Y, p.TilingData[i].Z, p.TilingData[i].W }
                        }).ToArray(),
                        textures = template.Usages.Select((u, i) => new {
                            name = u.Value,
                            tagId = p.ShaderMaps[i].BitmapReference.TagId,
                            bitmap = p.ShaderMaps[i].BitmapReference.TagId < 0 ? null : p.ShaderMaps[i].BitmapReference.Tag.TagName,
                            bitmapMipCount = p.ShaderMaps[i].BitmapReference.TagId < 0 ? (byte?)null :
                                p.ShaderMaps[i].BitmapReference.Tag.ReadMetadata<BitmapTag>().Bitmaps[0].MipmapCount,
                            bitmapType = p.ShaderMaps[i].BitmapReference.TagId < 0 ? null :
                                p.ShaderMaps[i].BitmapReference.Tag.ReadMetadata<BitmapTag>().Bitmaps[0].BitmapType.ToString(),
                            bitmapCount = p.ShaderMaps[i].BitmapReference.TagId < 0 ? (int?)null :
                                p.ShaderMaps[i].BitmapReference.Tag.ReadMetadata<BitmapTag>().Bitmaps.Count,
                            transformArgumentIndex = p.ShaderMaps[i].TilingIndex
                        }).ToArray()
                    };
                }).ToArray();
                materials.Add(new { tagId = tag.Id, name = tag.TagName, sourceGroup=tag.ClassCode, options, samplers, properties, native = Extract(cache, tag.Id) });
            }
            catch (Exception e) { errors.Add(new { tagId = tag.Id, name = tag.TagName, error = e.Message }); }
        }
        Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(output))!);
        File.WriteAllText(output, JsonSerializer.Serialize(new {
            schema = "mcc-material-lighting-audit/v1", source = Path.GetFullPath(input),
            scope = "world render_method static tag arguments; runtime animation, object overrides and bound resources require capture comparison",
            materials, errors
        }, new JsonSerializerOptions { WriteIndented = true }));
        Console.WriteLine($"Material lighting audit: {materials.Count} materials, {errors.Count} errors: {output}");
        if (materials.Count == 0 || errors.Count != 0) throw new InvalidDataException("Material audit incomplete; inspect errors in report.");
    }
}
internal class AnimatedShader{[Offset(28)]public BlockCollection<AnimatedMaterialParameter> Parameters{get;set;}=null!;[Offset(40)]public BlockCollection<AnimatedMaterialProperties> Properties{get;set;}=null!;}
[FixedSize(132)]internal class AnimatedMaterialProperties{[Offset(40)]public BlockCollection<MaterialInteger> Integers{get;set;}=null!;[Offset(52)]public uint Booleans{get;set;}[Offset(68)]public BlockCollection<MaterialAnimationPass> Passes{get;set;}=null!;[Offset(80)]public BlockCollection<MaterialAnimationRoute> Routes{get;set;}=null!;[Offset(92)]public BlockCollection<MaterialFunction> Functions{get;set;}=null!;}
internal class MaterialConstantNames{[Offset(0x54)]public BlockCollection<MaterialConstantName> Integers{get;set;}=null!;[Offset(0x60)]public BlockCollection<MaterialConstantName> Booleans{get;set;}=null!;}
[FixedSize(4)]internal class MaterialConstantName{[Offset(0)]public StringId Name{get;set;}}
[FixedSize(4)]internal class MaterialInteger{[Offset(0)]public int Value{get;set;}}
[FixedSize(6)]internal class MaterialAnimationPass{[Offset(0)]public ushort Texture{get;set;}[Offset(2)]public ushort Vertex{get;set;}[Offset(4)]public ushort Pixel{get;set;}}
[FixedSize(4)]internal class MaterialAnimationRoute{[Offset(0)]public short Register{get;set;}[Offset(2)]public byte Function{get;set;}[Offset(3)]public byte Source{get;set;}}
[FixedSize(60)]internal class AnimatedMaterialParameter{
 [Offset(0)]public StringId Name{get;set;}
 [Offset(4)]public int Kind{get;set;}
 [Offset(0x20)]public short BitmapFlags{get;set;}
 [Offset(0x22)]public short FilterMode{get;set;}
 [Offset(0x24)]public short Comparison{get;set;}
 [Offset(0x26)]public short AddressMode{get;set;}
 [Offset(0x28)]public short AddressX{get;set;}
 [Offset(0x2A)]public short AddressY{get;set;}
 [Offset(0x2C)]public short Anisotropy{get;set;}
 [Offset(0x2E)]public short ExternRttMode{get;set;}
 [Offset(48)]public BlockCollection<MaterialFunction> Animations{get;set;}=null!;
}
[FixedSize(36)]internal class MaterialFunction{
 [Offset(0)]public int Type{get;set;}[Offset(4)]public StringId Input{get;set;}[Offset(8)]public StringId Range{get;set;}[Offset(12)]public float Period{get;set;}[Offset(16)]public int Size{get;set;}[Offset(28)]public Pointer Data{get;set;}
}
internal class MaterialFog { [Offset(0x34)] public ushort Flags {get;set;} [Offset(0x38)] public int Setting {get;set;} }

