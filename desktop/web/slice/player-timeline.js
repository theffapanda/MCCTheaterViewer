// Shared film-command time for camera, movement overlays, crouch and targeting.
// Rows keep the decoder's [simulation tick, queue order]. A missing command
// holds the previous command in this unit's life; it never borrows another life.
import {nativeDequantizeReal} from './native-film-accessors.js';

const indices=new WeakMap(),compare=(a,b)=>a[0]-b[0]||(a[1]===b[1]?0:a[1]<b[1]?-1:1);
const bound=(rows,key,after=false)=>{
 let lo=0,hi=rows.length;
 while(lo<hi){const m=(lo+hi)>>>1,c=compare(rows[m].key,key);if(c<0||after&&c===0)lo=m+1;else hi=m;}
 return lo;
};
const PI=Math.fround(Math.PI),TAU=Math.fround(2*Math.PI);
export function filmFacing(action){
 return {yaw:nativeDequantizeReal(action.yaw,0,TAU,13,false),pitch:nativeDequantizeReal(action.pitch,-PI,PI,12,false)};
}
export function filmThrottle(action){
 return [nativeDequantizeReal(action.throttleX,-1,1,5,true),nativeDequantizeReal(action.throttleY,-1,1,5,true)];
}

// E4D13 writes a command into the unit (E8DD8: facing from yaw/pitch, throttle, buttons -> 350ED4 unit control)
// only when it carries the unit's control context; a context-0 command (a life's first ticks, before the client
// takes the new unit) writes nothing, so the unit keeps the control it had: none on a new life (no throttle or
// buttons, the spawn facing). Movement, crouch and facing consumers read control()/ticks().control; at() stays the
// raw command row (weapon/event queries run their own gate, native-film-state.js).
const ownsUnit=row=>row&&row.action.context!==0;
export function playerTimeline(frames,track){
 if(!Array.isArray(frames)||!Array.isArray(track?.start)||!Number.isInteger(track.slot))throw Error('Film input frames and player lifetime required');
 let index=indices.get(frames);
 if(!index){
  const players=new Map();let last=-Infinity;
  for(const frame of frames){
   if(!Array.isArray(frame.key)||!Number.isInteger(frame.key[0]))throw Error('Film input tick required');
   last=Math.max(last,frame.key[0]);
   for(const action of frame.actions||[]){
    let rows=players.get(action.player);if(!rows)players.set(action.player,rows=[]);
    rows.push({key:frame.key,update:frame.update,action});
   }
  }
  for(const rows of players.values())rows.sort((a,b)=>compare(a.key,b.key));
  indices.set(frames,index={players,last,lives:new WeakMap()});
 }
 let life=index.lives.get(track);if(life)return life;
 const rows=index.players.get(track.slot)||[],start=track.start,end=track.end;
 const first=bound(rows,start),limit=end?bound(rows,end):rows.length;
 const last=end?end[0]-1:Math.max(start[0],index.last);
 life={start:start[0],last,trackId:track.id,lifetime:track.lifetime,
  at(clock,order=Infinity){
   const key=[Math.floor(clock),order];
   if(!Number.isFinite(clock)||compare(key,start)<0||end&&compare(key,end)>=0)return null;
   const i=Math.min(limit,bound(rows,key,true))-1;
   return i>=first?rows[i]:null;
  },
  // The unit's control at clock: the last command of this life that passed E4D13, or null.
  control(clock,order=Infinity){
   const key=[Math.floor(clock),order];
   if(!Number.isFinite(clock)||compare(key,start)<0||end&&compare(key,end)>=0)return null;
   let i=Math.min(limit,bound(rows,key,true))-1;
   while(i>=first&&!ownsUnit(rows[i]))i--;
   return i>=first?rows[i]:null;
  },
  *ticks(){
   let next=first,command=null,control=null;
   for(let tick=start[0];tick<=last;tick++){
    while(next<limit&&rows[next].key[0]<=tick){command=rows[next++];if(ownsUnit(command))control=command;}
    yield {tick,command,control};
   }
  },
  frame(clock,order=Infinity){
   const command=this.at(clock,order),tick=Math.floor(clock);
   // A command without the unit's control context (context 0: a life's first ticks, before the client takes the new unit)
   // never faces the unit (E4D13 gate, nativeCommandMatchesUnit); its yaw/pitch is the previous life's look. The replicated
   // aim disagrees with every such command (p50 87-91 deg, 233 rows on 3 films/maps) and agrees with context-1 commands (p50
   // 0.4-0.5 deg, 279k rows); consumers fall back to that aim on a null direction (the respawn camera looked backwards 2 ticks).
   const owns=c=>c&&c.action.context!==0&&Number.isInteger(c.action.yaw)&&Number.isInteger(c.action.pitch);
   let facing=owns(command)?filmFacing(command.action):null;
   // The renderer interpolates positions and weapon nodes at fractional ticks.
   // Interpolate facing on that same clock; holding integer-tick angles makes
   // the world step underneath otherwise smoothly moving first-person hands.
   // Ordered event queries and lifetime boundaries still use exact commands.
   if(facing&&clock>tick&&order===Infinity){
    const next=this.at(tick+1);
    if(owns(next)){
     const target=filmFacing(next.action),fraction=clock-tick;
     const arc=(a,b)=>Math.atan2(Math.sin(b-a),Math.cos(b-a));
     facing={yaw:facing.yaw+arc(facing.yaw,target.yaw)*fraction,pitch:facing.pitch+arc(facing.pitch,target.pitch)*fraction};
    }
   }
   const direction=facing?[Math.cos(facing.pitch)*Math.cos(facing.yaw),Math.cos(facing.pitch)*Math.sin(facing.yaw),Math.sin(facing.pitch)]:null;
   return {clock,tick,fraction:clock-tick,order,trackId:track.id,lifetime:track.lifetime,command,facing,direction};
  }
 };
 index.lives.set(track,life);return life;
}
