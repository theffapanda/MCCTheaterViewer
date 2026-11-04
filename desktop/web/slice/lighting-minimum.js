// halo3.dll 2b7914 authored minimum-lighting scalar (selection half). The
// extractor exports scene.atmosphere.minimumLuminance (AtmosphereData.cs):
//  - default chmt from scenario+0x690;
//  - the current zone set's short at +0x24 (if >= 0 and < count) selects
//    scenario+0x6A0[index]; a NONE tag datum there keeps the default;
//  - chmt+0 reals are indexed by object type (biped 0, vehicle 1, weapon 2, ...);
//  - an index outside the block, a missing chmt, or a value <= 0 (0x180840100)
//    yields -1, which 298b50/lightingScale treat as "no minimum".
// 18A1F0 reads cinematic-in-progress: TLS+0xA8's byte +5. The HS
// cinematic_start entry (1807E0948 -> 1801F1D60) sets it at 1F1DDC;
// cinematic_stop (1807E0748 -> 1801F1F08) calls 188F2C to clear it.
// If set and the player-window camera
// pointer (+0x2B0) exists, 2B7A63..AAF recomputes exposure from camera +0x174,
// script TLS+0x128 (+8,+0xC,+0x10), brightness 1846BB9A0, camera +0x284,
// and scale 1808AD06C. This is the SAME expression 28494D..49A0 writes to
// player-window +0x2B8, used by the other branch. At our submitted draw both
// branches therefore use its resolved profile.exposure. The native branch's
// original update timing/history is not recorded and is not claimed here.
export function authoredMinimumLuminance(table,zoneSetIndex,objectType){
 if(table?.schema!=='halo3-min-luminance/v1'||!Number.isInteger(zoneSetIndex)||!Number.isInteger(objectType))throw Error('Native minimum-luminance table, zone set and object type required');
 let mountain=table.defaultMountain??null;
 const zone=zoneSetIndex>=0?table.zoneSets?.[zoneSetIndex]:undefined;
 if(zone&&zone.mountainIndex>=0&&zone.mountainIndex<(table.mountains?.length??0)){const selected=table.mountains[zone.mountainIndex];if(selected?.mountain)mountain=selected.mountain;}
 const values=mountain?.minLuminance;
 if(!Array.isArray(values)||objectType<0||objectType>=values.length)return -1;
 const v=Math.fround(values[objectType]);if(!Number.isFinite(v))throw Error('Non-finite native min luminance');
 return v>0?v:-1;
}

// Without a recorded zone-set index, apply a value only if every possible
// zone selection (including the default/no-zone case) produces that value.
// This is exact for zone-independent tables, not a guessed zone zero.
export function resolveMinimumLuminance(table,objectType,zoneSetIndex=null){
 const unresolved=reason=>({status:'unresolved',reason,authored:null,objectType,zoneSetIndex});
 if(table?.schema!=='halo3-min-luminance/v1')return unresolved('authored minimum-luminance table unavailable');
 if(!Number.isInteger(objectType))return unresolved('authored object type unavailable');
 if(zoneSetIndex!==null&&!Number.isInteger(zoneSetIndex))return unresolved('invalid active zone-set index');
 if(zoneSetIndex!==null)return {status:'resolved',authored:authoredMinimumLuminance(table,zoneSetIndex,objectType),objectType,zoneSetIndex,selection:'explicit-zone-set'};
 const authored=authoredMinimumLuminance(table,-1,objectType);
 if((table.zoneSets||[]).some((_,index)=>authoredMinimumLuminance(table,index,objectType)!==authored))return unresolved('active zone set required: authored minima differ');
 return {status:'resolved',authored,objectType,zoneSetIndex:null,selection:'zone-independent'};
}

export function submittedMinimumLighting(table,{objectType,zoneSetIndex=null,exposure},actorLighting){
 const selected=resolveMinimumLuminance(table,objectType,zoneSetIndex);
 if(selected.status!=='resolved')return {...selected,minimumLighting:-1};
 if(selected.authored<=0)return {...selected,status:'authored-disabled',minimumLighting:-1};
 if(!Number.isFinite(exposure)||exposure<=0)return {...selected,status:'unresolved',reason:'positive submitted view exposure required',minimumLighting:-1};
 // Use the recovered float32 sqrt/divide, not a post-lighting RGB floor. The
 // actor packet scales all SH bands and leaves the dominant light unchanged.
 const minimumLighting=actorLighting.minimumLighting(selected.authored,{alternate:false,cameraPresent:false,exposure});
 return {...selected,status:'applied',exposure,minimumLighting};
}
