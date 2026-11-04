// Animation graph entry search (halo3.dll b209d845): 0x18022E28C / 0x180231C78 walk the
// mode/class/type tree with the 0x18026F250 any-fallback (bit 2 mode, bit 1 class,
// bit 0 type); an entry with graphIndex != -1 resolves through the inheritance list
// (0x180231AC4). Trees are the shape WeaponStateAssets.cs and the locomotion exporter write.
const ANY='any';
export function nativeGraphEntry(tree,mode,cls,type,block,label){
 for(let c=0;c<8;c++){
  if((c&4)&&mode===ANY||(c&2)&&cls===ANY||(c&1)&&type===ANY)continue;
  const m=tree?.find(x=>x.label===((c&4)?ANY:mode));if(!m)continue;
  const k=m.classes?.find(x=>x.label===((c&2)?ANY:cls));if(!k)continue;
  const t=k.types?.find(x=>x.label===((c&1)?ANY:type));if(!t)continue;
  const e=t[block]?.find(x=>x.label===label);
  if(e&&e.animation>=0)return {animation:e.animation,graphIndex:e.graphIndex,mode:m.label,class:k.label,type:t.label,block};
 }
 return null;
}
// First-person "dual" clips of one weapon from weapon-state.json (0x1802C4990 builds each hand
// slot from the weapon definition's first-person graph for the player representation).
// Labels are looked up as actions, then overlays, under mode "combat" with the any-fallback.
// actionLabels (per-hand states, native-dual-hand-actions.js) keep the class-"any" fallback the
// slot's lookup takes when the dual class has no entry (melee, throws); idle/moving stay dual-only.
export function firstPersonDualClips(assets,weaponTagIndex,representation=0,labels=['idle','moving'],actionLabels=[]){
 const weapon=assets?.weapons?.[weaponTagIndex],fp=weapon?.firstPerson?.[representation===1?1:0];
 const graph=fp?.animations?assets.graphs?.[fp.animations.tagIndex]:null;
 if(!graph||graph.error)return {status:'first-person-graph-missing'};
 const resolve=label=>{
  const hit=nativeGraphEntry(graph.modes,'combat','dual',ANY,'actions',label)||nativeGraphEntry(graph.modes,'combat','dual',ANY,'overlays',label);
  if(!hit)return null;
  let g=graph;
  if(hit.graphIndex!==-1){const ref=graph.inheritance?.[hit.graphIndex];g=ref?assets.graphs?.[ref.tagIndex]:null;}
  const name=g?.animations?.[hit.animation]?.name??null;
  return name?{name,class:hit.class}:null;
 };
 const clips={};
 for(const label of labels){const hit=resolve(label);clips[label]=hit?.class==='dual'?hit.name:null;}
 if(!actionLabels.length)return {status:'resolved',graphTagIndex:graph.tagIndex,clips};
 const actions={};
 for(const label of actionLabels){const hit=resolve(label);actions[label]=hit?{clip:hit.name,class:hit.class}:null;}
 return {status:'resolved',graphTagIndex:graph.tagIndex,clips,actions};
}
