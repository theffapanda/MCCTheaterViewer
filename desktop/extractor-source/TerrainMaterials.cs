using System.IO;
// SPDX-License-Identifier: GPL-3.0-or-later
using Reclaimer.Blam.Common;
using Reclaimer.Blam.Halo3;
using Reclaimer.Geometry;
using Reclaimer.Drawing;
using Reclaimer.IO;

internal static class TerrainMaterials
{
    // exportCube writes a static environment_map cube (terrain rmdf environment_map
    // per_pixel -> environment_mapping_fx calc_environment_map_per_pixel_ps); without
    // it the cube stays an unsupported map.
    public static object? Export(ICacheFile cache,int tagId,Func<Texture,object> export,List<string>? warnings=null,Func<BitmapTag,int,Dictionary<string,object>>? exportCube=null)
    {
        var tag=cache.TagIndex[tagId];if(tag.ClassCode!="rmtr")return null;
        var shader=tag.ReadMetadata<ShaderTag>();
        if(shader.ShaderProperties.Count!=1)throw new InvalidDataException("Unsupported terrain property count: "+tag.TagName);
        var p=shader.ShaderProperties[0];var template=p.TemplateReference.Tag.ReadMetadata<RenderMethodTemplateTag>();
        var raw=tag.ReadMetadata<TerrainShader>().Properties[0].Maps;
        if(template.Usages.Count!=p.ShaderMaps.Count||raw.Count!=p.ShaderMaps.Count)throw new InvalidDataException("Terrain sampler count mismatch: "+tag.TagName);
        var maps=new List<object>();
        var unsupportedMaps=new List<object>();object? environmentCube=null;
        foreach(var (usage,i) in template.Usages.Select((usage,i)=>(usage,i))){
            var map=p.ShaderMaps[i];var state=raw[i];
            if(map.BitmapReference.TagId<0||state.BitmapIndex!=0||state.Extern!=0)throw new InvalidDataException("Unsupported terrain resource: "+tag.TagName+" / "+usage.Value);
            var bitmapTag=map.BitmapReference.Tag;var bitmap=bitmapTag.ReadMetadata<BitmapTag>();
            if(bitmap.Bitmaps.Count==1&&bitmap.Bitmaps[0].BitmapType==TextureType.CubeMap&&usage.Value=="environment_map"){
                // This sampler is a static reflection cubemap, not a terrain layer: the
                // authored cube itself (mcc-source-cube/v1), never the 2D array path.
                var cube=exportCube?.Invoke(bitmap,bitmapTag.Id);
                if(cube!=null&&!cube.ContainsKey("unsupported")){environmentCube=new{name=usage.Value,sourceMapIndex=i,sourceTag=bitmapTag.TagName,tagId=bitmapTag.Id,resource=cube};continue;}
                var reason=cube?["unsupported"] as string??"Static terrain environment cubemap rendering is unsupported";
                unsupportedMaps.Add(new{name=usage.Value,sourceMapIndex=i,sourceTag=bitmapTag.TagName,tagId=bitmapTag.Id,
                    bitmapType=bitmap.Bitmaps[0].BitmapType.ToString(),reason});
                warnings?.Add(tag.TagName+": static terrain environment cube not exported: "+reason+" ("+bitmapTag.TagName+")");
                continue;
            }
            if(bitmap.Bitmaps.Count!=1||bitmap.Bitmaps[0].BitmapType!=TextureType.Texture2D)throw new InvalidDataException("Terrain requires a 2D bitmap: "+bitmapTag.TagName);
            var index=state.Transform;
            if(index>=p.TilingData.Count)throw new InvalidDataException("Terrain transform index out of range: "+tag.TagName);
            var v=index>=0?p.TilingData[index]:default;
            var texture=new Texture{Id=bitmapTag.Id,ContentProvider=bitmap,Gamma=((IBitmap)bitmap).GetSubmapGamma(0)};
            maps.Add(new{name=usage.Value,sourceTag=bitmapTag.TagName,tagId=bitmapTag.Id,
                transform=index>=0?new[]{v.X,v.Y,v.Z,v.W}:new[]{1f,1f,0f,0f},
                addressU=state.Address&15,addressV=state.Address>>4,filter=(int)state.Filter,
                resource=export(texture)});
        }
        return new{schema="mcc-terrain-material/v1",sourceTag=tag.TagName,sourceGroup=tag.ClassCode,template=template.Usages.Select(u=>u.Value).ToArray(),maps,unsupportedMaps,environmentCube};
    }
}
internal class TerrainShader{[Offset(40)]public BlockCollection<TerrainProperty> Properties{get;set;}=null!;}
[FixedSize(132)]internal class TerrainProperty{[Offset(16)]public BlockCollection<TerrainMap> Maps{get;set;}=null!;}
[FixedSize(28)]internal class TerrainMap{
    [Offset(16)]public short BitmapIndex{get;set;}
    [Offset(18)]public byte Address{get;set;}
    [Offset(19)]public byte Filter{get;set;}
    [Offset(21)]public byte Extern{get;set;}
    [Offset(22)]public sbyte Transform{get;set;}
}
