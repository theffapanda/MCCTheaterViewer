// SPDX-License-Identifier: GPL-3.0-or-later
// Halo 3 MCC layouts checked against TagTool's versioned definitions and installed caches.
using System.IO;
using System.Numerics;
using System.Windows.Media.Imaging;
using Reclaimer.Blam.Common;
using Reclaimer.Blam.Halo3;
using Reclaimer.Blam.Utilities;
using Reclaimer.Geometry;
using Reclaimer.Geometry.Vectors;
using Reclaimer.IO;
using Reclaimer.Utilities;

internal sealed class MapEffects
{
    readonly ICacheFile cache;
    readonly string output;
    readonly List<string> warnings;
    readonly List<object> volumes = new(), particles = new();
    readonly List<object> weather = new();
    readonly List<object> nativeParticles = new();
    readonly List<object> areaScreenEffects = new();
    readonly List<object> lensFlares = new();
    readonly Dictionary<(int,int),string> textures = new();
    int placements, unsupported;
    bool dynamic, surfaceLocations;
    readonly List<string?> layerLocations = new();
    readonly List<int[]> layerRestrictions = new(); // [system camera mode, system environment] raw
    public MapEffects(ICacheFile cache,string output,List<string> warnings) { this.cache=cache;this.output=output;this.warnings=warnings; }
    MapEffects(ICacheFile cache,string output,List<string> warnings,Dictionary<(int,int),string> shared):this(cache,output,warnings){textures=shared;}
    public object ExportObject(IIndexItem tag)
    {
        dynamic=true;
        AddObject(tag,Vector3.Zero,Quaternion.Identity,1,"equipment:"+tag.Id);
        return new {schema="mcc-map-effects/v1",placements,volumes,particles,nativeParticles,areaScreenEffects,unsupported};
    }
    // Export a material-contact effect at a local origin. The posed foot and
    // ground basis are supplied by playback; this conversion never guesses them.
    public object ExportFootContact(IIndexItem tag)
    {
        if(!cache.Metadata.IsMcc || cache.CacheType<CacheType.MccHalo3U4)
            throw new InvalidDataException("Unsupported foot-contact map layout");
        if(tag.ClassCode!="effe")throw new InvalidDataException("Foot contact must reference an effe tag");
        dynamic=true;
        var effect=tag.ReadMetadata<FxEffect>();
        var decals=effect.Events.SelectMany((ev,eventIndex)=>ev.Parts
            .Where(part=>part.Type.IsValid&&part.Type.Tag.ClassCode=="decs")
            .Select(part=>new{eventIndex,tagId=part.Type.Tag.Id,path=part.Type.Tag.TagName,
                location=part.Location,environment=part.Environment,camera=part.Camera,
                localPosition=XYZ(part.Position.ToVector3()),part.Yaw,part.Pitch})).ToArray();
        ReadEffect(tag,Matrix4x4.Identity,null,new HashSet<int>(),"foot-contact:"+tag.Id);
        return new {schema="halo3-foot-contact-effect/v1",effectTag=tag.Id,effectPath=tag.TagName,
            nativeParticles,decals,unsupported,
            limitations="Particle layers need final posed foot and ground basis. Decal references are preserved but not decoded or rendered."};
    }
    public object ExportWeatherOnly()
    {
        if(!cache.Metadata.IsMcc || cache.CacheType<CacheType.MccHalo3U4)throw new InvalidDataException("Unsupported map weather layout");
        ReadWeather(cache.TagIndex.GetGlobalTag("scnr"));
        return new {schema="mcc-map-effects/v1",placements,volumes,particles,weather,unsupported,
            limitations="First-frame sky weather only; scenario effects load with the complete scene."};
    }
    public object Export()
    {
        if(!cache.Metadata.IsMcc || cache.CacheType<CacheType.MccHalo3U4)throw new InvalidDataException("Unsupported map effect layout");
        var scnr=cache.TagIndex.GetGlobalTag("scnr");
        var s=scnr.ReadMetadata<FxScenario>();
        Add(s.Placements,s.Palette,"effects");
        // Effects can also be attached to visible scenery/devices.
        var objects=scnr.ReadMetadata<ScenarioTag>();
        var flags=scnr.ReadMetadata<PlacementVisibility>();
        AddObjects(objects.Scenery,objects.SceneryPalette,flags.Scenery,"scenery");
        AddObjects(objects.Machines,objects.MachinePalette,flags.Machines,"machines");
        AddObjects(objects.Controls,objects.ControlPalette,flags.Controls,"controls");
        ReadWeather(scnr);
        string? impactDispatch=null;
        try{impactDispatch=ExportImpactDispatch();}catch(Exception e){warnings.Add("Impact dispatch: "+e.Message);}
        // Scenario global screen effect (scenario +0x670; halo3.dll 0x1801C6584 reads index +0x67C
        // and accumulates element 0 with weight 1 into every view's area screen effect).
        object? globalScreenEffect=null;
        try{
            var global=scnr.ReadMetadata<ScenarioScreenEffect>().Global;
            if(global.IsValid){
                if(global.Tag.ClassCode!="sefc")throw new InvalidDataException("Global screen effect is not sefc: "+global.Tag.ClassCode);
                globalScreenEffect=new{source=global.Tag.TagName,sefcTag=global.Tag.Id,definitions=ScreenEffectDefinitions(global.Tag)};
            }
        }catch(Exception e){warnings.Add("Global screen effect: "+e.Message);}
        return new {schema="mcc-map-effects/v1",placements,volumes,particles,weather,unsupported,impactDispatch,globalScreenEffect,lensFlares,
            limitations="Persistent scenario effects and sky-referenced weather emitters. Source profiles and sprites are preserved; particle collision and exact native weather simulation remain unverified."};
    }
    // Tables consumed by halo3.dll projectile_impact_effect (apply 0x8F454) and
    // projectile_object_impact_effect (0x8F878) -> 0x38B2A0 -> material lookup 0x2463B4.
    // Offsets are those the DLL reads: proj+0x8C material effects (obje ref @0x80),
    // +0x134 detonation started (@0x128), +0x1DC impact effect (@0x1D0),
    // +0x1EC object impact effect (@0x1E0); matg materials @0x464 (stride 0x170,
    // parent @+8, sweetener effects small/medium/large @+0xC0/+0xD0/+0xE0);
    // foot types stride 0x24 (sounds @+0xC, effects @+0x18), entries stride 0x28
    // (tag @0, secondary @0x10, runtime material @0x24, sweetener mode @0x26).
    public string ExportImpactDispatch()
    {
        static object? Ref(TagReference r)=>r.IsValid?new{id=r.Tag.Id,group=r.Tag.ClassCode,path=r.Tag.TagName}:null;
        var globals=cache.TagIndex.GetGlobalTag("matg").ReadMetadata<ImpactGlobals>();
        var materials=globals.Materials.Select((m,i)=>new{index=i,name=m.Name.Value,parent=(int)m.Parent,
            sweetenerEffects=new[]{Ref(m.SweetenerEffectSmall),Ref(m.SweetenerEffectMedium),Ref(m.SweetenerEffectLarge)}}).ToArray();
        var projectiles=new Dictionary<int,object>();var footTags=new SortedSet<int>();var effectTags=new SortedSet<int>();var detonationTags=new SortedSet<int>();
        void Effect(TagReference r){if(r.IsValid&&r.Tag.ClassCode=="effe")effectTags.Add(r.Tag.Id);}
        foreach(var tag in cache.TagIndex.Where(t=>t.ClassCode=="proj"))
        {
            var p=tag.ReadMetadata<ImpactProjectile>();
            if(p.MaterialEffects.IsValid&&p.MaterialEffects.Tag.ClassCode!="foot")throw new InvalidDataException("Projectile material effects is not foot: "+tag.TagName);
            if(p.MaterialEffects.IsValid)footTags.Add(p.MaterialEffects.Tag.Id);
            Effect(p.DetonationStarted);Effect(p.ImpactEffect);Effect(p.ObjectImpactEffect);
            // Detonation effects selected by 0x18038AE84 (datum +0x144 airborne, +0x154 ground,
            // +0x184 super). Referenced only: their sefc parts are in areaScreenEffects below.
            foreach(var r in new[]{p.DetonationAirborne,p.DetonationGround,p.SuperDetonation})if(r.IsValid&&r.Tag.ClassCode=="effe")detonationTags.Add(r.Tag.Id);
            projectiles[tag.Id]=new{tagIndex=tag.Id,path=tag.TagName,materialEffects=Ref(p.MaterialEffects),detonationStarted=Ref(p.DetonationStarted),impactEffect=Ref(p.ImpactEffect),objectImpactEffect=Ref(p.ObjectImpactEffect),
                detonationAirborne=Ref(p.DetonationAirborne),detonationGround=Ref(p.DetonationGround),superDetonation=Ref(p.SuperDetonation)};
        }
        // Biped footsteps: frame event 0x37F74C -> 0x37F3D8 -> 0x245FF4 -> 0x2463B4. 0x37F3D8 reads the
        // definition's material effects (obje +0x80, datum +0x8C), sweetener size (obje +0x1A, 0x2463B4
        // argument 8) and contact points (bipd +0x3F0, stride 4 marker string ids, indexed by foot).
        // Only material-effect types 0/1/3/7 (walk, run, both-feet shuffle, body impact) are reachable
        // from frame events, so only those types' effects join `definitions`.
        var footstepUnits=new List<object>();var footstepFoot=new HashSet<int>();var footstepUnitTags=new List<int>();var projectileFoot=new HashSet<int>(footTags);
        foreach(var tag in cache.TagIndex.Where(t=>t.ClassCode=="bipd"))
        {
            try{
                var u=tag.ReadMetadata<FootstepBiped>();
                if(u.MaterialEffects.IsValid&&u.MaterialEffects.Tag.ClassCode!="foot")throw new InvalidDataException("Biped material effects is not foot");
                if(u.MaterialEffects.IsValid){footTags.Add(u.MaterialEffects.Tag.Id);footstepFoot.Add(u.MaterialEffects.Tag.Id);}
                footstepUnits.Add(new{tagIndex=tag.Id,path=tag.TagName,materialEffects=Ref(u.MaterialEffects),sweetenerSize=(int)u.SweetenerSize,
                    contactPoints=u.ContactPoints.Select(c=>c.Marker.Value).ToArray()});
                footstepUnitTags.Add(tag.Id);
            }catch(Exception e){warnings.Add("Footstep unit "+tag.TagName+": "+e.Message);}
        }
        bool CollectEffects(int foot,int type)=>projectileFoot.Contains(foot)||!footstepFoot.Contains(foot)||type is 0 or 1 or 3 or 7;
        foreach(var m in globals.Materials)foreach(var r in new[]{m.SweetenerEffectSmall,m.SweetenerEffectMedium,m.SweetenerEffectLarge})Effect(r);
        // Barrel firing effects read by 0x366858: weap+0x43C barrels (stride 0x134),
        // barrel+0x128 firing effects (stride 0xC4), refs @+4/+0x14/+0x24/+0x34.
        var weapons=new List<object>();
        foreach(var tag in cache.TagIndex.Where(t=>t.ClassCode=="weap"))
        {
            var w=tag.ReadMetadata<FiringWeapon>();
            weapons.Add(new{weaponTagIndex=tag.Id,path=tag.TagName,barrels=w.Barrels.Select(b=>new{flags=b.Flags,firingEffects=b.FiringEffects.Select(f=>{
                Effect(f.Firing);Effect(f.Misfire);Effect(f.Empty);Effect(f.Secondary);
                return new{shotCount=new[]{(int)f.ShotCountLower,(int)f.ShotCountUpper},firing=Ref(f.Firing),misfire=Ref(f.Misfire),empty=Ref(f.Empty),secondary=Ref(f.Secondary)};}).ToArray()}).ToArray()});
        }
        // Weapon object attachments (obje +0xBC, stride 0x20: type +0, marker +0x10, change colour +0x14,
        // primary/secondary scale +0x18/+0x1C), with their block index. halo3.dll 0x18034AD18 starts the
        // 'ligh' and 'lsnd' attachments with the object; 'effe' and 'lens' are per tick/frame: 0x18034AED8
        // creates an effect (0x18014D0B8: attached, scales from the object's functions) while the primary
        // scale function is active (0x1803463B0) and stops it (0x18014E568) when it is not, and 0x1802B5E50
        // submits a lens flare with input primary x secondary. Their effects join `definitions` (scale
        // functions included); their lens flares are weaponLensFlares. Viewer: slice/native-attachment-effects.js.
        static string Name(StringId id)=>Invalid(id)?"":id.Value;
        var weaponAttachments=new List<object>();var weaponLensTags=new SortedSet<int>();
        foreach(var tag in cache.TagIndex.Where(t=>t.ClassCode=="weap"))
        {
            try{
                var attachments=tag.ReadMetadata<FxObject>().Attachments.Select((a,index)=>(a,index)).Where(x=>x.a.Type.IsValid).Select(x=>{
                    var group=x.a.Type.Tag.ClassCode;if(group=="effe")Effect(x.a.Type);else if(group=="lens")weaponLensTags.Add(x.a.Type.Tag.Id);
                    return new{x.index,group,tagIndex=x.a.Type.Tag.Id,path=x.a.Type.Tag.TagName,marker=Name(x.a.Marker),changeColor=(int)x.a.ChangeColor,primary=Name(x.a.Primary),secondary=Name(x.a.Secondary)};}).ToArray();
                if(attachments.Length>0)weaponAttachments.Add(new{weaponTagIndex=tag.Id,path=tag.TagName,attachments});
            }catch(Exception e){warnings.Add("Weapon attachments "+tag.TagName+": "+e.Message);}
        }
        var weaponLensFlares=weaponLensTags.Select(id=>WeaponLensFlare(cache.TagIndex[id])).ToArray();
        var foot=new Dictionary<int,object>();
        foreach(var id in footTags)
        {
            var tag=cache.TagIndex[id];var me=tag.ReadMetadata<ImpactMaterialEffects>();
            object Entries(BlockCollection<ImpactMaterialEntry> block,bool effects)=>block.Select(e=>{if(effects){Effect(e.Tag);Effect(e.Secondary);}
                return new{material=(int)e.RuntimeMaterial,materialName=e.Material.Value,tag=Ref(e.Tag),secondary=Ref(e.Secondary),sweetenerMode=(int)e.Sweetener};}).ToArray();
            foot[id]=new{tagIndex=id,path=tag.TagName,types=me.Types.Select((t,i)=>new{type=i,sounds=Entries(t.Sounds,false),effects=Entries(t.Effects,CollectEffects(id,i))}).ToArray()};
        }
        // Damage section response effects of non-biped objects (ExportObjectResponseEffects) join
        // the definitions, so their particles export like impact effects.
        List<object> objectResponseEffects=new();
        try{objectResponseEffects=ExportObjectResponseEffects(effectTags);}catch(Exception e){warnings.Add("Object response effects: "+e.Message);}
        var definitions=new Dictionary<int,object>();var decalTags=new SortedSet<int>();
        foreach(var id in effectTags)
        {
            var tag=cache.TagIndex[id];var fx=new MapEffects(cache,output,new List<string>(),textures){dynamic=true,surfaceLocations=true};
            var effect=tag.ReadMetadata<FxEffect>();
            foreach(var ev in effect.Events)foreach(var p in ev.Parts)if(p.Type.IsValid&&p.Type.Tag.ClassCode=="decs")decalTags.Add(p.Type.Tag.Id);
            try{fx.ReadEffect(tag,Matrix4x4.Identity,null,new HashSet<int>(),"impact:"+id);}catch(Exception e){fx.Skip("impact:"+id,e.Message);}
            definitions[id]=new{tagIndex=id,path=tag.TagName,flags=effect.Flags,loop=(int)effect.Loop,
                events=effect.Events.Select(ev=>new{flags=ev.Flags,delay=new[]{ev.DelayLow,ev.DelayHigh},duration=new[]{ev.DurationLow,ev.DurationHigh},
                    parts=ev.Parts.Where(p=>p.Type.IsValid).Select(p=>new{group=p.Type.Tag.ClassCode,id=p.Type.Tag.Id,path=p.Type.Tag.TagName,location=(int)p.Location,environment=(int)p.Environment,
                        camera=(int)p.Camera,flags=(int)p.Flags,radius=new[]{p.RadiusLow,p.RadiusHigh},offset=XYZ(p.Position.ToVector3()),yaw=p.Yaw,pitch=p.Pitch,aScales=p.AScales,bScales=p.BScales}).ToArray(),
                    particleSystems=ev.Particles.Count}).ToArray(),
                locations=effect.Locations.Select(l=>l.Marker.Value).ToArray(),
                nativeParticles=fx.nativeParticles,layerLocations=fx.layerLocations,layerRestrictions=fx.layerRestrictions,unsupported=fx.warnings};
        }
        // Every effect holding area screen effect parts (directly or through nested effects),
        // keyed by effect tag: detonations, impacts, firing, shield collapse and equipment
        // effects all create sefc datums through effect part creation 0x1801546E4.
        var areaScreenEffects=new List<object>();var screenEffectTags=new HashSet<int>();
        foreach(var tag in cache.TagIndex.Where(t=>t.ClassCode=="effe"))
        {
            try{
                var parts=new List<object>();CollectScreenEffectParts(tag,false,0,new HashSet<int>(),parts);
                if(parts.Count==0)continue;
                var effect=tag.ReadMetadata<FxEffect>();screenEffectTags.Add(tag.Id);
                areaScreenEffects.Add(new{effectTag=tag.Id,path=tag.TagName,flags=effect.Flags,loop=(int)effect.Loop,
                    events=effect.Events.Select(ev=>new{flags=ev.Flags,delay=new[]{ev.DelayLow,ev.DelayHigh},duration=new[]{ev.DurationLow,ev.DurationHigh}}).ToArray(),parts});
            }catch(Exception e){warnings.Add("Area screen effects "+tag.TagName+": "+e.Message);}
        }
        object? damageResponses=null;
        try{damageResponses=ExportDamageResponses();}catch(Exception e){warnings.Add("Damage responses: "+e.Message);}
        var objectScreenEffects=new List<object>();
        try{objectScreenEffects=ExportObjectScreenEffects(screenEffectTags);}catch(Exception e){warnings.Add("Object screen effects: "+e.Message);}
        // Detonation effects (0x18038AE84: proj +0x184/+0x144/+0x154) with direct decal parts,
        // for the viewer's decal timeline only: event timing, decal parts and locations.
        var decalEffects=new List<object>();
        foreach(var id in detonationTags)
        {
            try{
                var tag=cache.TagIndex[id];var effect=tag.ReadMetadata<FxEffect>();
                if(!effect.Events.Any(ev=>ev.Parts.Any(p=>p.Type.IsValid&&p.Type.Tag.ClassCode=="decs")))continue;
                foreach(var ev in effect.Events)foreach(var p in ev.Parts)if(p.Type.IsValid&&p.Type.Tag.ClassCode=="decs")decalTags.Add(p.Type.Tag.Id);
                decalEffects.Add(new{tagIndex=id,path=tag.TagName,flags=effect.Flags,loop=(int)effect.Loop,
                    events=effect.Events.Select(ev=>new{flags=ev.Flags,delay=new[]{ev.DelayLow,ev.DelayHigh},duration=new[]{ev.DurationLow,ev.DurationHigh},
                        parts=ev.Parts.Where(p=>p.Type.IsValid&&p.Type.Tag.ClassCode=="decs").Select(p=>new{group=p.Type.Tag.ClassCode,id=p.Type.Tag.Id,path=p.Type.Tag.TagName,location=(int)p.Location,environment=(int)p.Environment}).ToArray()}).ToArray(),
                    locations=effect.Locations.Select(l=>l.Marker.Value).ToArray()});
            }catch(Exception e){warnings.Add("Detonation decals "+id+": "+e.Message);}
        }
        object? scenarioDecals=null;
        try{scenarioDecals=ExportScenarioDecals(decalTags);}catch(Exception e){warnings.Add("Scenario decals: "+e.Message);}
        object? decalSystems=null;
        try{decalSystems=ExportDecalSystems(decalTags);}catch(Exception e){warnings.Add("Decal systems: "+e.Message);}
        object? mapCollision=null;
        try{mapCollision=ExportMapCollision();}catch(Exception e){warnings.Add("Map collision: "+e.Message);}
        object? footstepGraphs=null;
        try{footstepGraphs=ExportFootstepGraphs(footstepUnitTags);}catch(Exception e){warnings.Add("Footstep graphs: "+e.Message);}
        var footsteps=new{schema="halo3-footstep-dispatch/v1",units=footstepUnits,graphs=footstepGraphs,
            nativeRoutines=new{dispatch="0x34B614",frameEvent="0x37F74C",spawn="0x37F3D8",materialEffects="0x245FF4",lookup="0x2463B4",relevance="0x181BA4",effect="0x14CFCC"}};
        var file="impact-dispatch.json";
        File.WriteAllText(Path.Combine(output,file),System.Text.Json.JsonSerializer.Serialize(new{schema="halo3-impact-dispatch/v1",decalSystems,decalEffects,scenarioDecals,mapCollision,footsteps,
            nativeRoutines=new{applyMap="0x8F454",applyObject="0x8F878",spawn="0x38B2A0",materialLookup="0x2463B4",typeEntry="0x245EB8",materialEntry="0x245DEC",detonation="0x38AE84",screenEffectPart="0x1546E4",screenEffects="0x1C64E8"},
            materials,projectiles=projectiles.Values,materialEffects=foot.Values,weapons,definitions=definitions.Values,areaScreenEffects,damageResponses,objectScreenEffects,objectResponseEffects,weaponAttachments,weaponLensFlares}));
        return file;
    }
    // decal_system tags referenced by impact effect parts. Creation (tag_test decals.cpp
    // 0x1405EAE87..EB5B4) draws radius, decay time and lifespan uniformly from each decal
    // definition's bounds with the effect LCG, scales the second axis by the runtime bitmap aspect,
    // and draws a rotation (system flag 0x1) and U/V mirrors (0x2/0x4); 0x1405E9E10 picks a random
    // sequence and sprite of the base map when definition flag 0x4 is set. Shader option order is
    // shaders\decal.rmdf: albedo, blend_mode, render_pass, specular, bump_mapping, tinting. Texture and
    // real constants come from the runtime postprocess block via its template's names.
    object[] ExportDecalSystems(IEnumerable<int> ids)
    {
        var tt=TagTool.Cache.GameCache.Open(cache.FileName);
        using var stream=tt.OpenCacheRead();
        string S(TagTool.Common.StringId id)=>tt.StringTable.GetString(id);
        var byIndex=tt.TagCache.NonNull().GroupBy(t=>t.Index).ToDictionary(g=>g.Key,g=>g.First());
        TagTool.Cache.CachedTag Tag(int index,string name){if(!byIndex.TryGetValue(index,out var t)||t.Name!=name)throw new InvalidDataException("Tag index mismatch for "+name);return t;}
        var result=new List<object>();
        foreach(var id in ids)
        {
            var rtag=cache.TagIndex[id];
            var system=tt.Deserialize<TagTool.Tags.Definitions.DecalSystem>(stream,Tag(id,rtag.TagName));
            var decals=new List<object>();
            foreach(var d in system.Decal)
            {
                var rm=d.RenderMethod;var post=rm.ShaderProperties.Count>0?rm.ShaderProperties[0]:null;
                object? baseMap=null,alphaMap=null,palette=null;float[]? tint=null;float[]? intensity=null;float[]? modulation=null;float[]? uTiles=null;float[]? vTiles=null;
                if(post?.Template!=null)
                {
                    var template=tt.Deserialize<TagTool.Tags.Definitions.RenderMethodTemplate>(stream,post.Template);
                    var textureNames=template.TextureParameterNames.Select(a=>S(a.Name)).ToList();var realNames=template.RealParameterNames.Select(a=>S(a.Name)).ToList();
                    // decal_fx sample_diffuse reads base_map, plus alpha_map (*_plus_alpha) and palette
                    // (palettized*, sampled at v = 0).
                    object? Texture(string name)
                    {
                        var bi=textureNames.IndexOf(name);
                        if(bi<0||bi>=post.TextureConstants.Count||post.TextureConstants[bi].Bitmap==null)return null;
                        var constant=post.TextureConstants[bi];var bitmapTag=cache.TagIndex[constant.Bitmap.Index];
                        if(bitmapTag.TagName!=constant.Bitmap.Name)throw new InvalidDataException("Decal bitmap index mismatch: "+constant.Bitmap.Name);
                        int index=constant.BitmapIndex;var image=bitmapTag.ReadMetadata<BitmapTag>().Bitmaps[index];
                        var bitmap=tt.Deserialize<TagTool.Tags.Definitions.Bitmap>(stream,constant.Bitmap);
                        return new{file=BitmapImage(bitmapTag,index),tag=bitmapTag.TagName,tagId=bitmapTag.Id,bitmapIndex=index,
                            view=NativeLightingAssets.NativeSrgbView(Convert.ToInt32(image.BitmapFormat),(int)image.Curve)?"srgb":"linear",
                            sequences=bitmap.Sequences.Select(q=>new{firstBitmapIndex=(int)q.FirstBitmapIndex,bitmapCount=(int)q.BitmapCount,
                                sprites=q.Sprites.Select(p=>new{bitmapIndex=(int)p.BitmapIndex,left=p.Left,right=p.Right,top=p.Top,bottom=p.Bottom}).ToArray()}).ToArray()};
                    }
                    baseMap=Texture("base_map");alphaMap=Texture("alpha_map");palette=Texture("palette");
                    float[]? Real(string name){var i=realNames.IndexOf(name);return i>=0&&i<post.RealConstants.Count?post.RealConstants[i].Values:null;}
                    tint=Real("tint_color");intensity=Real("intensity");modulation=Real("modulation_factor");uTiles=Real("u_tiles");vTiles=Real("v_tiles");
                }
                decals.Add(new{name=S(d.DecalName),flags=Convert.ToInt64(d.Flags),options=rm.Options.Select(o=>(int)o.OptionIndex).ToArray(),
                    radius=new[]{d.Radius.Lower,d.Radius.Upper},decayTime=new[]{d.DecayTime.Lower,d.DecayTime.Upper},lifespan=new[]{d.Lifespan.Lower,d.Lifespan.Upper},
                    clampAngle=d.ClampAngle,cullAngle=d.CullAngle,pass=Convert.ToInt32(d.Pass),bitmapAspect=d.RuntimeBitmapAspect,baseMap,alphaMap,palette,
                    tintColor=tint,intensity=intensity?[0],modulationFactor=modulation?[0],uTiles=uTiles?[0],vTiles=vTiles?[0]});
            }
            result.Add(new{tagIndex=id,path=rtag.TagName,flags=Convert.ToInt64(system.Flags),maxOverlapping=system.MaxOverlapping,overlappingThreshold=system.OverlappingThreshold,
                distanceFadeRange=new[]{system.DistanceFadeRange.Lower,system.DistanceFadeRange.Upper},runtimeMaxRadius=system.RuntimeMaxRadius,decals});
        }
        return result.ToArray();
    }
    // Scenario-placed decals, as native creates them. Cluster activation (tag_test 0x1405ECF10)
    // walks the structure BSP's runtime decals of each cluster (cluster +0x2A first, +0x2C count;
    // runtime decals stride 0x24: palette index, rotation quaternion, position, scale) and
    // 0x1405EDF70 resolves the scenario decal palette (+0x354, stride 0x10, tag index +0xC, -1 =
    // skip), then calls decal system create 0x1405EB160 with the permanent flag: the quaternion's
    // matrix (0x14041DE60, rows q*X, q*Y, q*Z) gives projection axis -(q*Z) and up hint -(q*X).
    // The placement scale is not read. Decals no cluster lists are never created. Deactivating a
    // cluster deletes its decals (0x1405EBB10). Adds the palette's decal systems to decalTags.
    object ExportScenarioDecals(ISet<int> decalTags)
    {
        var tt=TagTool.Cache.GameCache.Open(cache.FileName);
        using var stream=tt.OpenCacheRead();
        var scenarioTag=tt.TagCache.NonNull().First(t=>t.IsInGroup("scnr"));
        var scenario=tt.Deserialize<TagTool.Tags.Definitions.Scenario>(stream,scenarioTag);
        var palette=scenario.DecalPalette.Select(p=>{
            var t=p.Instance;if(t==null||t.Index<0)return (int?)null;
            if(!t.IsInGroup("decs"))throw new InvalidDataException("Scenario decal palette entry is not decs: "+t.Name);
            if(cache.TagIndex[t.Index].TagName!=t.Name)throw new InvalidDataException("Tag index mismatch for "+t.Name);
            return t.Index;}).ToArray();
        var placements=new List<object>();int unclustered=0,noSystem=0;
        for(int b=0;b<scenario.StructureBsps.Count;b++)
        {
            var entry=scenario.StructureBsps[b];if(entry.StructureBsp==null)continue;
            var bsp=tt.Deserialize<TagTool.Tags.Definitions.ScenarioStructureBsp>(stream,entry.StructureBsp);
            var decals=bsp.RuntimeDecals??new List<TagTool.Tags.Definitions.ScenarioStructureBsp.RuntimeDecal>();
            var clusterOf=Enumerable.Repeat(-1,decals.Count).ToArray();
            for(int c=0;c<bsp.Clusters.Count;c++){var cl=bsp.Clusters[c];for(int k=0;k<cl.RuntimeDecalCount;k++){var i=cl.RuntimeDecalStartIndex+k;if(i>=0&&i<decals.Count)clusterOf[i]=c;}}
            for(int i=0;i<decals.Count;i++)
            {
                var d=decals[i];if(clusterOf[i]<0){unclustered++;continue;}
                var system=d.PaletteIndex>=0&&d.PaletteIndex<palette.Length?palette[d.PaletteIndex]:null;
                if(system==null){noSystem++;continue;}
                decalTags.Add(system.Value);
                placements.Add(new{bsp=b,cluster=clusterOf[i],index=i,palette=(int)d.PaletteIndex,system=system.Value,
                    rotation=new[]{d.Rotation.I,d.Rotation.J,d.Rotation.K,d.Rotation.W},position=new[]{d.Position.X,d.Position.Y,d.Position.Z}});
            }
        }
        Console.WriteLine($"Scenario decals: {placements.Count} placements from {palette.Count(p=>p!=null)} palette systems ({unclustered} unclustered, {noSystem} without system)");
        return new{schema="halo3-scenario-decals/v1",source="tag_test 0x1405ECF10 cluster runtime decals -> 0x1405EDF70 -> decal system create 0x1405EB160 (permanent)",
            palette=palette.Select((p,i)=>new{index=i,system=p}).ToArray(),placements,unclustered,noSystem};
    }
    // Foot frame events of each biped's animation graph (the object model's animation, plus its
    // inheritance closure). 0x34B614 forwards generic frame events to 0x37F74C, which handles
    // left foot (2), right foot (3), both-feet shuffle (9) and body impact (10). Animations without
    // any of those events are omitted; `animationCount` is the graph's full animation count.
    object ExportFootstepGraphs(IEnumerable<int> units)
    {
        var tt=TagTool.Cache.GameCache.Open(cache.FileName);
        using var stream=tt.OpenCacheRead();
        string S(TagTool.Common.StringId id)=>tt.StringTable.GetString(id);
        var byIndex=tt.TagCache.NonNull().GroupBy(t=>t.Index).ToDictionary(g=>g.Key,g=>g.First());
        static object? Member(object? o,string name)=>o?.GetType().GetField(name)?.GetValue(o)??o?.GetType().GetProperty(name)?.GetValue(o);
        object? Ref(TagTool.Cache.CachedTag? t)=>t==null?null:new{id=t.Index,group=t.Group.Tag.ToString(),path=t.Name};
        var graphs=new Dictionary<int,object>();var unitGraphs=new List<object>();var pending=new Queue<TagTool.Cache.CachedTag>();
        foreach(var id in units)
        {
            if(!byIndex.TryGetValue(id,out var unit)||unit.Name!=cache.TagIndex[id].TagName)throw new InvalidDataException("Tag index mismatch for "+cache.TagIndex[id].TagName);
            var model=Member(tt.Deserialize(stream,unit),"Model") as TagTool.Cache.CachedTag;
            var graph=model==null?null:tt.Deserialize<TagTool.Tags.Definitions.Model>(stream,model).Animation;
            if(graph!=null)pending.Enqueue(graph);
            unitGraphs.Add(new{unit=id,model=Ref(model),animationGraph=Ref(graph)});
        }
        while(pending.Count>0)
        {
            var tag=pending.Dequeue();if(graphs.ContainsKey(tag.Index))continue;
            var g=tt.Deserialize<TagTool.Tags.Definitions.ModelAnimationGraph>(stream,tag);
            var animations=new List<object>();
            for(int i=0;i<(g.Animations?.Count??0);i++)
            {
                var a=g.Animations![i];var d=a.AnimationData??a.AnimationDataBlock?.FirstOrDefault();
                var events=(d?.FrameEvents??new()).Where(f=>(int)f.Type is 2 or 3 or 9 or 10).Select(f=>new{type=(int)f.Type,frame=(int)f.Frame}).ToArray();
                if(events.Length>0)animations.Add(new{index=i,name=S(a.Name),frameCount=d?.FrameCount??-1,events});
            }
            graphs[tag.Index]=new{tagIndex=tag.Index,path=tag.Name,animationCount=g.Animations?.Count??0,inheritance=(g.InheritanceList??new()).Select(x=>Ref(x.InheritedGraph)).ToArray(),animations};
            foreach(var x in g.InheritanceList??new())if(x.InheritedGraph!=null)pending.Enqueue(x.InheritedGraph);
        }
        return new{units=unitGraphs,graphs=graphs.Values};
    }
    // Structure and instanced-geometry collision surfaces of every structure BSP, for projectile
    // hits that the film does not record (instantaneous shots against the map). Surfaces come from
    // the BSP collision resource (TagTool StructureBspTagResources): each convex polygon is walked
    // from its first edge (left surface -> forward edge / start vertex, else reverse edge / end
    // vertex), fanned into triangles and wound to face its plane (index bit 15 or flag 0x80 =
    // negated plane). Instance points are scale * (x*m1 + y*m2 + z*m3) + m4 (RealMatrix4x3 rows).
    // Instanced surfaces index the same BSP collision materials. Per triangle: global material
    // (collision material RuntimeGlobalMaterialIndex) and the surface flags byte (1 two-sided,
    // 2 invisible, 4 climbable, 8 breakable, 0x80 plane negated).
    // collision-surfaces.bin: float32 positions[vertexCount*3], uint32 indices[triangleCount*3],
    // int16 globalMaterial[triangleCount], uint8 flags[triangleCount], uint8 source[triangleCount]
    // (0 structure, 1 instance), zero padding to 4 bytes.
    object ExportMapCollision()
    {
        var tt=TagTool.Cache.GameCache.Open(cache.FileName);
        using var stream=tt.OpenCacheRead();
        var scenarioTag=tt.TagCache.NonNull().First(t=>t.IsInGroup("scnr"));
        var scenario=tt.Deserialize<TagTool.Tags.Definitions.Scenario>(stream,scenarioTag);
        var positions=new List<float>();var indices=new List<uint>();var materials=new List<short>();var flags=new List<byte>();var sources=new List<byte>();
        int flipped=0,planeMismatch=0,degenerate=0,instances=0,structureSurfaces=0,instanceSurfaces=0;
        void Add(TagTool.Geometry.BspCollisionGeometry.CollisionGeometry geometry,List<TagTool.Tags.Definitions.ScenarioStructureBsp.CollisionMaterial> collisionMaterials,Func<float,float,float,float[]> transform,byte source)
        {
            var baseVertex=positions.Count/3;
            foreach(var v in geometry.Vertices)positions.AddRange(transform(v.Point.X,v.Point.Y,v.Point.Z));
            for(int s=0;s<geometry.Surfaces.Count;s++)
            {
                var surface=geometry.Surfaces[s];var polygon=new List<int>();int edge=surface.FirstEdge,guard=0;
                do{var e=geometry.Edges[edge];if(e.LeftSurface==s){polygon.Add(e.StartVertex);edge=e.ForwardEdge;}else{polygon.Add(e.EndVertex);edge=e.ReverseEdge;}}while(edge!=surface.FirstEdge&&++guard<256);
                if(polygon.Count<3||guard>=256){degenerate++;continue;}
                // Polygon normal in world space against the (possibly negated) plane normal.
                float[] P(int i)=>new[]{positions[(baseVertex+i)*3],positions[(baseVertex+i)*3+1],positions[(baseVertex+i)*3+2]};
                double nx=0,ny=0,nz=0;for(int i=0;i<polygon.Count;i++){var a=P(polygon[i]);var b=P(polygon[(i+1)%polygon.Count]);nx+=(a[1]-b[1])*(a[2]+b[2]);ny+=(a[2]-b[2])*(a[0]+b[0]);nz+=(a[0]-b[0])*(a[1]+b[1]);}
                var raw=surface.Plane;var plane=geometry.Planes[raw&0x7fff].Value;var negate=(raw&0x8000)!=0||((byte)surface.Flags&0x80)!=0;
                var p=transform(plane.I,plane.J,plane.K);var o=transform(0,0,0);double px=p[0]-o[0],py=p[1]-o[1],pz=p[2]-o[2];if(negate){px=-px;py=-py;pz=-pz;}
                var agree=nx*px+ny*py+nz*pz;if(agree<0){polygon.Reverse();flipped++;}
                if(Math.Abs(agree)<1e-12)planeMismatch++;
                var m=surface.MaterialIndex;var global=(short)(m>=0&&m<collisionMaterials.Count?collisionMaterials[m].RuntimeGlobalMaterialIndex:-1);
                for(int i=1;i+1<polygon.Count;i++){indices.Add((uint)(baseVertex+polygon[0]));indices.Add((uint)(baseVertex+polygon[i]));indices.Add((uint)(baseVertex+polygon[i+1]));materials.Add(global);flags.Add((byte)surface.Flags);sources.Add(source);}
                if(source==0)structureSurfaces++;else instanceSurfaces++;
            }
        }
        foreach(var entry in scenario.StructureBsps)
        {
            var bsp=tt.Deserialize<TagTool.Tags.Definitions.ScenarioStructureBsp>(stream,entry.StructureBsp);
            var resource=tt.ResourceCache.GetStructureBspTagResources(bsp.CollisionBspResource)??throw new InvalidDataException("Missing collision resource");
            foreach(var geometry in resource.CollisionBsps)Add(geometry,bsp.CollisionMaterials,(x,y,z)=>new[]{x,y,z},0);
            foreach(var instance in bsp.InstancedGeometryInstances)
            {
                if(instance.DefinitionIndex<0||instance.DefinitionIndex>=resource.InstancedGeometry.Count)continue;
                var m=instance.Matrix;var k=instance.Scale;instances++;
                Add(resource.InstancedGeometry[instance.DefinitionIndex].CollisionInfo,bsp.CollisionMaterials,(x,y,z)=>new[]{k*(x*m.m11+y*m.m21+z*m.m31)+m.m41,k*(x*m.m12+y*m.m22+z*m.m32)+m.m42,k*(x*m.m13+y*m.m23+z*m.m33)+m.m43},1);
            }
        }
        var file="collision-surfaces.bin";
        using(var w=new BinaryWriter(File.Create(Path.Combine(output,file))))
        {
            foreach(var v in positions)w.Write(v);foreach(var i in indices)w.Write(i);foreach(var m in materials)w.Write(m);foreach(var f in flags)w.Write(f);foreach(var s in sources)w.Write(s);
            var length=positions.Count*4+indices.Count*4+materials.Count*2+flags.Count+sources.Count;while(length%4!=0){w.Write((byte)0);length++;}
        }
        Console.WriteLine($"Map collision: {positions.Count/3} vertices, {materials.Count} triangles, {structureSurfaces} structure + {instanceSurfaces} instance surfaces ({instances} instances), {flipped} rewound, {planeMismatch} edge-on, {degenerate} degenerate");
        return new{file,schema="halo3-map-collision/v1",vertexCount=positions.Count/3,triangleCount=materials.Count,instances,structureSurfaces,instanceSurfaces,rewound=flipped,degenerate,
            source="BSP collision resource CollisionBsps + InstancedGeometry[definition].CollisionInfo, scenario structure BSP collision materials RuntimeGlobalMaterialIndex"};
    }
    // Non-biped objects whose damage section response effects or attachment effects hold sefc
    // parts (screenEffectTags = areaScreenEffects keys). Viewer: slice/object-screen-effects.js.
    //  * responses: damage_section_response apply tag_test 0x140298D60 reads obje +0x40 model,
    //    hlmt +0x88 new damage info[0] (stride 0xA4), +0x68 damage sections (stride 0x2C),
    //    +0x0C instant responses (stride 0x88); 0x140A71D70/0x140A710B0 create the generic
    //    (+0x10) and specific (+0x20) transition effects at the effect marker (+0x58), and the
    //    delay effect (+0x64) at the delay effect marker (+0x74), through 0x140A72010; flags
    //    (+8) bit 20 "force unattached effects" selects the world-point creator.
    //  * attachments (obje +0xBC): effe attachments without scale functions, created with the
    //    object (0x140A3912F -> 0x140452120).
    //  * markers: render model bind-pose point and node of each marker used; '' = node 0, the
    //    point 0x140A3ABE0 returns for an empty or missing marker (0x140A3ADA7..AE21).
    static readonly HashSet<string> ScreenEffectObjectGroups=new(){"bloc","scen","mach","ctrl","vehi","eqip","weap","bipd","crea","gint","efsc","ssce","term"};
    List<object> ExportObjectScreenEffects(HashSet<int> screenEffectTags)
    {
        var rows=new List<object>();
        static int? Effect(TagReference r)=>r.IsValid&&r.Tag.ClassCode=="effe"?r.Tag.Id:null;
        static string Name(StringId id)=>Invalid(id)?"":id.Value;
        foreach(var tag in cache.TagIndex.Where(t=>ScreenEffectObjectGroups.Contains(t.ClassCode)))
        {
            try{
                var obj=tag.ReadMetadata<FxObject>();
                var attachments=obj.Attachments.Where(a=>a.Type.IsValid&&a.Type.Tag.ClassCode=="effe"&&screenEffectTags.Contains(a.Type.Tag.Id)&&Invalid(a.Primary)&&Invalid(a.Secondary))
                    .Select(a=>new{effectTag=a.Type.Tag.Id,marker=Name(a.Marker)}).ToArray();
                var names=new HashSet<string>{"","root"};foreach(var a in attachments)names.Add(a.marker);
                var responses=new List<object>();
                if(obj.Model.IsValid&&obj.Model.Tag.ClassCode=="hlmt"){
                    var info=obj.Model.Tag.ReadMetadata<ObjectDamageModel>().Info;
                    if(info.Count>0)for(int s=0;s<info[0].Sections.Count;s++)for(int r=0;r<info[0].Sections[s].Responses.Count;r++){
                        var x=info[0].Sections[s].Responses[r];int? generic=Effect(x.Generic),specific=Effect(x.Specific),delay=Effect(x.Delay);
                        if(!new[]{generic,specific,delay}.Any(e=>e.HasValue&&screenEffectTags.Contains(e.Value)))continue;
                        string effectMarker=Name(x.EffectMarker),delayMarker=Name(x.DelayMarker);names.Add(effectMarker);names.Add(delayMarker);
                        responses.Add(new{section=s,response=r,flags=x.Flags,generic,specific,delay,effectMarker,delayMarker});
                    }
                }
                if(attachments.Length==0&&responses.Count==0)continue;
                var render=obj.ReadRenderModel();Model? model=render==null?null:((IContentProvider<Model>)render).GetContent();
                var markers=new Dictionary<string,object>();
                foreach(var name in names){
                    if(name==""){var node0=model!=null&&model.Bones.Count>0?model.GetBoneWorldTransform(0).Translation:Vector3.Zero;markers[""]=new{position=XYZ(node0),node=0};continue;}
                    var instance=model?.Markers.FirstOrDefault(m=>m.Name==name)?.Instances.FirstOrDefault();if(instance==null)continue;
                    var at=Marker(model,name,Matrix4x4.Identity);if(at==null)continue;
                    markers[name]=new{position=XYZ(at.Value.Translation),node=(int)instance.BoneIndex};
                }
                rows.Add(new{tagIndex=tag.Id,path=tag.TagName,group=tag.ClassCode,markers,attachments,responses});
            }catch(Exception e){warnings.Add("Object screen effects "+tag.TagName+": "+e.Message);}
        }
        return rows;
    }
    // Every damage section response with a transition or delay effect, on the same objects and
    // through the same tag path as ExportObjectScreenEffects (no screen-effect filter); its effect
    // tags are added to `effectTags`. Viewer: slice/object-response-effects.js.
    //  * 0x140A72010 creates each effect with scale A = scale B = 1 (literal 0x1413CE87C), attached
    //    to the object (0x140454630) or, with flags bit 20, at the marker's world point
    //    (0x140455A90; marker string id, or 0x1F7 for an empty marker name).
    //  * markers: render model bind-pose point, forward and up of every model marker ('' = node 0):
    //    attached effects resolve their effect locations as markers on the object.
    List<object> ExportObjectResponseEffects(SortedSet<int> effectTags)
    {
        var rows=new List<object>();
        static int? Effect(TagReference r)=>r.IsValid&&r.Tag.ClassCode=="effe"?r.Tag.Id:null;
        static string Name(StringId id)=>Invalid(id)?"":id.Value;
        foreach(var tag in cache.TagIndex.Where(t=>ScreenEffectObjectGroups.Contains(t.ClassCode)&&t.ClassCode!="bipd"))
        {
            try{
                var obj=tag.ReadMetadata<FxObject>();
                if(!obj.Model.IsValid||obj.Model.Tag.ClassCode!="hlmt")continue;
                var info=obj.Model.Tag.ReadMetadata<ObjectDamageModel>().Info;
                if(info.Count==0)continue;
                var names=new HashSet<string>{"","root"};var responses=new List<object>();var effects=new List<int>();
                for(int s=0;s<info[0].Sections.Count;s++)for(int r=0;r<info[0].Sections[s].Responses.Count;r++){
                    var x=info[0].Sections[s].Responses[r];int? generic=Effect(x.Generic),specific=Effect(x.Specific),delay=Effect(x.Delay);
                    if(generic==null&&specific==null&&delay==null)continue;
                    foreach(var e in new[]{generic,specific,delay})if(e.HasValue)effects.Add(e.Value);
                    string effectMarker=Name(x.EffectMarker),delayMarker=Name(x.DelayMarker);names.Add(effectMarker);names.Add(delayMarker);
                    responses.Add(new{section=s,response=r,flags=x.Flags,generic,specific,delay,effectMarker,delayMarker});
                }
                if(responses.Count==0)continue;
                var render=obj.ReadRenderModel();Model? model=render==null?null:((IContentProvider<Model>)render).GetContent();
                if(model!=null)foreach(var marker in model.Markers)names.Add(marker.Name);
                var markers=new Dictionary<string,object>();
                foreach(var name in names){
                    if(name==""){var node0=model!=null&&model.Bones.Count>0?model.GetBoneWorldTransform(0):Matrix4x4.Identity;markers[""]=new{position=XYZ(node0.Translation),forward=XYZ(new Vector3(node0.M11,node0.M12,node0.M13)),up=XYZ(new Vector3(node0.M31,node0.M32,node0.M33)),node=0};continue;}
                    var instance=model?.Markers.FirstOrDefault(m=>m.Name==name)?.Instances.FirstOrDefault();if(instance==null)continue;
                    var at=Marker(model,name,Matrix4x4.Identity);if(at==null)continue;var m=at.Value;
                    markers[name]=new{position=XYZ(m.Translation),forward=XYZ(new Vector3(m.M11,m.M12,m.M13)),up=XYZ(new Vector3(m.M31,m.M32,m.M33)),node=(int)instance.BoneIndex};
                }
                foreach(var e in effects)effectTags.Add(e);
                rows.Add(new{tagIndex=tag.Id,path=tag.TagName,group=tag.ClassCode,markers,responses});
            }catch(Exception e){warnings.Add("Object response effects "+tag.TagName+": "+e.Message);}
        }
        return rows;
    }
    // Player damage responses applied by damage_aftermath (halo3.dll 0x1801B370C / tag_test
    // 0x1405B8770): the damage tag's response is jpt!+0x84 (datum read at +0x90, 0x1801B3775),
    // NONE falls back to matg player information[0] +0xB0 (datum +0xBC, 0x1801B3799). Classes
    // are 0xC0 bytes; 0x1801B38B4 takes the first class whose type is not 1 (unshielded) while
    // the victim's shield vitality (object +0xF8) is > 0, else the first whose type is not 0.
    // The legacy jpt! player-response block (+0x78) and jpt! impulse/shake fields are not read
    // on this path. Screen flash starts at 0x1801B46C0 (class +4), motion blur at class +0x24,
    // directional flash 0x1802D19EC (class +0x38), camera impulse class +0x8C, shake +0xA4.
    object ExportDamageResponses()
    {
        var responses=new Dictionary<string,object>();var effects=new Dictionary<string,int?>();
        object Response(IIndexItem tag)
        {
            var d=tag.ReadMetadata<DamageResponseDefinition>();
            return new{path=tag.TagName,classes=d.Classes.Select(c=>new{type=(int)c.Type,flags=(int)c.Flags,
                screenFlash=new{type=(int)c.FlashType,priority=(int)c.FlashPriority,duration=c.FlashDuration,fade=(int)c.FlashFade,intensity=c.FlashIntensity,color=new[]{c.FlashA,c.FlashR,c.FlashG,c.FlashB}},
                motionBlur=new{duration=c.BlurDuration,priority=(int)c.BlurPriority,fade=(int)c.BlurFade,effectScale=c.BlurEffectScale,capScale=c.BlurCapScale,centerFalloffScale=c.BlurCenterFalloffScale},
                directionalFlash=new{duration=c.DirectionalDuration,fade=(int)c.DirectionalFade,size=c.DirectionalSize,innerScale=c.DirectionalInner,outerScale=c.DirectionalOuter,color=new[]{c.DirectionalA,c.DirectionalR,c.DirectionalG,c.DirectionalB}},
                cameraImpulse=new{duration=c.ImpulseDuration,fade=(int)c.ImpulseFade,rotation=c.ImpulseRotation,pushback=c.ImpulsePushback,jitter=new[]{c.ImpulseJitterMin,c.ImpulseJitterMax}},
                cameraShake=new{duration=c.ShakeDuration,falloff=(int)c.ShakeFalloff,randomTranslation=c.ShakeRandomTranslation,randomRotation=c.ShakeRandomRotation,wobbleFunction=(int)c.ShakeWobbleFunction,wobblePeriod=c.ShakeWobblePeriod,wobbleWeight=c.ShakeWobbleWeight}}).ToArray()};
        }
        void Add(TagReference r){if(r.IsValid&&r.Tag.ClassCode=="drdf"&&!responses.ContainsKey(r.Tag.Id.ToString()))responses[r.Tag.Id.ToString()]=Response(r.Tag);}
        var player=cache.TagIndex.GetGlobalTag("matg").ReadMetadata<DamageResponseGlobals>().PlayerInformation;
        int? defaultResponse=null;
        if(player.Count>0&&player[0].DefaultDamageResponse.IsValid){
            if(player[0].DefaultDamageResponse.Tag.ClassCode!="drdf")throw new InvalidDataException("Default damage response is not drdf");
            defaultResponse=player[0].DefaultDamageResponse.Tag.Id;Add(player[0].DefaultDamageResponse);
        }
        foreach(var tag in cache.TagIndex.Where(t=>t.ClassCode=="jpt!"))
        {
            var r=tag.ReadMetadata<DamageEffectResponse>().DamageResponse;
            if(r.IsValid&&r.Tag.ClassCode!="drdf")throw new InvalidDataException("Damage response is not drdf: "+tag.TagName);
            effects[tag.Id.ToString()]=r.IsValid?r.Tag.Id:null;Add(r);
        }
        return new{schema="halo3-damage-responses/v1",nativeRoutines=new{apply="0x1B370C",perUser="0x1B38B4",screenFlashStart="0x1B46C0",cameraEffects="0x1B403C",tagTestApply="0x1405B8770"},
            defaultResponse,effects,responses};
    }
    void ReadWeather(IIndexItem scenario)
    {
        var skyRef=scenario.ReadMetadata<AtmosphereScenario>().Sky;
        if(!skyRef.IsValid)return;
        if(skyRef.Tag.ClassCode!="skya")throw new InvalidDataException("Weather sky reference is not skya");
        var settings=skyRef.Tag.ReadMetadata<AtmosphereSky>().Settings;
        for(int setting=0;setting<settings.Count;setting++)
        {
            var reference=settings[setting].WeatherEffect;
            if(!reference.IsValid)continue;
            if(reference.Tag.ClassCode!="effe")throw new InvalidDataException("Weather reference is not an effect: "+reference.Tag.ClassCode+" "+reference.Tag.TagName);
            var effect=reference.Tag.ReadMetadata<FxEffect>();
            foreach(var ev in effect.Events)
            foreach(var system in ev.Particles)
            {
                if(!system.Particle.IsValid)continue;
                try
                {
                    var particle=system.Particle.Tag.ReadMetadata<FxParticle>();
                    if(particle.Style>5)throw new InvalidDataException("Unsupported weather billboard style "+particle.Style);
                    var bitmap=Texture(particle.Shaders);
                    if(bitmap==null)throw new InvalidDataException("Weather particle bitmap missing");
                    var descriptors=new EquipmentParticleDescriptors(cache,TextureBinding);
                    foreach(var emitter in system.Emitters)
                    {
                        var life=Scalar(emitter.Life,.5f,.5f);
                        var rate=Scalar(emitter.Rate,0,.5f);
                        if(life<=0||rate<=0)continue;
                        var profiles=Enumerable.Range(0,33).Select(i=>{float t=i/32f;var a=Color(emitter.Tint,t,.5f);var b=Color(particle.Color,t,.5f);return new[]{t,Math.Max(0,Scalar(emitter.Size,t,.5f)*Scalar(emitter.Scale,t,.5f)),a[0]*b[0],a[1]*b[1],a[2]*b[2],Math.Clamp(Scalar(emitter.Alpha,t,.5f)*Scalar(particle.Alpha,t,.5f),0,1),Math.Clamp(Scalar(particle.Intensity,t,.5f),0,100),Math.Clamp(Scalar(particle.Aspect,t,.5f),.01f,100)};}).ToArray();
                        weather.Add(new{setting,source=reference.Tag.TagName,particle=system.Particle.Tag.TagName,texture=bitmap,life,rate,maxCount=Scalar(emitter.MaxCount,0,.5f),shape=emitter.Shape,velocity=Scalar(emitter.Velocity,0,.5f),radius=Math.Max(0,Scalar(emitter.Radius,0,.5f)),style=particle.Style,blend=particle.Shaders.FirstOrDefault()?.Blend??9,template=ShaderTemplate(particle.Shaders),spriteBounds=particle.Sprites.Select(s=>s.Values).ToArray(),profiles,
                            // Native weather simulation inputs: tile box LOD distances
                            // (system 0x34/0x40), system flags (0x22; bit 13 = gpu occlusion,
                            // weather only) and the unevaluated emitter functions, which use
                            // per-particle random ranges and the location-lod modifier.
                            lodIn=system.LodIn,lodOut=system.LodOut,systemFlags=(int)system.Flags,
                            native=new{schema="halo3-native-weather-emitter/v1",
                                properties=new{rate=descriptors.Property(emitter.Rate),maxCount=descriptors.Property(emitter.MaxCount),life=descriptors.Property(emitter.Life),velocity=descriptors.Property(emitter.Velocity),radius=descriptors.Property(emitter.Radius),translation=descriptors.Property(emitter.Translation),acceleration=descriptors.Property(emitter.Acceleration)},
                                translationStart=XYZ(emitter.Start.ToVector3()),translationEnd=XYZ(emitter.End.ToVector3()),accelerationStart=XYZ(emitter.AccelerationStart.ToVector3()),accelerationEnd=XYZ(emitter.AccelerationEnd.ToVector3()),
                                movement=new{flags=emitter.Movement.Flags,controllers=emitter.Movement.Controllers.Select(m=>new{type=(int)m.Type,flags=(int)m.Flags,parameters=m.Parameters.Select(v=>new{id=v.Id,property=descriptors.Property(v.Property)}).ToArray()}).ToArray()}}});
                    }
                }
                catch(Exception error){warnings.Add("Weather "+reference.Tag.TagName+": "+error.Message);unsupported++;}
            }
        }
    }
    void AddObjects(IEnumerable<PlacementBlockBase> p,IEnumerable<ObjectPaletteBlock> palette,IEnumerable<PlacementFlag> flags,string kind)
    {
        var entries=palette.ToArray();var f=flags.ToArray();int i=0;
        foreach(var placement in p) { var index=i++;if((f[index].Flags&9)!=0||placement.PaletteIndex<0||placement.PaletteIndex>=entries.Length)continue;
            AddObject(entries[placement.PaletteIndex].TagReference,placement.Position.ToVector3(),(Quaternion)placement.Rotation,placement.Scale,kind+":"+index); }
    }
    void Add(IEnumerable<FxPlacement> p,IEnumerable<ObjectPaletteBlock> palette,string kind)
    {
        var entries=palette.ToArray();int i=0;
        foreach(var placement in p) {var id=kind+":"+i++;if((placement.Flags&9)!=0||placement.Palette<0||placement.Palette>=entries.Length)continue;
            AddObject(entries[placement.Palette].TagReference,placement.Position.ToVector3(),(Quaternion)placement.Rotation,placement.Scale,id);}
    }
    void AddObject(TagReference reference,Vector3 position,Quaternion rotation,float scale,string id)
    {
        if(!reference.IsValid)return;
        AddObject(reference.Tag,position,rotation,scale,id);
    }
    void AddObject(IIndexItem tag,Vector3 position,Quaternion rotation,float scale,string id)
    {
        try {
            var obj=tag.ReadMetadata<FxObject>();if(obj.Attachments.Count==0)return;
            var render=tag.ReadMetadata<FxObject>().ReadRenderModel();
            Model? model=null;
            if(render!=null)model=((IContentProvider<Model>)render).GetContent();
            var world=Matrix4x4.CreateScale(scale==0?1:scale)*Matrix4x4.CreateFromQuaternion(rotation)*Matrix4x4.CreateTranslation(position);
            foreach(var a in obj.Attachments) {
                if(!a.Type.IsValid)continue;
                if(a.Type.Tag.ClassCode=="lens"&&!dynamic){LensFlare(a,model,world,id);continue;}
                if(a.Type.Tag.ClassCode!="effe"){if(dynamic&&a.Type.Tag.ClassCode!="lsnd")Skip(id,"attachment "+a.Type.Tag.ClassCode+" "+a.Type.Tag.TagName);continue;}
                if(!Invalid(a.Primary)||!Invalid(a.Secondary)){Skip(id,"attachment functions");continue;}
                var transform=Marker(model,a.Marker.ToString(),world);
                if(transform==null){Skip(id,"missing attachment marker "+a.Marker);continue;}
                placements++;ReadEffect(a.Type.Tag,transform.Value,model,new HashSet<int>(),id);
            }
        } catch(Exception e){warnings.Add("Map effect "+id+": "+e.Message);unsupported++;}
    }
    static bool Invalid(StringId id)=>string.IsNullOrEmpty(id.Value)||id.ToString()=="invalid";
    static Matrix4x4? Marker(Model? model,string name,Matrix4x4 world)
    {
        if(name=="invalid"||string.IsNullOrEmpty(name))return world;
        var marker=model?.Markers.FirstOrDefault(m=>m.Name==name)?.Instances.FirstOrDefault();if(marker==null)return null;
        var local=Matrix4x4.CreateFromQuaternion(marker.Rotation)*Matrix4x4.CreateTranslation(marker.Position);
        if(marker.BoneIndex>=0&&marker.BoneIndex<model!.Bones.Count)local*=model.GetBoneWorldTransform(marker.BoneIndex);
        return local*world;
    }
    void Skip(string id,string reason){unsupported++;warnings.Add("Map effect "+id+": unsupported "+reason);}
    void ReadEffect(IIndexItem tag,Matrix4x4 world,Model? model,HashSet<int> seen,string id)
    {
        if(!seen.Add(tag.Id)||seen.Count>16)return;
        var effect=tag.ReadMetadata<FxEffect>();
        if(!dynamic&&effect.Loop<0&&(effect.Flags&1024)==0){Skip(id,"non-looping effect "+tag.TagName);return;}
        float eventStart=0;
        for(int ei=Math.Max(0,(int)effect.Loop);ei<effect.Events.Count;ei++) {
            var ev=effect.Events[ei];var duration=(ev.DurationLow+ev.DurationHigh)/2;
            // Parallel events measure their delay from effect creation, not
            // the preceding event's end (EffectFlagsMCC.RunEventsInParallel).
            // Accumulating the pop event delayed Bubble Shield's hex field.
            if((effect.Flags&2)!=0)eventStart=0;
            eventStart+=(ev.DelayLow+ev.DelayHigh)/2;if((ev.Flags&1)!=0){eventStart+=duration;continue;}
            foreach(var part in ev.Parts) {
                if(!part.Type.IsValid)continue;var type=part.Type.Tag.ClassCode;
                // proj parts are not drawn here: halo3.dll 0x180154288 creates them through
                // object placement, and gate 0x18001E2D0 refuses objects with a simulation
                // entity type (projectiles -> 0x14 at 0x180052404) on a +0x11==4 game; films
                // carry them as recorded type-20 projectiles instead (spike fragments).
                if(type!="ltvl"&&type!="effe"&&!(type=="sefc"&&dynamic)){if(dynamic&&!new[]{"snd!","jpt!","proj"}.Contains(type))Skip(id,"effect part "+type+" "+part.Type.Tag.TagName);continue;}
                if(type=="sefc"){
                    // Surface-created effects: per-tag sefc parts are exported by ExportImpactDispatch.
                    if(surfaceLocations)continue;
                    if(part.Environment!=0||part.Camera!=0){Skip(id,"restricted area screen effect part");continue;}
                    // Object-attached datum (0x1801C62CC with the object and the part location's
                    // marker node); secondary locations resolve like secondary particle locations.
                    var at=world;
                    if(part.Location>0){
                        var resolved=part.Location<effect.Locations.Count?Marker(model,effect.Locations[part.Location].Marker.ToString(),world):null;
                        if(resolved==null){Skip(id,"missing area screen effect marker");continue;}
                        at=resolved.Value;
                    }
                    var partLocal=Matrix4x4.CreateRotationY(-part.Pitch)*Matrix4x4.CreateRotationZ(part.Yaw)*Matrix4x4.CreateTranslation(part.Position.ToVector3());
                    areaScreenEffects.Add(AreaScreenEffect(tag,ei,part.Type.Tag,partLocal*at,eventStart,duration));continue;
                }
                if(part.Environment!=0||part.Camera!=0){Skip(id,"restricted effect part");continue;}
                var basis=world;
                // Effect locations refer to object markers. Attachments already resolve the first marker.
                if(part.Location>0){Skip(id,"secondary effect location");continue;}
                var local=Matrix4x4.CreateRotationY(-part.Pitch)*Matrix4x4.CreateRotationZ(part.Yaw)*Matrix4x4.CreateTranslation(part.Position.ToVector3());
                basis=local*basis;
                if(type=="effe"){ReadEffect(part.Type.Tag,basis,model,new HashSet<int>(seen),id);continue;}
                foreach(var volume in part.Type.Tag.ReadMetadata<FxVolumes>().Values) {
                    var length=Scalar(volume.Length,0,.5f);var offset=Scalar(volume.Offset,0,.5f);
                    if(length<=0||length>1000)continue;
                    var profiles=Enumerable.Range(0,33).Select(i=>{float t=i/32f;var c=Color(volume.Color,t,.5f);return new[]{t,Math.Max(0,Scalar(volume.Thickness,t,.5f)),c[0],c[1],c[2],Math.Clamp(Scalar(volume.Alpha,t,.5f),0,1),Math.Clamp(Scalar(volume.Intensity,t,.5f),0,100)};}).ToArray();
                    var bitmap=Texture(volume.Shaders);if(bitmap==null)continue;
                    volumes.Add(new{id,source=part.Type.Tag.TagName,origin=XYZ(Vector3.Transform(new Vector3(offset,0,0),basis)),direction=XYZ(Vector3.Normalize(Vector3.TransformNormal(Vector3.UnitX,basis))),length,profiles,texture=bitmap,brightness=volume.Brightness,
                        profileDensity=Scalar(volume.ProfileDensity,0,.5f),profileLength=Scalar(volume.ProfileLength,0,.5f),profileGeometry="h3-light-volume-profile/v1"});
                }
            }
            int systemIndex=0;foreach(var system in ev.Particles) {
                int sourceSystemIndex=systemIndex++;
                try {
                if(!system.Particle.IsValid)continue;
                // Dispatch tables keep camera/environment-restricted systems (first/third-person
                // muzzle variants, air/water) and record the raw fields per layer for playback.
                if(!surfaceLocations&&(system.Environment!=0||system.Camera!=0)){if(dynamic)Skip(id,"restricted particle environment/camera");continue;}
                var particleWorld=world;
                string? surfaceLocation=null;
                if(surfaceLocations){
                    // Surface-created effects (0x38B2A0 descriptor type 7) name their
                    // locations by surface direction ("normal", "forward", ...); playback
                    // resolves them with the 0x14CDC0/0x14FE30 basis, not model markers.
                    if(system.Location>=effect.Locations.Count){Skip(id,"invalid particle location");continue;}
                    surfaceLocation=effect.Locations[(int)system.Location].Marker.Value;
                }
                else if(system.Location>0){
                    if(!dynamic){Skip(id,"secondary particle location");continue;}
                    if(system.Location>=effect.Locations.Count){Skip(id,"invalid particle location");continue;}
                    var resolved=Marker(model,effect.Locations[(int)system.Location].Marker.ToString(),world);
                    if(resolved==null){Skip(id,"missing particle marker");continue;}particleWorld=resolved.Value;
                }
                var particle=system.Particle.Tag.ReadMetadata<FxParticle>();
                // A sprite approximation supports persistent glows/rings/beams; avoid arbitrary physical emitters.
                // Mesh particles (including the authored Bubble Shield hex shell)
                // do not use billboard orientation. Preserve their model even when
                // the billboard-style enum is outside the sprite implementation.
                if(particle.Style>5&&!(dynamic&&particle.ParticleModel.IsValid)){Skip(id,"particle billboard style");continue;}
                var bitmap=Texture(particle.Shaders);if(bitmap==null)continue;
                int emitterIndex=0;foreach(var emitter in system.Emitters) {
                    int sourceEmitterIndex=emitterIndex++;
                    if(dynamic){nativeParticles.Add(new EquipmentParticleDescriptors(cache,TextureBinding).Layer(tag,ei,sourceSystemIndex,sourceEmitterIndex,ev,system,emitter,particle,particleWorld,eventStart,duration,bitmap));if(surfaceLocations){layerLocations.Add(surfaceLocation);layerRestrictions.Add(new[]{(int)system.Camera,(int)system.Environment});}continue;}
                    var life=Scalar(emitter.Life,.5f,.5f);var rate=Scalar(emitter.Rate,0,.5f);var count=dynamic?Math.Max(0,Scalar(emitter.Count,0,.5f)):0;if(life<=0||rate<=0&&count<=0)continue;
                    var translation=Vector3.Lerp(emitter.Start.ToVector3(),emitter.End.ToVector3(),Scalar(emitter.Translation,.5f,.5f));
                    var direction=Matrix4x4.CreateRotationY(-emitter.Pitch)*Matrix4x4.CreateRotationZ(emitter.Yaw)*particleWorld;
                    var profiles=Enumerable.Range(0,33).Select(i=>{float t=i/32f;var a=Color(emitter.Tint,t,.5f);var b=Color(particle.Color,t,.5f);return new[]{t,Math.Max(0,Scalar(emitter.Size,t,.5f)*Scalar(emitter.Scale,t,.5f)),a[0]*b[0],a[1]*b[1],a[2]*b[2],Math.Clamp(Scalar(emitter.Alpha,t,.5f)*Scalar(particle.Alpha,t,.5f),0,1),Math.Clamp(Scalar(particle.Intensity,t,.5f),0,100),Math.Clamp(Scalar(particle.Aspect,t,.5f),.01f,100)};}).ToArray();
                    particles.Add(new{id,source=system.Particle.Tag.TagName,origin=XYZ(Vector3.Transform(translation,particleWorld)),direction=XYZ(Vector3.Normalize(Vector3.TransformNormal(Vector3.UnitX,direction))),life,rate=Math.Min(rate,120),velocity=Scalar(emitter.Velocity,0,.5f),radius=Math.Max(0,Scalar(emitter.Radius,0,.5f)),style=particle.Style,profiles,frameProfiles=dynamic?Enumerable.Range(0,33).Select(i=>Scalar(particle.FrameIndex,i/32f,.5f)).ToArray():null,frames=dynamic?particle.Frames.Skip(1).Select(f=>f.Values).ToArray():null,spriteBounds=dynamic?particle.Sprites.Select(f=>f.Values).ToArray():null,texture=bitmap,blend=particle.Shaders.FirstOrDefault()?.Blend??9,template=ShaderTemplate(particle.Shaders),delay=dynamic?eventStart:0,duration=dynamic?duration:0,startingCount=dynamic?Math.Max(0,Scalar(emitter.Count,0,.5f)):0,timed=dynamic&&effect.Loop<0});
                }
                }catch(Exception e){Skip(id,e.Message);}
            }
            eventStart+=duration;
        }
    }
    static float[] XYZ(Vector3 v)=>new[]{v.X,v.Y,v.Z};
    // area_screen_effect: one block of 0x84-byte single_screen_effect entries
    // (tag_test strings sizeof(s_single_screen_effect_definition)=0x84, k_maximum_effects_per_tag 8).
    // Consumed by halo3.dll 0x1801C64E8: +4 flags, +8 maximum distance, +0xC/+0x24/+0x38 distance/
    // time/angle mappings (size +0, data +0xC, read by 0x180250190), +0x20 lifetime, +0x4C 14 floats
    // accumulated by 0x1801C6390. The datum is created when its event starts (eventStart, seconds
    // after effect creation) at the part's location; playback ages it and weights it per view.
    object AreaScreenEffect(IIndexItem effect,int eventIndex,IIndexItem tag,Matrix4x4 basis,float eventStart,float duration)
    {
        return new{effectTag=effect.Id,eventIndex,eventStart,duration,source=tag.TagName,sefcTag=tag.Id,origin=XYZ(Vector3.Transform(Vector3.Zero,basis)),
            definitions=ScreenEffectDefinitions(tag)};
    }
    string ScreenEffectMapping(CameraGradingFunctionReference m)
    {
        if(m.Count<=0)return "";
        if(m.Count>65536)throw new InvalidDataException("Invalid screen effect mapping size");
        using var r=cache.CreateReader(cache.DefaultAddressTranslator);r.Seek(m.Pointer.Address,SeekOrigin.Begin);
        var b=r.ReadBytes(m.Count);if(b.Length!=m.Count)throw new EndOfStreamException("Truncated screen effect mapping");
        return Convert.ToBase64String(b);
    }
    object[] ScreenEffectDefinitions(IIndexItem tag)
    {
        var data=tag.ReadMetadata<FxAreaScreenEffect>();
        if(data.Effects.Count>8)throw new InvalidDataException("Too many single screen effects in "+tag.TagName);
        return data.Effects.Select(e=>(object)new{flags=e.Flags,maximumDistance=e.MaximumDistance,lifetime=e.Lifetime,
            distanceFalloff=ScreenEffectMapping(e.Distance),timeFalloff=ScreenEffectMapping(e.Time),angleFalloff=ScreenEffectMapping(e.Angle),
            values=new[]{e.Exposure,e.HueLeft,e.HueRight,e.Saturation,e.Desaturation,e.ContrastEnhance,e.GammaEnhance,e.GammaReduce,e.FilterR,e.FilterG,e.FilterB,e.FloorR,e.FloorG,e.FloorB}}).ToArray();
    }
    // sefc parts of an effect and of the effects it nests, with the part's location name
    // (a model marker for object effects, a surface direction for surface-created effects)
    // and local point. Event starts are midpoints of the authored delay/duration ranges; the
    // viewer re-draws direct events from its record schedule and marks nested ones approximate.
    void CollectScreenEffectParts(IIndexItem tag,bool nested,float offset,HashSet<int> seen,List<object> parts)
    {
        if(!seen.Add(tag.Id)||seen.Count>16)return;
        var effect=tag.ReadMetadata<FxEffect>();float eventStart=0;
        for(int ei=0;ei<effect.Events.Count;ei++){
            var ev=effect.Events[ei];var duration=(ev.DurationLow+ev.DurationHigh)/2;
            if((effect.Flags&2)!=0)eventStart=0;
            eventStart+=(ev.DelayLow+ev.DelayHigh)/2;if((ev.Flags&1)!=0){eventStart+=duration;continue;}
            foreach(var part in ev.Parts){
                if(!part.Type.IsValid)continue;var type=part.Type.Tag.ClassCode;
                if(type=="effe"){CollectScreenEffectParts(part.Type.Tag,true,offset+eventStart,new HashSet<int>(seen),parts);continue;}
                if(type!="sefc")continue;
                string? location=part.Location>=0&&part.Location<effect.Locations.Count?effect.Locations[part.Location].Marker.Value:null;
                parts.Add(new{eventIndex=ei,eventStart=offset+eventStart,nested,effectTag=tag.Id,location,locationIndex=(int)part.Location,
                    environment=(int)part.Environment,camera=(int)part.Camera,localPosition=XYZ(part.Position.ToVector3()),yaw=part.Yaw,pitch=part.Pitch,
                    source=part.Type.Tag.TagName,sefcTag=part.Type.Tag.Id,definitions=ScreenEffectDefinitions(part.Type.Tag)});
            }
            eventStart+=duration;
        }
    }
    string? Texture(IEnumerable<FxShader> shaders)
    {
        var shader=shaders.FirstOrDefault();var binding=shader?.Textures.FirstOrDefault();if(binding==null||!binding.Bitmap.IsValid)return null;
        // Postprocess blend mode: 1 additive, 2 multiply, 3 alpha_blend, 5 pre_multiplied_alpha,
        // 9 add_src_times_srcalpha. The map-effect pass draws all but multiply, which needs
        // the multiplicative render-target contract (dynamic native particles only).
        if(!(dynamic?new uint[]{1,2,3,5,9}:new uint[]{1,3,5,9}).Contains(shader!.Blend))throw new InvalidDataException("Unsupported effect blend mode "+shader.Blend);
        return TextureBinding(binding);
    }
    // The particle render_method template; its name encodes the particle.rmdf option
    // indices (albedo, blend_mode, specialized_rendering, lighting, render_targets,
    // depth_fade, black_point, fog, frame_blend, self_illumination).
    static string? ShaderTemplate(IEnumerable<FxShader> shaders){var template=shaders.FirstOrDefault()?.Template;return template!=null&&template.Value.IsValid?template.Value.Tag.TagName:null;}
    string TextureBinding(FxTexture binding){
        var key=(binding.Bitmap.Tag.Id,(int)binding.Index);if(textures.TryGetValue(key,out var file))return file;
        var image=binding.Bitmap.Tag.ReadMetadata<BitmapTag>().ToDds(binding.Index).ToBitmapSource();
        if(image.PixelWidth>2048||image.PixelHeight>2048)throw new InvalidDataException("Effect bitmap exceeds supported dimensions");
        file=$"effect-{key.Item1}-{key.Item2}.png";var encoder=new PngBitmapEncoder();encoder.Frames.Add(BitmapFrame.Create(image));using var dest=File.Create(Path.Combine(output,file));encoder.Save(dest);textures[key]=file;return file;
    }
    // Static object-attachment lens flares. tag_test 14093640E..14093683E (halo3.dll equivalent) submits
    // each `lens` attachment through 1408FA990 with source 2, age 0, function input 1 x primary x secondary
    // scale, colour from the change colour (global white 140FE9214 when none), and the marker matrix
    // (forward +0, position +0x24, scale -4). Exported: the definition, the corona rotation function
    // (1408FAEF0) and element 0 of each time/age animation block (1408F8C48..1408F8E68). Skipped: object
    // function inputs (attachment scale functions, colour animation input variables) and change colours.
    void LensFlare(FxAttachment a,Model? model,Matrix4x4 world,string id)
    {
        var tag=a.Type.Tag;
        // 14093673D..140936791: input = value of the named object function (140A42C70 lookup, 0 when the
        // object lacks it, which suppresses the submit); needs per-object function state the export lacks.
        if(!Invalid(a.Primary)||!Invalid(a.Secondary)){Skip(id,"lens flare "+tag.TagName+": attachment scale functions "+a.Primary+"/"+a.Secondary+" need the object's function values (14093673D)");return;}
        if(a.ChangeColor!=0){Skip(id,"lens flare "+tag.TagName+": attachment change colour");return;}
        var transform=Marker(model,a.Marker.ToString(),world);
        if(transform==null){Skip(id,"lens flare "+tag.TagName+": missing marker "+a.Marker);return;}
        try{
            var def=tag.ReadMetadata<LensFlareTag>();
            // 0x4/0x8 only first/third person (1408F9553, needs 1408D3F20), 0x100 don't render while zoomed (1408F946C).
            var reason=LensFlareUnsupported(def)??((def.Flags&(4|8|0x100))!=0?"view-dependent flags 0x"+def.Flags.ToString("x"):null);
            if(reason!=null){Skip(id,"lens flare "+tag.TagName+": "+reason);return;}
            var m=transform.Value;var axis=Vector3.TransformNormal(Vector3.UnitX,m);var scale=axis.Length();
            if(!(scale>0)){Skip(id,"lens flare "+tag.TagName+": degenerate marker");return;}
            var reflections=LensFlareReflections(def,out reason);
            if(reflections==null){Skip(id,"lens flare "+tag.TagName+": "+reason);return;}
            placements++;
            lensFlares.Add(new{id,source=tag.TagName,tagIndex=tag.Id,position=XYZ(m.Translation),direction=XYZ(Vector3.Normalize(axis)),scale,
                falloffAngle=def.FalloffAngle,cutoffAngle=def.CutoffAngle,occlusionReflectionIndex=def.OcclusionReflectionIndex,occlusionOffsetDistance=def.OcclusionOffsetDistance,
                occlusionOffsetDirection=(int)def.OcclusionOffsetDirection,occlusionInnerRadiusScale=(int)def.OcclusionInnerRadiusScale,
                nearFadeBegin=def.NearFadeBegin,nearFadeEnd=def.NearFadeEnd,nearFade=def.NearFade,farFade=def.FarFade,flags=(int)def.Flags,falloffFunction=(int)def.FalloffFunction,
                rotationFunction=(int)def.RotationFunction,rotationFunctionScale=def.RotationFunctionScale,animationFlags=(int)def.AnimationFlags,
                // Only element 0 of each block is read (4032DF10(block,0,..) at 1408F8C58/8C81/8D39/8DA7/8E20/8E4F).
                timeBrightness=def.TimeBrightness.Count>0?FunctionData(def.TimeBrightness[0]):null,ageBrightness=def.AgeBrightness.Count>0?FunctionData(def.AgeBrightness[0]):null,
                timeColor=def.TimeColor.Count>0?FunctionData(def.TimeColor[0].Function):null,ageColor=def.AgeColor.Count>0?FunctionData(def.AgeColor[0].Function):null,
                timeRotation=def.TimeRotation.Count>0?FunctionData(def.TimeRotation[0]):null,ageRotation=def.AgeRotation.Count>0?FunctionData(def.AgeRotation[0]):null,reflections});
        }catch(Exception e){Skip(id,"lens flare "+tag.TagName+": "+e.Message);}
    }
    static string? LensFlareUnsupported(LensFlareTag def)
    {
        // 1408FAEF0 handles types 1..4 and asserts on anything else.
        if(def.RotationFunction<0||def.RotationFunction>4)return "corona rotation function "+def.RotationFunction;
        // Colour animation input variable: object function value (1408F8D51 -> 140A42EF0) for object sources.
        if(def.TimeColor.Count>0&&!Invalid(def.TimeColor[0].InputVariable)||def.AgeColor.Count>0&&!Invalid(def.AgeColor[0].InputVariable))return "colour animation object-function input";
        if(def.Reflections.Count==0||def.Reflections.Count>32)return "reflection count "+def.Reflections.Count;
        return null;
    }
    List<object>? LensFlareReflections(LensFlareTag def,out string? reason)
    {
        reason=null;var reflections=new List<object>();
        foreach(var r in def.Reflections){
            var source=r.BitmapOverride.IsValid?r.BitmapOverride:def.Bitmap;
            if(!source.IsValid){reason="reflection without bitmap";return null;}
            var bitmap=source.Tag.ReadMetadata<BitmapTag>();
            if(r.BitmapIndex<0||r.BitmapIndex>=bitmap.Bitmaps.Count){reason="bitmap index "+r.BitmapIndex;return null;}
            var image=bitmap.Bitmaps[r.BitmapIndex];
            var texture=BitmapImage(source.Tag,r.BitmapIndex);
            reflections.Add(new{flags=(int)r.Flags,texture,imageSize=new[]{(int)image.Width,(int)image.Height},
                view=NativeLightingAssets.NativeSrgbView(Convert.ToInt32(image.BitmapFormat),(int)image.Curve)?"srgb":"linear",
                rotationOffset=r.RotationOffset,axisOffset=r.AxisOffset,offsetBounds=new[]{r.OffsetMin,r.OffsetMax},
                radiusCurve=FunctionData(r.RadiusCurve),scaleXCurve=FunctionData(r.ScaleXCurve),scaleYCurve=FunctionData(r.ScaleYCurve),brightnessCurve=FunctionData(r.BrightnessCurve),
                color=new[]{r.R,r.G,r.B},modulationFactor=r.ModulationFactor,tintPower=r.TintPower});
        }
        return reflections;
    }
    // A weapon's lens attachment definition, without a placement: halo3.dll 0x1802B5E50 submits it every
    // frame at each instance of the attachment marker, first-person flag from 0x18028CDC0, input =
    // primary x secondary function value (0 when inactive, which suppresses the submit). The view flags
    // (0x4/0x8 first/third person only, 0x100 hidden while zoomed) are kept for the viewer's gate.
    object WeaponLensFlare(IIndexItem tag)
    {
        try{
            var def=tag.ReadMetadata<LensFlareTag>();string? reason=LensFlareUnsupported(def);
            var reflections=reason==null?LensFlareReflections(def,out reason):null;
            if(reflections==null)return new{tagIndex=tag.Id,source=tag.TagName,unsupported=reason};
            return new{tagIndex=tag.Id,source=tag.TagName,
                falloffAngle=def.FalloffAngle,cutoffAngle=def.CutoffAngle,occlusionReflectionIndex=def.OcclusionReflectionIndex,occlusionOffsetDistance=def.OcclusionOffsetDistance,
                occlusionOffsetDirection=(int)def.OcclusionOffsetDirection,occlusionInnerRadiusScale=(int)def.OcclusionInnerRadiusScale,
                nearFadeBegin=def.NearFadeBegin,nearFadeEnd=def.NearFadeEnd,nearFade=def.NearFade,farFade=def.FarFade,flags=(int)def.Flags,falloffFunction=(int)def.FalloffFunction,
                rotationFunction=(int)def.RotationFunction,rotationFunctionScale=def.RotationFunctionScale,animationFlags=(int)def.AnimationFlags,
                timeBrightness=def.TimeBrightness.Count>0?FunctionData(def.TimeBrightness[0]):null,ageBrightness=def.AgeBrightness.Count>0?FunctionData(def.AgeBrightness[0]):null,
                timeColor=def.TimeColor.Count>0?FunctionData(def.TimeColor[0].Function):null,ageColor=def.AgeColor.Count>0?FunctionData(def.AgeColor[0].Function):null,
                timeRotation=def.TimeRotation.Count>0?FunctionData(def.TimeRotation[0]):null,ageRotation=def.AgeRotation.Count>0?FunctionData(def.AgeRotation[0]):null,reflections};
        }catch(Exception e){return new{tagIndex=tag.Id,source=tag.TagName,unsupported=e.Message};}
    }
    // Bound by image index (4061EE20 from 1408D6D85), shared with the effect texture table.
    string BitmapImage(IIndexItem tag,int index){
        var key=(tag.Id,index);if(textures.TryGetValue(key,out var file))return file;
        var image=tag.ReadMetadata<BitmapTag>().ToDds(index).ToBitmapSource();
        if(image.PixelWidth>2048||image.PixelHeight>2048)throw new InvalidDataException("Effect bitmap exceeds supported dimensions");
        file=$"effect-{key.Item1}-{key.Item2}.png";var encoder=new PngBitmapEncoder();encoder.Frames.Add(BitmapFrame.Create(image));using var dest=File.Create(Path.Combine(output,file));encoder.Save(dest);textures[key]=file;return file;
    }
    string FunctionData(LensFlareFunction f){
        if(f.Count<=0||f.Count>65536)throw new InvalidDataException("Invalid lens flare function size "+f.Count);
        using var reader=cache.CreateReader(cache.DefaultAddressTranslator);reader.Seek(f.Pointer.Address,System.IO.SeekOrigin.Begin);return Convert.ToBase64String(reader.ReadBytes(f.Count));
    }
    byte[] Data(FxProperty p)
    {
        if(p.Count==0)return Array.Empty<byte>();if(p.Count<0||p.Count>65536)throw new InvalidDataException("Invalid effect function size");
        using var reader=cache.CreateReader(cache.DefaultAddressTranslator);reader.Seek(p.Pointer.Address,System.IO.SeekOrigin.Begin);return reader.ReadBytes(p.Count);
    }
    float Scalar(FxProperty p,float input,float random)
    {
        // Preview keeps full-detail LOD (1), so Times LocationLod is an identity.
        if(p.Modifier!=0&&!(p.Modifier==2&&p.ModifierInput==11))throw new InvalidDataException("Unsupported effect property modifier");
        var b=Data(p);if(b.Length<32)return p.Constant;
        float result=Function(b,input,random);if(b[2]==0){var min=BitConverter.ToSingle(b,4);var max=BitConverter.ToSingle(b,8);result=min+(max-min)*result;}
        if(!float.IsFinite(result))throw new InvalidDataException("Non-finite effect profile");return result;
    }
    float[] Color(FxProperty p,float input,float random)
    {
        if(p.Modifier!=0)throw new InvalidDataException("Unsupported effect color modifier");
        var b=Data(p);if(b.Length<32||b[2]==0)return new[]{1f,1f,1f};
        var t=Function(b,input,random);var first=BitConverter.ToUInt32(b,16);var second=BitConverter.ToUInt32(b,4);
        if(b[2]==1)first=second;
        return new[]{16,8,0}.Select(shift=>(((first>>shift)&255)*(1-t)+((second>>shift)&255)*t)/255f).ToArray();
    }
    // Serialized function curves are already cubic polynomials in normalized profile/particle age.
    static float Function(byte[] b,float x,float random)
    {
        float F(int o)=>BitConverter.ToSingle(b,o);
        float Poly(int o)=>((F(o)*x+F(o+4))*x+F(o+8))*x+F(o+12);
        float y;
        switch(b[0]) {
            case 0:y=x;break;
            case 1:y=(b[1]&1)!=0?random:0;break;
            case 4:if(b.Length<40)throw new InvalidDataException("Truncated linear effect curve");y=F(32)*x+F(36);break;
            case 7:if(b.Length<52)throw new InvalidDataException("Truncated cubic effect curve");y=Poly(36);break;
            case 8:
                if(b.Length<36)throw new InvalidDataException("Truncated effect spline");var count=BitConverter.ToInt32(b,32);
                if(count<1||count>256)throw new InvalidDataException("Invalid effect spline segments");
                int seg=36;
                for(int i=0;;i++){
                    if(seg+8>b.Length)throw new InvalidDataException("Truncated effect spline segment");
                    int size=b[seg]==7?24:b[seg]==4?16:0;if(size==0||seg+size>b.Length)throw new InvalidDataException("Unsupported effect spline segment");
                    if(i==count-1||x<=F(seg+4)){y=b[seg]==7?Poly(seg+8):F(seg+8)*x+F(seg+12);break;}seg+=size;
                }break;
            default:throw new InvalidDataException("Unsupported effect function opcode "+b[0]);
        }
        return (b[1]&4)!=0?Math.Clamp(y,0,1):y;
    }
}

internal class FxScenario {
    [Offset(432)]public BlockCollection<FxPlacement> Placements{get;set;}=null!;
    [Offset(444)]public BlockCollection<ObjectPaletteBlock> Palette{get;set;}=null!;
}
[FixedSize(84)]internal class FxPlacement {
    [Offset(0)]public short Palette{get;set;} [Offset(4)]public uint Flags{get;set;}
    [Offset(8)]public RealVector3 Position{get;set;} [Offset(20)]public EulerAngles Rotation{get;set;} [Offset(32)]public float Scale{get;set;}
}
internal class ImpactProjectile {
    [Offset(0x80)]public TagReference MaterialEffects{get;set;} [Offset(0x128)]public TagReference DetonationStarted{get;set;}
    [Offset(0x138)]public TagReference DetonationAirborne{get;set;} [Offset(0x148)]public TagReference DetonationGround{get;set;} [Offset(0x178)]public TagReference SuperDetonation{get;set;}
    [Offset(0x1D0)]public TagReference ImpactEffect{get;set;} [Offset(0x1E0)]public TagReference ObjectImpactEffect{get;set;}
}
internal class FiringWeapon {[Offset(0x43C)]public BlockCollection<FiringBarrel> Barrels{get;set;}=null!;}
[FixedSize(0x134)]internal class FiringBarrel {[Offset(0)]public int Flags{get;set;} [Offset(0x128)]public BlockCollection<FiringEffectEntry> FiringEffects{get;set;}=null!;}
[FixedSize(0xC4)]internal class FiringEffectEntry {
    [Offset(0)]public short ShotCountLower{get;set;} [Offset(2)]public short ShotCountUpper{get;set;}
    [Offset(4)]public TagReference Firing{get;set;} [Offset(0x14)]public TagReference Misfire{get;set;}
    [Offset(0x24)]public TagReference Empty{get;set;} [Offset(0x34)]public TagReference Secondary{get;set;}
}
// Biped definition fields 0x37F3D8 reads: obje +0x1A sweetener size (0x2463B4 argument 8), +0x80
// material effects (datum +0x8C); bipd +0x3F0 contact points (address +0x3F4, stride 4 marker ids).
internal class FootstepBiped {
    [Offset(0x1A)]public byte SweetenerSize{get;set;} [Offset(0x80)]public TagReference MaterialEffects{get;set;}
    [Offset(0x3F0)]public BlockCollection<FootstepContactPoint> ContactPoints{get;set;}=null!;
}
[FixedSize(4)]internal class FootstepContactPoint {[Offset(0)]public StringId Marker{get;set;}}
internal class ImpactGlobals {[Offset(0x464)]public BlockCollection<ImpactGlobalMaterial> Materials{get;set;}=null!;}
[FixedSize(0x170)]internal class ImpactGlobalMaterial {
    [Offset(0)]public StringId Name{get;set;} [Offset(8)]public short Parent{get;set;}
    [Offset(0xC0)]public TagReference SweetenerEffectSmall{get;set;} [Offset(0xD0)]public TagReference SweetenerEffectMedium{get;set;} [Offset(0xE0)]public TagReference SweetenerEffectLarge{get;set;}
}
internal class ImpactMaterialEffects {[Offset(0)]public BlockCollection<ImpactMaterialType> Types{get;set;}=null!;}
[FixedSize(0x24)]internal class ImpactMaterialType {[Offset(0xC)]public BlockCollection<ImpactMaterialEntry> Sounds{get;set;}=null!; [Offset(0x18)]public BlockCollection<ImpactMaterialEntry> Effects{get;set;}=null!;}
[FixedSize(0x28)]internal class ImpactMaterialEntry {
    [Offset(0)]public TagReference Tag{get;set;} [Offset(0x10)]public TagReference Secondary{get;set;}
    [Offset(0x20)]public StringId Material{get;set;} [Offset(0x24)]public short RuntimeMaterial{get;set;} [Offset(0x26)]public byte Sweetener{get;set;}
}
// jpt!: radius 0x0 .. shake radius 0x68, player responses block 0x78, damage response 0x84 (datum +0x90).
internal class DamageEffectResponse {[Offset(0x84)]public TagReference DamageResponse{get;set;}}
// matg player information block 0x434 (address +0x438 read by 0x1801B3787); only element 0 is read.
internal class DamageResponseGlobals {[Offset(0x434)]public BlockCollection<DamageResponsePlayerInformation> PlayerInformation{get;set;}=null!;}
[FixedSize(0xC0)]internal class DamageResponsePlayerInformation {[Offset(0xB0)]public TagReference DefaultDamageResponse{get;set;}}
internal class DamageResponseDefinition {[Offset(0)]public BlockCollection<DamageResponseClass> Classes{get;set;}=null!;}
// damage_response_class_block (0xC0). Offsets are the ones 0x1801B38B4/0x1801B46C0/0x1801B403C
// and tag_test 0x1405B8B80/0x1405B9410/0x1405B8F60/0x1405B9360/0x1405B7F70 read.
[FixedSize(0xC0)]internal class DamageResponseClass {
    [Offset(0)]public short Type{get;set;} [Offset(2)]public short Flags{get;set;}
    [Offset(4)]public short FlashType{get;set;} [Offset(6)]public short FlashPriority{get;set;} [Offset(8)]public float FlashDuration{get;set;}
    [Offset(0xC)]public short FlashFade{get;set;} [Offset(0x10)]public float FlashIntensity{get;set;}
    [Offset(0x14)]public float FlashA{get;set;} [Offset(0x18)]public float FlashR{get;set;} [Offset(0x1C)]public float FlashG{get;set;} [Offset(0x20)]public float FlashB{get;set;}
    [Offset(0x24)]public float BlurDuration{get;set;} [Offset(0x28)]public short BlurPriority{get;set;} [Offset(0x2A)]public short BlurFade{get;set;}
    [Offset(0x2C)]public float BlurEffectScale{get;set;} [Offset(0x30)]public float BlurCapScale{get;set;} [Offset(0x34)]public float BlurCenterFalloffScale{get;set;}
    [Offset(0x38)]public float DirectionalDuration{get;set;} [Offset(0x3C)]public short DirectionalFade{get;set;} [Offset(0x40)]public float DirectionalSize{get;set;}
    [Offset(0x44)]public float DirectionalInner{get;set;} [Offset(0x48)]public float DirectionalOuter{get;set;}
    [Offset(0x4C)]public float DirectionalA{get;set;} [Offset(0x50)]public float DirectionalR{get;set;} [Offset(0x54)]public float DirectionalG{get;set;} [Offset(0x58)]public float DirectionalB{get;set;}
    [Offset(0x8C)]public float ImpulseDuration{get;set;} [Offset(0x90)]public short ImpulseFade{get;set;} [Offset(0x94)]public float ImpulseRotation{get;set;}
    [Offset(0x98)]public float ImpulsePushback{get;set;} [Offset(0x9C)]public float ImpulseJitterMin{get;set;} [Offset(0xA0)]public float ImpulseJitterMax{get;set;}
    [Offset(0xA4)]public float ShakeDuration{get;set;} [Offset(0xA8)]public short ShakeFalloff{get;set;} [Offset(0xAC)]public float ShakeRandomTranslation{get;set;}
    [Offset(0xB0)]public float ShakeRandomRotation{get;set;} [Offset(0xB4)]public short ShakeWobbleFunction{get;set;} [Offset(0xB8)]public float ShakeWobblePeriod{get;set;}
    [Offset(0xBC)]public float ShakeWobbleWeight{get;set;}
}
internal class FxObject:ObjectTag {[Offset(188)]public BlockCollection<FxAttachment> Attachments{get;set;}=null!;}
[FixedSize(32)]internal class FxAttachment {
    [Offset(0)]public TagReference Type{get;set;} [Offset(16)]public StringId Marker{get;set;}
    [Offset(20)]public short ChangeColor{get;set;}
    [Offset(24)]public StringId Primary{get;set;} [Offset(28)]public StringId Secondary{get;set;}
}
// lens_flare (lens), 0x9C bytes. Offsets are the ones tag_test 1408F8880/1408F93E0/1408FB510 and
// halo3.dll 180296A74 read: angles +0/+4 (radians, compared with acos), occlusion reflection index +8,
// offset distance +0xC, offset direction +0x10, inner radius scale +0x12, near fade begin/end +0x14/+0x18,
// near/far fade +0x1C/+0x20, bitmap +0x24 (index +0x30), flags +0x34, rotation function +0x38,
// falloff function +0x40, reflections +0x44 (stride 0x9C), animation flags +0x50, time/age
// brightness/color/rotation blocks +0x54/+0x60/+0x6C/+0x78/+0x84/+0x90.
internal class LensFlareTag {
    [Offset(0)]public float FalloffAngle{get;set;} [Offset(4)]public float CutoffAngle{get;set;}
    [Offset(8)]public int OcclusionReflectionIndex{get;set;} [Offset(12)]public float OcclusionOffsetDistance{get;set;}
    [Offset(16)]public short OcclusionOffsetDirection{get;set;} [Offset(18)]public short OcclusionInnerRadiusScale{get;set;}
    [Offset(20)]public float NearFadeBegin{get;set;} [Offset(24)]public float NearFadeEnd{get;set;}
    [Offset(28)]public float NearFade{get;set;} [Offset(32)]public float FarFade{get;set;}
    [Offset(36)]public TagReference Bitmap{get;set;}
    [Offset(52)]public ushort Flags{get;set;} [Offset(56)]public short RotationFunction{get;set;} [Offset(60)]public float RotationFunctionScale{get;set;} [Offset(64)]public short FalloffFunction{get;set;}
    [Offset(68)]public BlockCollection<LensFlareReflection> Reflections{get;set;}=null!; [Offset(80)]public ushort AnimationFlags{get;set;}
    [Offset(84)]public BlockCollection<LensFlareFunction> TimeBrightness{get;set;}=null!; [Offset(96)]public BlockCollection<LensFlareFunction> AgeBrightness{get;set;}=null!;
    [Offset(108)]public BlockCollection<LensFlareColorFunction> TimeColor{get;set;}=null!; [Offset(120)]public BlockCollection<LensFlareColorFunction> AgeColor{get;set;}=null!;
    [Offset(132)]public BlockCollection<LensFlareFunction> TimeRotation{get;set;}=null!; [Offset(144)]public BlockCollection<LensFlareFunction> AgeRotation{get;set;}=null!;
}
// Reflection: flags +0, bitmap index +4 (1408F95EF), bitmap override +8 (index +0x14), rotation offset
// +0x18 (degrees, 1408F8F7E), axis offset +0x1C, offset bounds +0x20/+0x24 (0x350002), radius /
// scale X / scale Y / brightness curves +0x38/+0x4C/+0x60/+0x74, colour +0x88, modulation factor
// +0x94, tint power +0x98. The radius/brightness bounds (+0x28/+0x30) are not read by the renderer.
[FixedSize(0x9C)]internal class LensFlareReflection {
    [Offset(0)]public ushort Flags{get;set;} [Offset(4)]public short BitmapIndex{get;set;} [Offset(8)]public TagReference BitmapOverride{get;set;}
    [Offset(0x18)]public float RotationOffset{get;set;} [Offset(0x1C)]public float AxisOffset{get;set;}
    [Offset(0x20)]public float OffsetMin{get;set;} [Offset(0x24)]public float OffsetMax{get;set;}
    [Offset(0x38)]public LensFlareFunction RadiusCurve{get;set;}=null!; [Offset(0x4C)]public LensFlareFunction ScaleXCurve{get;set;}=null!;
    [Offset(0x60)]public LensFlareFunction ScaleYCurve{get;set;}=null!; [Offset(0x74)]public LensFlareFunction BrightnessCurve{get;set;}=null!;
    [Offset(0x88)]public float R{get;set;} [Offset(0x8C)]public float G{get;set;} [Offset(0x90)]public float B{get;set;}
    [Offset(0x94)]public float ModulationFactor{get;set;} [Offset(0x98)]public float TintPower{get;set;}
}
// c_function_definition data reference (size +0, address +0xC), stride 0x14 (1408F8C54).
[FixedSize(0x14)]internal class LensFlareFunction {[Offset(0)]public int Count{get;set;} [Offset(12)]public Pointer Pointer{get;set;}}
// Colour animation element (0x24): input variable +0, range variable +4, output modifier +8,
// modifier input +0xC, colour function +0x10 (1408F8D48 evaluates rax+0x10).
[FixedSize(0x24)]internal class LensFlareColorFunction {[Offset(0)]public StringId InputVariable{get;set;} [Offset(0x10)]public LensFlareFunction Function{get;set;}=null!;}
internal class FxEffect {
    [Offset(0)]public uint Flags{get;set;} [Offset(24)]public short Loop{get;set;}
    [Offset(44)]public BlockCollection<FxEvent> Events{get;set;}=null!;
    [Offset(32)]public BlockCollection<FxLocation> Locations{get;set;}=null!;
}
[FixedSize(12)]internal class FxLocation{[Offset(0)]public StringId Marker{get;set;}}
[FixedSize(68)]internal class FxEvent {
    [Offset(16)]public float DelayLow{get;set;} [Offset(20)]public float DelayHigh{get;set;}
    [Offset(24)]public float DurationLow{get;set;} [Offset(28)]public float DurationHigh{get;set;}
    [Offset(4)]public uint Flags{get;set;} [Offset(32)]public BlockCollection<FxPart> Parts{get;set;}=null!;
    [Offset(56)]public BlockCollection<FxSystem> Particles{get;set;}=null!;
}
// effect_part_block (H3EK): +0 create in, +4 location, +8 flags (word), +0xB camera mode, +0x10
// type, +0x3C radius modifier bounds, +0x44 relative offset, +0x50 orientation, +0x58/+0x5C A/B
// scales values. tag_test 0x14045D366 reads flags bit 1 (offset origin away from geometry, by
// radius modifier bounds) and bit 2 (never attached) as "create unattached", and A/B scales bit 5
// as the type scale passed to part creation 0x14045C580.
[FixedSize(96)]internal class FxPart {
    [Offset(0)]public short Environment{get;set;} [Offset(4)]public short Location{get;set;} [Offset(8)]public ushort Flags{get;set;} [Offset(11)]public byte Camera{get;set;}
    [Offset(16)]public TagReference Type{get;set;} [Offset(60)]public float RadiusLow{get;set;} [Offset(64)]public float RadiusHigh{get;set;}
    [Offset(68)]public RealVector3 Position{get;set;} [Offset(80)]public float Yaw{get;set;} [Offset(84)]public float Pitch{get;set;}
    [Offset(88)]public uint AScales{get;set;} [Offset(92)]public uint BScales{get;set;}
}
internal class FxAreaScreenEffect {[Offset(0)]public BlockCollection<FxSingleScreenEffect> Effects{get;set;}=null!;}
// scenario +0x670 global screen effect (H3EK warehouse.scenario field "global screen effect",
// between "camera effects" and "atmospheric"; halo3.dll 0x1801C6584 reads its index at +0x67C).
internal class ScenarioScreenEffect {[Offset(0x670)]public TagReference Global{get;set;}}
[FixedSize(0x84)]internal class FxSingleScreenEffect {
    [Offset(4)]public uint Flags{get;set;} [Offset(8)]public float MaximumDistance{get;set;}
    [Offset(0xC)]public CameraGradingFunctionReference Distance{get;set;}=null!; [Offset(0x20)]public float Lifetime{get;set;}
    [Offset(0x24)]public CameraGradingFunctionReference Time{get;set;}=null!; [Offset(0x38)]public CameraGradingFunctionReference Angle{get;set;}=null!;
    [Offset(0x4C)]public float Exposure{get;set;} [Offset(0x50)]public float HueLeft{get;set;} [Offset(0x54)]public float HueRight{get;set;}
    [Offset(0x58)]public float Saturation{get;set;} [Offset(0x5C)]public float Desaturation{get;set;} [Offset(0x60)]public float ContrastEnhance{get;set;}
    [Offset(0x64)]public float GammaEnhance{get;set;} [Offset(0x68)]public float GammaReduce{get;set;}
    [Offset(0x6C)]public float FilterR{get;set;} [Offset(0x70)]public float FilterG{get;set;} [Offset(0x74)]public float FilterB{get;set;}
    [Offset(0x78)]public float FloorR{get;set;} [Offset(0x7C)]public float FloorG{get;set;} [Offset(0x80)]public float FloorB{get;set;}
}
internal class FxVolumes {[Offset(0)]public BlockCollection<FxVolume> Values{get;set;}=null!;}
[FixedSize(380)]internal class FxVolume {
    [Offset(44)]public BlockCollection<FxShader> Shaders{get;set;}=null!; [Offset(72)]public float Brightness{get;set;}
    [Offset(76)]public FxProperty Length{get;set;}=null!; [Offset(108)]public FxProperty Offset{get;set;}=null!;
    [Offset(140)]public FxProperty ProfileDensity{get;set;}=null!; [Offset(172)]public FxProperty ProfileLength{get;set;}=null!;
    [Offset(204)]public FxProperty Thickness{get;set;}=null!; [Offset(236)]public FxProperty Color{get;set;}=null!;
    [Offset(268)]public FxProperty Alpha{get;set;}=null!; [Offset(300)]public FxProperty Intensity{get;set;}=null!;
}
[FixedSize(132)]internal class FxShader {[Offset(0)]public TagReference Template{get;set;}[Offset(16)]public BlockCollection<FxTexture> Textures{get;set;}=null!;[Offset(28)]public BlockCollection<FxParticleRectangle> Constants{get;set;}=null!;[Offset(104)]public uint Blend{get;set;}}
[FixedSize(28)]internal class FxTexture {[Offset(0)]public TagReference Bitmap{get;set;} [Offset(16)]public short Index{get;set;}[Offset(22)]public sbyte TransformIndex{get;set;}}
[FixedSize(32)]internal class FxProperty {
    [Offset(0)]public byte Input{get;set;} [Offset(1)]public byte Range{get;set;} [Offset(2)]public byte Modifier{get;set;} [Offset(3)]public byte ModifierInput{get;set;}
    [Offset(4)]public int Count{get;set;} [Offset(16)]public Pointer Pointer{get;set;} [Offset(24)]public float Constant{get;set;}
}
[FixedSize(92)]internal class FxSystem {
    [Offset(40)]public float NearRange{get;set;}[Offset(44)]public float NearCutoff{get;set;}
    // LOD in/out distance (H3EK particle_system_definition_block_new; read as
    // system+0x34/+0x40 by the weather tile box, tag_test 1408F0CF2 -> 14089EC20).
    [Offset(0x34)]public float LodIn{get;set;}[Offset(0x40)]public float LodOut{get;set;}
    [Offset(24)]public short Coordinates{get;set;} [Offset(34)]public ushort Flags{get;set;}
    [Offset(4)]public TagReference Particle{get;set;} [Offset(20)]public uint Location{get;set;}
    [Offset(26)]public short Environment{get;set;} [Offset(30)]public short Camera{get;set;}
    [Offset(76)]public BlockCollection<FxEmitter> Emitters{get;set;}=null!;
}
[FixedSize(752)]internal class FxEmitter {
    [Offset(16)]public float ScrollU{get;set;}[Offset(20)]public float ScrollV{get;set;}
    [Offset(0)]public StringId Name{get;set;} [Offset(4)]public byte Shape{get;set;}
    [Offset(232)]public FxProperty Count{get;set;}=null!;
    [Offset(264)]public FxProperty MaxCount{get;set;}=null!;
    [Offset(168)]public FxProperty Angle{get;set;}=null!; [Offset(200)]public FxProperty AxisAngle{get;set;}=null!;
    [Offset(80)]public FxProperty DirectionMapping{get;set;}=null!; [Offset(124)]public RealVector3 DirectionEnd{get;set;}
    [Offset(360)]public EquipmentParticleMovement Movement{get;set;}=null!;
    [Offset(392)]public FxProperty Acceleration{get;set;}=null!;[Offset(424)]public RealVector3 AccelerationStart{get;set;}[Offset(436)]public RealVector3 AccelerationEnd{get;set;}
    [Offset(480)]public FxProperty Rotation{get;set;}=null!;[Offset(512)]public FxProperty RotationRate{get;set;}=null!;
    [Offset(704)]public EquipmentGpuData Gpu{get;set;}=null!;
    [Offset(24)]public FxProperty Translation{get;set;}=null!; [Offset(56)]public RealVector3 Start{get;set;} [Offset(68)]public RealVector3 End{get;set;}
    [Offset(112)]public float Yaw{get;set;} [Offset(116)]public float Pitch{get;set;}
    [Offset(136)]public FxProperty Radius{get;set;}=null!; [Offset(296)]public FxProperty Rate{get;set;}=null!; [Offset(328)]public FxProperty Life{get;set;}=null!;
    [Offset(448)]public FxProperty Velocity{get;set;}=null!; [Offset(544)]public FxProperty Size{get;set;}=null!; [Offset(576)]public FxProperty Scale{get;set;}=null!;
    [Offset(608)]public FxProperty Tint{get;set;}=null!; [Offset(640)]public FxProperty Alpha{get;set;}=null!;
}
[FixedSize(16)]internal class FxParticleRectangle{[Offset(0)]public float X{get;set;}[Offset(4)]public float Y{get;set;}[Offset(8)]public float Z{get;set;}[Offset(12)]public float W{get;set;}public float[] Values=>new[]{X,Y,Z,W};}
internal class FxParticle {
    // prt3 +0x24 curvature (TagTool Particle.Curvature, MCC Halo3Retail; between center
    // offset +0x1C and angle fade range +0x28), uploaded as particle_render_state m_curvature.
    [Offset(36)]public float Curvature{get;set;}
    [Offset(40)]public float EdgeRange{get;set;}[Offset(44)]public float EdgeCutoff{get;set;}
    [Offset(76)]public BlockCollection<ShaderOptionIndexBlock> ShaderOptions{get;set;}=null!;
    [Offset(16)]public uint AppearanceFlags{get;set;} [Offset(252)]public uint AnimationFlags{get;set;}
    [Offset(288)]public FxProperty AnimationRate{get;set;}=null!;
    [Offset(352)]public TagReference ParticleModel{get;set;}
    [Offset(256)]public FxProperty FrameIndex{get;set;}=null!;
    [Offset(380)]public BlockCollection<FxParticleRectangle> Sprites{get;set;}=null!;
    [Offset(392)]public BlockCollection<FxParticleRectangle> Frames{get;set;}=null!;
    [Offset(20)]public short Style{get;set;} [Offset(100)]public BlockCollection<FxShader> Shaders{get;set;}=null!;
    [Offset(124)]public FxProperty Aspect{get;set;}=null!; [Offset(156)]public FxProperty Color{get;set;}=null!;
    [Offset(188)]public FxProperty Intensity{get;set;}=null!; [Offset(220)]public FxProperty Alpha{get;set;}=null!;
}
// hlmt +0x88 new damage info (stride 0xA4) -> +0x68 damage sections (stride 0x2C) -> +0x0C instant
// responses (stride 0x88): tag_test 0x140298EB9..0x140298F5F and 0x140A71E51..0x140A71E75. Response
// fields as read by 0x140A712E2..0x140A71366 / 0x140A71E75..0x140A71E94 (H3EK model XML order).
internal class ObjectDamageModel{[Offset(0x88)]public BlockCollection<ObjectDamageInfo> Info{get;set;}=null!;}
[FixedSize(0xA4)]internal class ObjectDamageInfo{[Offset(0x68)]public BlockCollection<ObjectDamageSection> Sections{get;set;}=null!;}
[FixedSize(0x2C)]internal class ObjectDamageSection{[Offset(0x0C)]public BlockCollection<ObjectInstantResponse> Responses{get;set;}=null!;}
[FixedSize(0x88)]internal class ObjectInstantResponse{
    [Offset(0x08)]public uint Flags{get;set;} [Offset(0x10)]public TagReference Generic{get;set;} [Offset(0x20)]public TagReference Specific{get;set;}
    [Offset(0x58)]public StringId EffectMarker{get;set;} [Offset(0x64)]public TagReference Delay{get;set;} [Offset(0x74)]public StringId DelayMarker{get;set;}
}
