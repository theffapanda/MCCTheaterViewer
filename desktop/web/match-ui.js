// Authored match intro selection. Runtime rules are pinned in the native audit.
(function(root){
 'use strict';
 const variants={0:'Pregame',1:'Ctf',2:'Slayer',3:'Oddball',4:'King',5:'Sandbox',6:'Vip',7:'Juggernaut',8:'Territories',9:'Assault',10:'Infection',12:'GunGame'};
 const at=(key,clock,order)=>key[0]<clock||key[0]===clock&&key[1]<=order;
 function compile(replay){
  const rows=[];let current=null,round=null,epoch=null,finished=null,mapping=null;
  for(const row of replay.uiEvidence?.globals||[]){
   if(row.entityType>10||(!row.groups&&row.type!==2))continue;
   if(row.type===2){current=0;round=0;epoch=null;finished=false;mapping=null;}
   const groups=row.groups||{};
   if(groups[0]){mapping=Array.from({length:9},(_,i)=>(groups[0]['team'+i+'PlusOne']??0)-1);}
   if(groups[2]){
    const value=groups[2].value;
    // 203957 invokes fe5e4 on a state change; state 1 stamps E11C.
    // A film beginning with an update has no proven prior-state epoch.
    if(value===1&&current!==null&&current!==1)epoch=[...row.key];
    current=value;
   }
   if(groups[3])finished=!!groups[3].value;
   if(groups[4])round=groups[4].value;
   rows.push({key:row.key,current,round,epoch,finished,mapping,sourceBit:row.sourceBit});
  }
  return {schema:'halo3-native-match-state/v1',rows};
 }
 function stateAt(timeline,clock,order=Infinity){
  let lo=0,hi=timeline.rows.length;while(lo<hi){const mid=(lo+hi)>>>1;if(at(timeline.rows[mid].key,clock,order))lo=mid+1;else hi=mid;}return timeline.rows[lo-1]??null;
 }
 function select(replay,timeline,player,clock,order=Infinity,rate=60){
  const state=stateAt(timeline,clock,order),map=root.HaloMatchUiData?.maps[replay.uiEvidence?.mapHash||replay.map?.sha256],variant=replay.gameVariant;
  if(!map)return {visible:false,unsupported:'Authored match UI for this map revision unavailable',state};
  if(!state?.epoch||!at(state.epoch,clock,order)||Math.max(0,clock-state.epoch[0])>=5*rate)return {visible:false,state};
  if(!variant||typeof variant.teamsEnabled!=='boolean'||typeof variant.noSidedRoles!=='boolean')return {visible:false,unsupported:'Recorded variant team/role bindings unavailable',state};
  player=root.HaloRoster?.forReplay(replay).byId(player?.identifier,[clock,order])??player;
  const binding=map.introBindings?.[variants[variant.engineType]],definition=binding?Object.values(map.intros).find(d=>d.id===binding.id&&d.name===binding.name):null;
  if(!definition)return {visible:false,unsupported:'Source intro definition unavailable for this engine',state};
  let role=4;
  if(!variant.noSidedRoles){
   if(!state.mapping||!Number.isInteger(player?.team))return {visible:false,unsupported:'Recorded offense/defense team mapping unavailable',state};
   const mapped=state.mapping.indexOf(player.team);role=mapped===0?2:1;
  }
  const unsupported=new Set(),widgets=[];
  function enabled(widget){
   if(!widget.StateData?.length)return true;
   return widget.StateData.some(s=>{
    for(const [name,field]of Object.entries(s))if(field?.value){
     if(name==='MultiplayerEventsFlags_H3'&&field.value===2048)continue;
     if(name==='GameStateH3MCC'&&[4,8].includes(field.value)){if(field.value!==(variant.teamsEnabled?8:4))return false;continue;}
     if(name==='GameTeam'&&(field.value&~7)===0){if(!(field.value&role))return false;continue;}
     if(name==='GameTeam'&&(field.value&24)){unsupported.add('Recorded special-player binding unavailable');return false;}
     unsupported.add('Source state predicate unavailable: '+name+'='+field.name);return false;
    }return true;
   });
  }
  for(const parent of definition.widgets){
   if(!enabled(parent))continue;
   for(const [kind,children]of [['bitmap',parent.BitmapWidgets],['text',parent.TextWidgets]])for(const child of children){
    if(enabled(child))widgets.push({kind,parent,child});
   }
  }
  return {visible:widgets.length>0,map,definition,widgets,team:player?.team,role,state,unsupported:[...unsupported]};
 }
 function attach(host){
  host.hidden=true;
  return {update(selection){
   host.hidden=true;
   // No font fallback or inspection override: source bindings alone do not
   // establish the engine's raster, tessellation, viewport, or composite.
   host.dataset.unsupported=selection.visible?'Native font raster, CHUD tessellation and final composite require verification':Array.isArray(selection.unsupported)?selection.unsupported.join('; '):selection.unsupported||'';
  }};
 }
 root.HaloMatchUi={compile,stateAt,select,attach};
})(typeof window!=='undefined'?window:globalThis);
