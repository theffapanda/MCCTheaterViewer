using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using TagTool.Cache;

// --tags OUTPUT_JSON SOUND_TAG... -- MAP...: native tag indices per installed map.
// --tag-index OUTPUT_JSON GROUP,... -- MAP...: every tag of those groups per installed map.
// --decode FSB SUBSOUND OUTPUT_WAV: PCM from the installed MCC bank through FMOD.
if(args.FirstOrDefault()=="--tags"){TagIndices.Export(args);return;}
if(args.FirstOrDefault()=="--tag-index"){TagIndices.ExportGroups(args);return;}
if(args.FirstOrDefault()=="--decode"){FsbDecode.Export(args);return;}
if(args.FirstOrDefault()=="--object-functions"){ObjectFunctions.Export(args);return;}
if(args.FirstOrDefault()=="--scenario-flags"){ScenarioFlagsExport.Export(args);return;}
throw new ArgumentException("Usage: --tags OUTPUT_JSON SOUND_TAG... -- MAP... | --tag-index OUTPUT_JSON GROUP,... -- MAP... | --decode FSB SUBSOUND OUTPUT_WAV");

static class TagIndices
{
    public static void Export(string[] args)
    {
        var split=Array.IndexOf(args,"--");
        if(split<3||split==args.Length-1)throw new ArgumentException("Usage: --tags OUTPUT_JSON SOUND_TAG... -- MAP...");
        var names=args[2..split];var maps=new List<object>();
        foreach(var map in args[(split+1)..])
        {
            string hash;using(var file=File.OpenRead(map))hash=Convert.ToHexString(SHA256.HashData(file)).ToLowerInvariant();
            var cache=GameCache.Open(map);
            var tags=new Dictionary<string,int?>();
            foreach(var name in names)
            {
                var matches=cache.TagCache.NonNull().Where(t=>t.Group.Tag.ToString()=="snd!"&&t.Name==name).ToArray();
                if(matches.Length>1)throw new InvalidDataException($"Duplicate sound tag {name} in {map}");
                tags[name]=matches.Length==1?matches[0].Index:null;
            }
            maps.Add(new{map=Path.GetFileNameWithoutExtension(map),sha256=hash,tags});
            Console.WriteLine($"{Path.GetFileName(map)} {string.Join(" ",tags.Select(t=>t.Value?.ToString()??"-"))}");
        }
        File.WriteAllText(args[1],JsonSerializer.Serialize(new{schema="halo3-sound-tag-indices/v1",maps},new JsonSerializerOptions{WriteIndented=true}));
    }

    public static void ExportGroups(string[] args)
    {
        if(args.Length<5||args[3]!="--")throw new ArgumentException("Usage: --tag-index OUTPUT_JSON GROUP,... -- MAP...");
        var groups=args[2].Split(',').ToHashSet();var maps=new List<object>();
        foreach(var map in args[4..])
        {
            string hash;using(var file=File.OpenRead(map))hash=Convert.ToHexString(SHA256.HashData(file)).ToLowerInvariant();
            var cache=GameCache.Open(map);
            var tags=cache.TagCache.NonNull().Where(t=>groups.Contains(t.Group.Tag.ToString())).Select(t=>new{index=t.Index,group=t.Group.Tag.ToString(),name=t.Name}).ToArray();
            maps.Add(new{map=Path.GetFileNameWithoutExtension(map),sha256=hash,tags});
            Console.WriteLine($"{Path.GetFileName(map)} {tags.Length}");
        }
        File.WriteAllText(args[1],JsonSerializer.Serialize(new{schema="halo3-tag-index/v1",maps}));
    }
}

// --object-functions OUTPUT_JSON MAP...: cached object function blocks of every eqip tag.
// Packaging rewrites source function data, so audio gating reads the cache.
static class ObjectFunctions
{
    public static void Export(string[] args)
    {
        var maps=new List<object>();
        foreach(var map in args[2..])
        {
            string hash;using(var file=File.OpenRead(map))hash=Convert.ToHexString(SHA256.HashData(file)).ToLowerInvariant();
            var cache=GameCache.Open(map);
            using var stream=cache.OpenCacheRead();
            var tags=new List<object>();
            foreach(var tag in cache.TagCache.NonNull().Where(t=>t.Group.Tag.ToString()=="eqip"))
            {
                var definition=cache.Deserialize<TagTool.Tags.Definitions.Equipment>(stream,tag);
                // Field names differ between TagTool revisions; keep every scalar field by name.
                tags.Add(new{index=tag.Index,name=tag.Name,functions=definition.Functions.Select(f=>f.GetType().GetFields().ToDictionary(x=>x.Name,x=>{var v=x.GetValue(f);return v switch{TagTool.Common.StringId s=>(object?)cache.StringTable.GetString(s),TagTool.Tags.TagFunction t=>Convert.ToHexString(t.Data??Array.Empty<byte>()),Enum e=>Convert.ToInt64(e),_=>v is float||v is int||v is short||v is byte||v is uint?v:v?.ToString()};}))});
            }
            maps.Add(new{map=Path.GetFileNameWithoutExtension(map),sha256=hash,tags});
            Console.WriteLine($"{Path.GetFileName(map)} {tags.Count}");
        }
        File.WriteAllText(args[1],JsonSerializer.Serialize(new{schema="halo3-equipment-functions/v1",maps}));
    }
}

// --scenario-flags OUTPUT_JSON MAP...: raw scnr word +2 (flags) of each map.
// MCC 18019D564 picks the first team instead of the CTF/Assault defending team
// when global scenario +2 bit 1 is set.
static class ScenarioFlagsExport
{
    public static void Export(string[] args)
    {
        var maps=new List<object>();
        foreach(var map in args[2..])
        {
            string hash;using(var file=File.OpenRead(map))hash=Convert.ToHexString(SHA256.HashData(file)).ToLowerInvariant();
            var cache=GameCache.Open(map);
            using var stream=cache.OpenCacheRead();
            var tags=cache.TagCache.NonNull().Where(t=>t.Group.Tag.ToString()=="scnr").ToArray();
            var rows=new List<object>();
            foreach(var tag in tags)
            {
                var definition=cache.Deserialize<TagTool.Tags.Definitions.Scenario>(stream,tag);
                var fields=definition.GetType().GetFields().Where(f=>f.Name.Contains("Flags")||f.Name=="Type"||f.Name=="MapType").ToDictionary(f=>f.Name,f=>{var v=f.GetValue(definition);return v is Enum e?(object)new{value=Convert.ToInt64(e),name=e.ToString()}:v?.ToString();});
                rows.Add(new{index=tag.Index,name=tag.Name,fields});
            }
            maps.Add(new{map=Path.GetFileNameWithoutExtension(map),sha256=hash,scenarios=rows});
            Console.WriteLine($"{Path.GetFileName(map)} {JsonSerializer.Serialize(rows)}");
        }
        File.WriteAllText(args[1],JsonSerializer.Serialize(new{schema="halo3-scenario-flags/v1",maps},new JsonSerializerOptions{WriteIndented=true}));
    }
}

static class FsbDecode
{
    const uint Version=0x00020111,OpenOnly=0x100,CreateStream=0x80,PcmBytes=4;
    [DllImport("fmod")] static extern int FMOD_System_Create(out IntPtr system,uint version);
    [DllImport("fmod")] static extern int FMOD_System_SetOutput(IntPtr system,int output);
    [DllImport("fmod")] static extern int FMOD_System_Init(IntPtr system,int channels,uint flags,IntPtr extra);
    [DllImport("fmod")] static extern int FMOD_System_CreateSound(IntPtr system,byte[] name,uint mode,IntPtr info,out IntPtr sound);
    [DllImport("fmod")] static extern int FMOD_System_Release(IntPtr system);
    [DllImport("fmod")] static extern int FMOD_Sound_GetNumSubSounds(IntPtr sound,out int count);
    [DllImport("fmod")] static extern int FMOD_Sound_GetSubSound(IntPtr sound,int index,out IntPtr sub);
    [DllImport("fmod")] static extern int FMOD_Sound_GetName(IntPtr sound,byte[] name,int length);
    [DllImport("fmod")] static extern int FMOD_Sound_GetFormat(IntPtr sound,out int type,out int format,out int channels,out int bits);
    [DllImport("fmod")] static extern int FMOD_Sound_GetDefaults(IntPtr sound,out float frequency,out int priority);
    [DllImport("fmod")] static extern int FMOD_Sound_GetLength(IntPtr sound,out uint length,uint unit);
    [DllImport("fmod")] static extern int FMOD_Sound_SeekData(IntPtr sound,uint pcm);
    [DllImport("fmod")] static extern int FMOD_Sound_ReadData(IntPtr sound,byte[] buffer,uint length,out uint read);
    [DllImport("fmod")] static extern int FMOD_Sound_GetLoopPoints(IntPtr sound,out uint start,uint startUnit,out uint end,uint endUnit);
    [DllImport("fmod")] static extern int FMOD_Sound_GetMode(IntPtr sound,out uint mode);
    static void Check(int result,string call){if(result!=0)throw new InvalidOperationException($"{call} failed: FMOD_RESULT {result}");}

    public static void Export(string[] args)
    {
        if(args.Length!=4)throw new ArgumentException("Usage: --decode FSB SUBSOUND OUTPUT_WAV");
        var index=int.Parse(args[2]);
        Check(FMOD_System_Create(out var system,Version),"System_Create");
        try
        {
            Check(FMOD_System_SetOutput(system,2),"System_SetOutput");
            Check(FMOD_System_Init(system,1,0,IntPtr.Zero),"System_Init");
            Check(FMOD_System_CreateSound(system,Encoding.UTF8.GetBytes(Path.GetFullPath(args[1])+"\0"),OpenOnly|CreateStream,IntPtr.Zero,out var bank),"CreateSound");
            Check(FMOD_Sound_GetNumSubSounds(bank,out var count),"GetNumSubSounds");
            if(index<0||index>=count)throw new ArgumentOutOfRangeException(nameof(index),$"Bank has {count} subsounds");
            Check(FMOD_Sound_GetSubSound(bank,index,out var sound),"GetSubSound");
            var nameBytes=new byte[256];Check(FMOD_Sound_GetName(sound,nameBytes,nameBytes.Length),"GetName");
            Check(FMOD_Sound_GetFormat(sound,out _,out var format,out var channels,out var bits),"GetFormat");
            Check(FMOD_Sound_GetDefaults(sound,out var frequency,out _),"GetDefaults");
            Check(FMOD_Sound_GetLength(sound,out var length,PcmBytes),"GetLength");
            // FMOD_SOUND_FORMAT_PCM16 = 2, PCMFLOAT = 5; readData returns the decoded stream.
            if(!(format==2&&bits==16||format==5&&bits==32))throw new InvalidDataException($"Unexpected decode format {format} bits {bits}");
            Check(FMOD_Sound_SeekData(sound,0),"SeekData");
            var pcm=new byte[length];uint total=0;
            while(total<length)
            {
                var chunk=new byte[Math.Min(65536u,length-total)];
                var result=FMOD_Sound_ReadData(sound,chunk,(uint)chunk.Length,out var read);
                Array.Copy(chunk,0,pcm,total,read);total+=read;
                if(result!=0||read==0)break;
            }
            if(total!=length)throw new InvalidDataException($"Decoded {total} of {length} PCM bytes");
            var name=Encoding.UTF8.GetString(nameBytes).TrimEnd('\0');
            // FMOD_TIMEUNIT_PCM = 2. Loop points are inclusive PCM frames.
            Check(FMOD_Sound_GetLoopPoints(sound,out var loopStart,2,out var loopEnd,2),"GetLoopPoints");
            Check(FMOD_Sound_GetMode(sound,out var mode),"GetMode");
            WriteWave(args[3],pcm,channels,(int)frequency,bits);
            Console.WriteLine(JsonSerializer.Serialize(new{subsound=index,name,channels,sampleRate=(int)frequency,bits,pcmBytes=length,frames=length/(uint)(channels*bits/8),loopStart,loopEnd,mode}));
        }
        finally{FMOD_System_Release(system);}
    }

    static void WriteWave(string path,byte[] pcm,int channels,int rate,int bits)
    {
        using var w=new BinaryWriter(File.Create(path));
        var block=channels*bits/8;
        w.Write(Encoding.ASCII.GetBytes("RIFF"));w.Write(36+pcm.Length);w.Write(Encoding.ASCII.GetBytes("WAVEfmt "));
        w.Write(16);w.Write((short)(bits==32?3:1));w.Write((short)channels);w.Write(rate);w.Write(rate*block);w.Write((short)block);w.Write((short)bits);
        w.Write(Encoding.ASCII.GetBytes("data"));w.Write(pcm.Length);w.Write(pcm);
    }
}
