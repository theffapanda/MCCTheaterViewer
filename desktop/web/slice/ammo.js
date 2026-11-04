// Prefer recorded inventory snapshots. Event-based inference remains a fallback
// for older slice data and explicitly reports reconstructed:true.
// Pure timeline evaluation keeps pause, reverse seek and replay loops deterministic.
export function sampleAmmo(ammo,clock){
 if(ammo.samples){const s=ammo.samples.filter(s=>s.clock<=clock).at(-1);return {loaded:s?.loaded??null,reserve:s?.reserve??null,reloading:s?.reloading??null,capacity:ammo.capacity,mode:ammo.mode||'magazine',reconstructed:false};}
 const reloadDelay=ammo.reloadFrame/ammo.reloadFps*60;
 const completed=ammo.reloads.filter(r=>r.clock+reloadDelay<=clock).at(-1);
 const pending=ammo.reloads.filter(r=>r.clock<=clock&&r.clock+reloadDelay>clock).at(-1);
 if(!completed)return {loaded:null,reserve:null,capacity:ammo.capacity,reloading:!!pending,reconstructed:true};
 const used=ammo.shots.filter(s=>s.clock>completed.clock+reloadDelay&&s.clock<=clock).length*ammo.roundsPerShot;
 return {loaded:Math.max(0,ammo.capacity-used),reserve:null,capacity:ammo.capacity,reloading:!!pending,reconstructed:true};
}
