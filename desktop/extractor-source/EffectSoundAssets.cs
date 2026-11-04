// SPDX-License-Identifier: GPL-3.0-or-later
// Sounds of the object damage-response effects (impact-dispatch.json objectResponseEffects), read
// from this map's own sound tags and decoded from the installed MCC FMOD bank. Writes
// effect-sounds.json and one WAV per bank subsound beside scene.json; returns its manifest entry.
//
// Effect part creation (tag_test 0x14045C580) starts a 'snd!' part as an impulse on the effect's
// object node (0x1404670B0) or at the part's location (0x14046AB30), and skips every sound part of
// an effect created without sounds (effect +4 bit 19): the generic transition effect of a damage
// response with flags bit 27 (0x140A712F6; the bit-29 alternative needs damage flag 0x200, which
// a replayed response's zeroed damage record never has).
//
// Definitions follow the replay-audio library's rules (desktop/tools/halo3-sound-tags.cjs
// soundDefinition), so the mixer plays them like library sounds:
//  gain = the gain range's upper end + class gain lower bound (the cache stores H3EK's gain base
//  +/- variance as base = H3EK base + variance and variance = -2 x H3EK variance, so the library's
//  "gain base + gain variance" is the cache gain base); function gain bounds = class gain bounds +
//  scale gain modifier bounds; range = playback minimum/maximum distance when the maximum is set,
//  else the class distance bounds; voices and priority from the class; equal random pitch bounds =
//  a fixed pitch in cents. Each permutation names its bank subsound by FSB sound hash (sfx.fsb.info,
//  then english.fsb.info for dialog); a missing or ambiguous hash leaves the sound unresolved, never
//  substituted. Permutations keep the cache order (H3EK lists some in another order).
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using TagTool.Cache;
using TagTool.Tags.Definitions;

internal static class EffectSoundAssets
{
    // Sound tags of every 'snd!' part of the response effects (generic, specific, delay).
    public static SortedSet<int> ResponseSounds(string dispatchPath)
    {
        var sounds=new SortedSet<int>();
        if(!File.Exists(dispatchPath))return sounds;
        using var doc=JsonDocument.Parse(File.ReadAllBytes(dispatchPath));
        var root=doc.RootElement;
        if(!root.TryGetProperty("objectResponseEffects",out var rows))return sounds;
        var effects=new HashSet<int>();
        foreach(var row in rows.EnumerateArray())foreach(var r in row.GetProperty("responses").EnumerateArray())
            foreach(var k in new[]{"generic","specific","delay"})if(r.TryGetProperty(k,out var v)&&v.ValueKind==JsonValueKind.Number)effects.Add(v.GetInt32());
        foreach(var d in root.GetProperty("definitions").EnumerateArray()){
            if(!effects.Contains(d.GetProperty("tagIndex").GetInt32()))continue;
            foreach(var ev in d.GetProperty("events").EnumerateArray())foreach(var p in ev.GetProperty("parts").EnumerateArray())
                if(p.GetProperty("group").GetString()=="snd!")sounds.Add(p.GetProperty("id").GetInt32());
        }
        return sounds;
    }

    // only: sound tag indices to export (null = the dispatch's response sounds). decode=false writes
    // definitions only (effect-sounds-audit.json), for comparison with the packaged library.
    public static object? Export(string map,string output,string sourceMapHash,List<string> warnings,ISet<int>? only=null,bool decode=true)
    {
        var wanted=only??ResponseSounds(Path.Combine(output,"impact-dispatch.json"));
        if(wanted.Count==0)return null;
        var cache=GameCache.Open(map);
        if(cache.Platform!=CachePlatform.MCC||cache.Version!=CacheVersion.Halo3Retail)throw new InvalidDataException("Halo 3 MCC sounds required.");
        using var stream=cache.OpenCacheRead();
        var tags=cache.TagCache.NonNull().ToArray();
        var gestalt=cache.Deserialize<SoundCacheFileGestalt>(stream,tags.Single(t=>t.Group.Tag.ToString()=="ugh!"));
        var classes=cache.Deserialize<SoundClasses>(stream,tags.Single(t=>t.Group.Tag.ToString()=="sncl")).Classes;
        var fmod=Path.GetFullPath(Path.Combine(Path.GetDirectoryName(Path.GetFullPath(map))!,"..","fmod","pc"));
        var banks=new[]{"sfx","english"}.Select(name=>new Bank(name,Path.Combine(fmod,name+".fsb"))).Where(b=>b.Rows!=null).ToArray();
        if(banks.Length==0||banks[0].Name!="sfx")throw new FileNotFoundException("Installed sfx.fsb bank not found beside the map",Path.Combine(fmod,"sfx.fsb"));
        var sounds=new SortedDictionary<int,object>();var unresolved=new List<object>();var needed=new SortedDictionary<string,(Bank bank,BankRow row)>(StringComparer.Ordinal);
        foreach(var tag in tags.Where(t=>t.Group.Tag.ToString()=="snd!"&&wanted.Contains(t.Index)))
        {
            string? Refuse(string reason){unresolved.Add(new{sound=tag.Index,name=tag.Name,reason});return null;}
            try
            {
                var sound=cache.Deserialize<Sound>(stream,tag);var r=sound.SoundReference;
                if(r==null){Refuse("no sound gestalt reference");continue;}
                var classIndex=(int)sound.SoundClass.Halo3Retail;
                if(classIndex<0||classIndex>=classes.Count){Refuse("sound class "+classIndex+" outside sound_classes");continue;}
                if(r.PlaybackParameterIndex<0||r.PlaybackParameterIndex>=gestalt.PlaybackParameters.Count){Refuse("playback parameters missing");continue;}
                if(r.PitchRangeIndex<0||r.PitchRangeCount<=0||r.PitchRangeIndex+r.PitchRangeCount>gestalt.PitchRanges.Count){Refuse("pitch ranges missing");continue;}
                var c=classes[classIndex];var playback=gestalt.PlaybackParameters[r.PlaybackParameterIndex];
                var scale=r.ScaleIndex>=0&&r.ScaleIndex<gestalt.Scales.Count?gestalt.Scales[r.ScaleIndex]:null;
                var variants=new List<object>();var missing=new List<string>();
                for(int range=0;range<r.PitchRangeCount;range++)
                {
                    var pitchRange=r.PitchRangeIndex+range;
                    var first=gestalt.GetFirstPermutationIndex(pitchRange,cache.Platform);var count=gestalt.GetPermutationCount(pitchRange,cache.Platform);
                    for(int k=0;k<count;k++)
                    {
                        var permutation=gestalt.Permutations[first+k];var hash=permutation.FsbSoundHash;
                        var bank=banks.FirstOrDefault(b=>b.Rows!.ContainsKey(hash));var matches=bank?.Rows![hash];
                        if(bank==null||matches!.Count!=1){missing.Add(hash.ToString("x"));continue;}
                        var id=bank.InfoHash[..12]+"-"+hash.ToString("x");needed[id]=(bank,matches[0]);
                        variants.Add(new{sample=id,gainDb=(float)permutation.EncodedGain,pitchRange=range});
                    }
                }
                if(missing.Count>0){Refuse("unmatched bank samples "+string.Join(",",missing));continue;}
                var d=playback.DistanceParameters;var pitch=playback.RandomPitchBounds;
                var definition=new Dictionary<string,object?>{
                    ["name"]=tag.Name,["variants"]=variants,["className"]=sound.SoundClass.Halo3Retail.ToString(),
                    ["gainDb"]=playback.GainBase+c.GainBounds.Lower,["gainVarianceDb"]=playback.GainVariance,
                    ["functionGainBoundsDb"]=new[]{c.GainBounds.Lower+(scale?.GainModifierBounds.Lower??0),c.GainBounds.Upper+(scale?.GainModifierBounds.Upper??0)},
                    ["functionGainBaseDb"]=c.GainBounds.Lower,
                    ["range"]=d.MaximumDistance>0?new[]{d.MinimumDistance,d.MaximumDistance}:new[]{c.DistanceBounds.Lower,c.DistanceBounds.Upper},
                    ["maxVoices"]=(int)c.MaxSoundsPerTag,["priority"]=(int)c.Priority};
                if(pitch.Lower==pitch.Upper&&pitch.Lower!=0)definition["pitchCents"]=(int)pitch.Lower;
                else if(pitch.Lower!=pitch.Upper)definition["randomPitchBoundsCents"]=new[]{(int)pitch.Lower,(int)pitch.Upper};
                sounds[tag.Index]=definition;
            }
            catch(Exception e){Refuse(e.Message);}
        }
        var samples=new SortedDictionary<string,object>(StringComparer.Ordinal);
        if(decode&&needed.Count>0)
        {
            var open=new Dictionary<Bank,FsbBank>();
            try
            {
                foreach(var (id,(bank,row)) in needed)
                {
                    try
                    {
                        if(!open.TryGetValue(bank,out var fsb))open[bank]=fsb=new FsbBank(bank.File);
                        var wav="effect-sound-"+bank.Name+"-"+row.Hash.ToString("x8")+".wav";
                        var pcm=fsb.Decode(row.Subsound,out var channels,out var rate,out var bits);
                        var frames=pcm.Length/(channels*bits/8);
                        if((long)frames*channels*2!=row.Pcm16Bytes)throw new InvalidDataException("decoded "+frames+" frames, bank row has "+row.Pcm16Bytes+" PCM16 bytes");
                        // Float decodes (Vorbis subsounds) are stored as PCM16, the bank rows' own sample width.
                        if(bits==32){var pcm16=new byte[pcm.Length/2];for(int i=0;i<pcm16.Length/2;i++)BitConverter.TryWriteBytes(pcm16.AsSpan(i*2),(short)Math.Clamp((int)MathF.Round(BitConverter.ToSingle(pcm,i*4)*32767f),-32768,32767));pcm=pcm16;bits=16;}
                        WriteWave(Path.Combine(output,wav),pcm,channels,rate,bits);
                        samples[id]=new{url=wav,duration=(double)frames/rate,channels,sampleRate=rate,loopStart=(double)row.LoopStart/rate,loopEnd=(double)row.LoopEnd/rate,bank=bank.Name+".fsb",subsound=row.Subsound,fsbSoundHash=row.Hash,source=row.Path};
                    }
                    catch(Exception e){warnings.Add("Effect sound sample "+row.Path+": "+e.Message);}
                }
            }
            finally{foreach(var fsb in open.Values)fsb.Dispose();}
        }
        var file=decode?"effect-sounds.json":"effect-sounds-audit.json";
        File.WriteAllText(Path.Combine(output,file),JsonSerializer.Serialize(new{schema="mcc-effect-sounds/v1",sourceMapHash,banks=banks.Select(b=>new{file=b.Name+".fsb",infoSha256=b.InfoHash,subsounds=b.Subsounds}).ToArray(),
            sounds=sounds.ToDictionary(p=>p.Key.ToString(),p=>p.Value),samples,unresolved}));
        return new{schema="mcc-effect-sounds/v1",url=file,sounds=sounds.Count,samples=samples.Count,unresolved=unresolved.Count};
    }

    record BankRow(int Subsound,uint Hash,uint Pcm16Bytes,uint Channels,uint LoopStart,uint LoopEnd,string Path);
    // <bank>.fsb.info: 280-byte rows in subsound order, u32 FSB sound hash, u32 PCM16 bytes, u32,
    // u32 channels, u32 loop start, u32 loop end (PCM frames), source path at +24.
    sealed class Bank
    {
        public readonly string Name,File,InfoHash="";public readonly int Subsounds;public readonly Dictionary<uint,List<BankRow>>? Rows;
        public Bank(string name,string file)
        {
            Name=name;File=file;if(!System.IO.File.Exists(file)||!System.IO.File.Exists(file+".info"))return;
            var info=System.IO.File.ReadAllBytes(file+".info");InfoHash=Convert.ToHexString(SHA256.HashData(info)).ToLowerInvariant();Subsounds=info.Length/280;Rows=new();
            for(int o=0,i=0;o+280<=info.Length;o+=280,i++){
                var row=new BankRow(i,BitConverter.ToUInt32(info,o),BitConverter.ToUInt32(info,o+4),BitConverter.ToUInt32(info,o+12),BitConverter.ToUInt32(info,o+16),BitConverter.ToUInt32(info,o+20),Encoding.Latin1.GetString(info,o+24,256).Split('\0')[0]);
                if(!Rows.TryGetValue(row.Hash,out var list))Rows[row.Hash]=list=new();list.Add(row);
            }
        }
    }

    static void WriteWave(string path,byte[] pcm,int channels,int rate,int bits)
    {
        using var w=new BinaryWriter(File.Create(path));var block=channels*bits/8;
        w.Write(Encoding.ASCII.GetBytes("RIFF"));w.Write(36+pcm.Length);w.Write(Encoding.ASCII.GetBytes("WAVEfmt "));
        w.Write(16);w.Write((short)(bits==32?3:1));w.Write((short)channels);w.Write(rate);w.Write(rate*block);w.Write((short)block);w.Write((short)bits);
        w.Write(Encoding.ASCII.GetBytes("data"));w.Write(pcm.Length);w.Write(pcm);
    }

    // The installed bank through the packaged fmod.dll (2.01.11), as desktop/tools/
    // announcer-audio-exporter --decode reads it for the library: PCM16 or PCM float.
    sealed class FsbBank:IDisposable
    {
        const uint Version=0x00020111,OpenOnly=0x100,CreateStream=0x80,PcmBytes=4;
        [DllImport("fmod")] static extern int FMOD_System_Create(out IntPtr system,uint version);
        [DllImport("fmod")] static extern int FMOD_System_SetOutput(IntPtr system,int output);
        [DllImport("fmod")] static extern int FMOD_System_Init(IntPtr system,int channels,uint flags,IntPtr extra);
        [DllImport("fmod")] static extern int FMOD_System_CreateSound(IntPtr system,byte[] name,uint mode,IntPtr info,out IntPtr sound);
        [DllImport("fmod")] static extern int FMOD_System_Release(IntPtr system);
        [DllImport("fmod")] static extern int FMOD_Sound_GetNumSubSounds(IntPtr sound,out int count);
        [DllImport("fmod")] static extern int FMOD_Sound_GetSubSound(IntPtr sound,int index,out IntPtr sub);
        [DllImport("fmod")] static extern int FMOD_Sound_GetFormat(IntPtr sound,out int type,out int format,out int channels,out int bits);
        [DllImport("fmod")] static extern int FMOD_Sound_GetDefaults(IntPtr sound,out float frequency,out int priority);
        [DllImport("fmod")] static extern int FMOD_Sound_GetLength(IntPtr sound,out uint length,uint unit);
        [DllImport("fmod")] static extern int FMOD_Sound_SeekData(IntPtr sound,uint pcm);
        [DllImport("fmod")] static extern int FMOD_Sound_ReadData(IntPtr sound,byte[] buffer,uint length,out uint read);
        static void Check(int result,string call){if(result!=0)throw new InvalidOperationException(call+" failed: FMOD_RESULT "+result);}
        readonly IntPtr system,bank;readonly int count;
        public FsbBank(string path)
        {
            Check(FMOD_System_Create(out system,Version),"System_Create");
            try
            {
                Check(FMOD_System_SetOutput(system,2),"System_SetOutput");Check(FMOD_System_Init(system,1,0,IntPtr.Zero),"System_Init");
                Check(FMOD_System_CreateSound(system,Encoding.UTF8.GetBytes(path+"\0"),OpenOnly|CreateStream,IntPtr.Zero,out bank),"CreateSound");
                Check(FMOD_Sound_GetNumSubSounds(bank,out count),"GetNumSubSounds");
            }
            catch{FMOD_System_Release(system);throw;}
        }
        public byte[] Decode(int index,out int channels,out int rate,out int bits)
        {
            if(index<0||index>=count)throw new ArgumentOutOfRangeException(nameof(index),"Bank has "+count+" subsounds");
            Check(FMOD_Sound_GetSubSound(bank,index,out var sound),"GetSubSound");
            Check(FMOD_Sound_GetFormat(sound,out _,out var format,out channels,out bits),"GetFormat");
            Check(FMOD_Sound_GetDefaults(sound,out var frequency,out _),"GetDefaults");rate=(int)frequency;
            Check(FMOD_Sound_GetLength(sound,out var length,PcmBytes),"GetLength");
            // FMOD_SOUND_FORMAT_PCM16 = 2, PCMFLOAT = 5; readData returns the decoded stream.
            if(!(format==2&&bits==16||format==5&&bits==32))throw new InvalidDataException("Unexpected decode format "+format+" bits "+bits);
            Check(FMOD_Sound_SeekData(sound,0),"SeekData");
            var pcm=new byte[length];uint total=0;var chunk=new byte[65536];
            while(total<length)
            {
                var result=FMOD_Sound_ReadData(sound,chunk,Math.Min((uint)chunk.Length,length-total),out var read);
                Array.Copy(chunk,0,pcm,total,read);total+=read;
                if(result!=0||read==0)break;
            }
            if(total!=length)throw new InvalidDataException("Decoded "+total+" of "+length+" PCM bytes");
            return pcm;
        }
        public void Dispose()=>FMOD_System_Release(system);
    }
}
