// Definitions bundle for the native film executor (slice/native-film-state.js
// createNativeFilmState({definitions})), built from the opened map's
// weapon-state.json (desktop/extractor-source/WeaponStateAssets.cs +
// NativeFilmDefinitionAssets.cs). Nothing here is keyed by map: every field is the
// extractor's read of the cache map the film was recorded on.
//
// Field sources (retail halo3.dll b209d845):
//  * weapons[tag].magazines[] (def +0x424, stride 0x80): capacity +0xA rounds loaded
//    maximum, reserveMaximum +0xC runtime rounds inventory maximum, initialRounds +0x6
//    (35EE44 init), roundsPerTransfer +0x14 (36606C), chamberSeconds +0x18 (36A394
//    state 6), flags +0 (bit 0 read by 36606C), chamberEffect +0x60 (366270),
//    roundsRechargedPerSecond +4 (35F174).
//  * weapons[tag].reloadMode = def +0x3E6 weapon type (365EE4: 1 selects staged reload).
//  * weapons[tag].firstPerson[i].graph = def +0x3FC entry +0x1C (3A6180).
//  * weapons[tag].zoom: magnification levels/range, zoom time, zoom in/out sounds
//    (34F3D0 / 352BEC). Replaces the 38-map-hash slice/assets/native-weapon-zoom.json.
//  * units[tag].unitFlags = unit def +0xF8 (34EEF8 tests bit 8); units[tag].graph = the
//    unit model's animation graph.
//  * graphs[tag]: raw string-id routes modes -> classes -> types -> actions/overlays
//    (22EE18 / 231C78 / 26F250), weapon list, inheritance list (231AC4), animations with
//    frame/sound/effect/dialogue events (2328B8), sound/effect reference tables.
//  * globals: matg player representations (binocular zoom sounds) and player information
//    (binocular zoom count/range) for the 34F3D0 binocular route.
export const NATIVE_FILM_DEFINITIONS_SCHEMA='mcc-native-film-definitions/v1';
const ref=r=>r&&Number.isInteger(r.tagIndex)?{id:r.tagIndex,name:r.name??null,group:r.group??null}:null;
const soundRef=r=>ref(r)??{id:-1};

// Throws when the export predates the executor fields; callers report the reason.
export function nativeFilmDefinitions(weaponState,mapSha256){
 if(weaponState?.schema!=='mcc-weapon-state-assets/v1'||weaponState.sourceMapHash!==mapSha256)throw Error('weapon-state.json for the film map required');
 const film=weaponState.nativeFilm;
 if(film?.schema!==NATIVE_FILM_DEFINITIONS_SCHEMA)throw Error('weapon-state.json predates the native film definitions (extractor rebuild required)');
 const weapons={},units={},graphs={};
 for(const [key,w] of Object.entries(weaponState.weapons??{})){
  if(!w.zoom)throw Error('weapon-state.json weapon '+key+' has no zoom definition');
  weapons[key]={tagIndex:w.tagIndex,tag:w.tag,reloadMode:w.weaponTypeValue,
   magazines:(w.magazines??[]).map(m=>({capacity:m.roundsLoadedMaximum,reserveMaximum:m.roundsInventoryMaximum,initialRounds:m.roundsTotalInitial,
    roundsPerTransfer:m.roundsReloaded,chamberSeconds:m.chamberTime,flags:m.flags,chamberEffect:soundRef(m.chamberingEffect),reloadingEffect:soundRef(m.reloadingEffect),
    roundsRechargedPerSecond:m.roundsRecharged})),
   firstPerson:(w.firstPerson??[]).map(f=>({model:ref(f.model),graph:ref(f.animations)})),
   zoom:{levels:w.zoom.levels,range:[...w.zoom.range],zoomTimeSeconds:w.zoom.zoomTimeSeconds,inSound:soundRef(w.zoom.inSound),outSound:soundRef(w.zoom.outSound)},
   // def +0x3DC / +0x3E0: unit graph weapon class and type (390FF0 route check); def +0x18C.
   graphClass:w.graphClass?.id??null,graphType:w.graphType?.id??null,definitionFlags:w.fire?.flags??null};
 }
 for(const [key,u] of Object.entries(film.units??{})){
  const flags=weaponState.units?.[key]?.flags;
  // 3743F0 sets object +0x14 bit 11 only from an instant damage response flagged 0x10.
  const responses=Array.isArray(u.damageSections)?u.damageSections.flatMap(s=>s.instantResponses??[]):null;
  units[key]={tagIndex:u.tagIndex,tag:u.tag,group:u.group,unitFlags:Number.isInteger(flags)?flags:null,graph:ref(u.animationGraph),
   model:ref(u.model),renderModel:ref(u.renderModel),renderNodeCount:Number.isInteger(u.renderNodeCount)?u.renderNodeCount:null,
   damageSetsObjectFlag800:responses?responses.some(r=>r.flags&0x10):null};
 }
 for(const [key,g] of Object.entries(weaponState.graphs??{})){
  if(g.error){graphs[key]={tagIndex:g.tagIndex,tag:g.tag,error:g.error};continue;}
  if(typeof g.sha256!=='string'||!Array.isArray(g.soundReferences))throw Error('weapon-state.json graph '+key+' predates the native film definitions');
  const entry=e=>({id:e.id,label:e.label,graphIndex:e.graphIndex,animationId:e.animation});
  graphs[key]={tagIndex:g.tagIndex,tag:g.tag,sha256:g.sha256,skeletonNodeCount:g.skeletonNodeCount??null,
   modes:g.modes.map(m=>({id:m.id,label:m.label,classes:m.classes.map(c=>({id:c.id,label:c.label,types:c.types.map(t=>({id:t.id,label:t.label,actions:t.actions.map(entry),overlays:t.overlays.map(entry)}))}))})),
   weaponList:g.weaponList.map(w=>({weaponType:w.weaponNameId,weaponClass:w.weaponClassId,weaponTypeLabel:w.weaponName,weaponClassLabel:w.weaponClass})),
   inheritance:g.inheritance.map(r=>ref(r)??{id:-1}),
   animations:g.animations.map(a=>({index:a.index,id:a.id,name:a.name,frameCount:a.frameCount,events:a.frameEvents,frameEvents:a.frameEvents,
    weight:a.weight,parentAnimation:a.parentAnimation??-1,nextAnimation:a.nextAnimation??-1,
    // 26B294 restarts a looping channel here; undefined on an export that predates it.
    loopFrameIndex:Number.isInteger(a.loopFrameIndex)?a.loopFrameIndex:undefined,
    // The task-start modules call animation +0x0A (playback flags) sharedFlags (38F6E7).
    sharedFlags:Number.isInteger(a.playbackFlags)?a.playbackFlags:undefined,
    SoundEvents:a.SoundEvents,EffectEvents:a.EffectEvents,DialogueEvents:a.DialogueEvents})),
   soundReferences:g.soundReferences,effectReferences:g.effectReferences};
 }
 const gl=film.globals;
 const globals=gl?.source==='matg'?{
  representations:gl.representations.map(r=>({index:r.index,flags:r.flags,binocularIn:soundRef(r.binocularIn),binocularOut:soundRef(r.binocularOut)})),
  playerInformation:gl.playerInformation.map(p=>({index:p.index,binocularLevels:p.binocularLevels,range:[...p.binocularRange]}))
 }:null;
 return {mapSha256,weapons,units,graphs,globals,objectFlags:weaponState.objectFlags??{},strings:weaponState.strings??{},
  coverage:{weapons:Object.keys(weapons).length,units:Object.keys(units).length,graphs:Object.keys(graphs).length,graphErrors:Object.values(graphs).filter(g=>g.error).length,
   unitsWithoutFlags:Object.values(units).filter(u=>u.unitFlags===null).map(u=>u.tag),globals:!!globals}};
}
