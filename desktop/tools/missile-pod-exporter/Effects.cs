using System.Reflection;
using System.IO;
using System.Security.Cryptography;
using System.Text.Json;
using Reclaimer.Blam.Common;

internal static class MissileEffects {
 public static void Export(string[] args) {
  // --effects MAPS_DIRECTORY REQUESTS_JSON OUTPUT_DIRECTORY EXTRACTOR_DIRECTORY
  if(args.Length!=5)throw new ArgumentException("--effects MAPS_DIRECTORY REQUESTS_JSON OUTPUT_DIRECTORY EXTRACTOR_DIRECTORY");
  var assembly=Assembly.LoadFrom(Path.Combine(Path.GetFullPath(args[4]),"MCCSceneExtractor.dll"));
  var type=assembly.GetType("MapEffects",true)!;
  var method=type.GetMethod("ExportFootContact")??throw new InvalidDataException("Effect export API absent");
  using var requests=JsonDocument.Parse(File.ReadAllText(args[2]));
  foreach(var request in requests.RootElement.EnumerateArray()){
   var map=request.GetProperty("map").GetString()!;
   var file=Path.Combine(args[1],map+".map");
   if(!File.Exists(file))file=Path.Combine(args[1],"REMOVED_"+map+".map");
   using var stream=File.OpenRead(file);
   var hash=Convert.ToHexString(SHA256.HashData(stream)).ToLowerInvariant();
   if(hash!=request.GetProperty("hash").GetString())throw new InvalidDataException("Map identity mismatch: "+map);
   var cache=CacheFactory.ReadCacheFile(file);
   var output=Path.Combine(args[3],hash[..12]);Directory.CreateDirectory(output);
   var definitions=new Dictionary<string,object>();var warnings=new List<string>();
   foreach(var route in request.GetProperty("effects").EnumerateObject()){
    var id=route.Value.GetProperty("id").GetInt32();
    var name=route.Value.GetProperty("name").GetString();
    var tag=cache.TagIndex.Single(t=>t.Id==id&&t.ClassCode=="effe"&&t.TagName==name);
    var exporter=Activator.CreateInstance(type,cache,output,warnings)!;
    // The exporter accepts any effe and returns its native particle descriptors;
    // no foot-contact binding or invented event is used here.
    definitions[route.Name]=method.Invoke(exporter,new object[]{tag})!;
   }
   if(warnings.Any(w=>w.Contains("Could not load")))throw new InvalidDataException(string.Join("\n",warnings));
   File.WriteAllText(Path.Combine(output,"effects.json"),JsonSerializer.Serialize(new {sourceMapHash=hash,request,definitions,warnings}));
   Console.WriteLine(map+": "+definitions.Count+" effect routes");
  }
 }
}
