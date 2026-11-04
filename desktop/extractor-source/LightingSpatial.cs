using System.IO;
using System.Security.Cryptography;
using System.Text.Json;
using TagTool.Cache;
using TagTool.Tags.Definitions;
using TagTool.Geometry.BspCollisionGeometry;
internal static class LightingSpatialAssets { public static object Read(string inputPath) {
var cache=GameCache.Open(inputPath);using var stream=cache.OpenCacheRead();
if(cache.Platform!=CachePlatform.MCC||cache.Version!=CacheVersion.Halo3Retail)throw new InvalidDataException("MCC Halo 3 required");
var scenario=cache.Deserialize<Scenario>(stream,cache.TagCache.NonNull().Single(t=>t.Group.Tag.ToString()=="scnr"));
object Probe(TagTool.Common.HalfRGBLightProbe p)=>new{directionHalf=p.DominantLightDirection,intensityHalf=p.DominantLightIntensity,shHalf=new[]{p.SHRed,p.SHGreen,p.SHBlue}};
var lightmaps=new List<object>();
if(scenario.Lightmap!=null){var lightmap=cache.Deserialize<ScenarioLightmap>(stream,scenario.Lightmap);
 foreach(var entry in lightmap.PerPixelLightmapDataReferences){if(entry.LightmapBspData==null)continue;var tag=entry.LightmapBspData;var data=cache.Deserialize<ScenarioLightmapBspData>(stream,tag);
  lightmaps.Add(new{bsp=data.BspIndex,tag=tag.Name,airprobes=data.Airprobes.Select((p,i)=>new{index=i,position=new[]{p.Position.X,p.Position.Y,p.Position.Z},flags=p.Flags,probe=Probe(p.LightProbe)}),singleProbes=data.InstancedGeometryLightProbes.Select(p=>Probe(p.LightProbe))});
 }
}
float[] P(Plane p)=>new[]{p.Value.I,p.Value.J,p.Value.K,p.Value.Distance};
var bsps=new List<object>();
foreach(var (entry,index) in scenario.StructureBsps.Select((v,i)=>(v,i))){
 var tag=entry.StructureBsp;var bsp=cache.Deserialize<ScenarioStructureBsp>(stream,tag);var resource=cache.ResourceCache.GetStructureBspTagResources(bsp.CollisionBspResource)??throw new InvalidDataException("Missing BSP resource");
 int[][] nodes;float[][] planes;int bits;
 if(resource.CollisionBsps.Count==1){var c=resource.CollisionBsps[0];bits=24;nodes=c.Bsp3dNodes.Select(n=>new[]{(short)n.Plane,(n.BackChild<<8)>>8,(n.FrontChild<<8)>>8}).ToArray();planes=c.Planes.Select(P).ToArray();}
 else if(resource.LargeCollisionBsps.Count==1){var c=resource.LargeCollisionBsps[0];bits=32;nodes=c.Bsp3dNodes.Select(n=>new[]{n.Plane,n.BackChild,n.FrontChild}).ToArray();planes=c.Planes.Select(P).ToArray();}
 else throw new InvalidDataException("Ambiguous collision tree");
 var leaves=bsp.Leaves.Select(l=>(int)l.ClusterNew).ToArray();
 foreach(var n in nodes){if(n[0]<0||n[0]>=planes.Length)throw new InvalidDataException("Plane index");foreach(var child in n.Skip(1)){if(child>=0&&child>=nodes.Length)throw new InvalidDataException("Node index");if(child<0&&child!=-1&&(child&(bits==24?0x7fffff:0x7fffffff))>=leaves.Length)throw new InvalidDataException("Leaf index");}}
 bsps.Add(new{index,tag=tag.Name,childBits=bits,nodes,planes,leaves,portals=bsp.ClusterPortals.Select(p=>new{back=p.BackCluster,front=p.FrontCluster,plane=p.PlaneIndex,center=new[]{p.Centroid.X,p.Centroid.Y,p.Centroid.Z},radius=p.BoundingRadius,vertices=p.Vertices.Select(v=>new[]{v.Position.X,v.Position.Y,v.Position.Z})}),clusters=bsp.Clusters.Select(c=>new{sky=c.ScenarioSkyIndex,atmosphere=c.AtmosphereIndex,cameraFx=c.CameraFxIndex,portals=c.Portals.Select(p=>(int)p.PortalIndex),seams=c.SeamIndices.Count})});
}
using var input=File.OpenRead(inputPath);var output=new{schema="mcc-lighting-spatial/v1",sourceMapHash=Convert.ToHexString(SHA256.HashData(input)).ToLowerInvariant(),bsps,lightmaps};return output;
}}
