import assert from 'node:assert/strict';
import fs from 'node:fs';
import {nativeCrosshairState,needsCrosshairReconstruction} from '../web/slice/native-crosshair-state.js';
import {enemyUnderAim} from '../web/slice/targeting.js';

const track={id:'remote',slot:1,team:0,start:[0,0],end:[100,0]};
const frames=[{key:[1,0],actions:[{player:1,targeting:{present:false}},{player:0,targeting:{present:true,channelA:15,targetDatum:123,flags:0}}]}];
const replay={playerInputFrames:frames,gameOptions:{localMachineIdentifier:'local',players:[{index:0,machineIdentifier:'local'},{index:1,machineIdentifier:'remote'}]}};
const remote=nativeCrosshairState({frames,track,clock:1});
assert.equal(remote.state,'normal');
assert.equal(needsCrosshairReconstruction(replay,track,remote),true);
assert.equal(needsCrosshairReconstruction(replay,{...track,slot:0},remote),false,'local no-target stays authoritative');
assert.equal(needsCrosshairReconstruction(replay,track,{...remote,targetingPresent:true}),false,'present remote targeting wins');
assert.equal(needsCrosshairReconstruction(replay,track,nativeCrosshairState({frames,track,clock:100})),false,'no reconstruction after lifetime');
assert.equal(needsCrosshairReconstruction({playerInputFrames:frames},track,remote),true,'legacy metadata: slot has no recorded targeting');
assert.equal(needsCrosshairReconstruction({playerInputFrames:frames},{...track,slot:0},remote),false,'legacy metadata: slot has targeting');
assert.equal(nativeCrosshairState({frames,track:{...track,slot:0},clock:1}).state,'enemy');
const candidate={id:'enemy',team:1,points:[[10,0,0]],dead:false};
const aim=(c=[candidate],blocked=()=>false,range=17,angle=3,hostile=null)=>enemyUnderAim([0,0,0],[1,0,0],0,c,blocked,range,angle,hostile);
assert.equal(aim().id,'enemy','remote red reticle can activate');
assert.equal(aim([candidate],()=>true),null,'wall blocks target');
assert.equal(aim([candidate],()=>false,9),null,'weapon range applies');
assert.equal(aim([{...candidate,points:[[10,2,0]]}]),null,'outside aim cone');
assert.equal(aim([{...candidate,dead:true}]),null,'dead target');
assert.equal(aim([{...candidate,team:0}]),null,'teammate');
assert.equal(aim([candidate],()=>false,17,3,()=>({hostile:false})),null,'game mode alliances');
assert.equal(aim([candidate],()=>false,17,3,()=>({hostile:null})),null,'unknown hostility');
assert.equal(aim([{...candidate,team:-1}],()=>false,17,3,()=>({hostile:true})).id,'enemy','FFA hostility uses game rules');
// Optional real decoded film: all slots with absent targeting must reach the fallback.
const fixture=process.argv[2];
if(fixture){const r=JSON.parse(fs.readFileSync(fixture));const counts=new Map();
 for(const f of r.playerInputFrames)for(const a of f.actions||[])counts.set(a.player,(counts.get(a.player)||0)+(a.targeting?.present?1:0));
 let checked=0;
 for(const [slot,count] of counts)if(!count){const t=r.tracks.find(t=>t.slot===slot);if(!t)continue;const f=r.playerInputFrames.find(f=>f.key[0]>t.start[0]&&(!t.end||f.key[0]<t.end[0])&&f.actions.some(a=>a.player===slot));if(!f)continue;
  const state=nativeCrosshairState({frames:r.playerInputFrames,track:t,clock:f.key[0]});assert(needsCrosshairReconstruction(r,t,state));checked++;
 }assert(checked>0);console.log(`Real film: ${checked} slots with missing targeting use reconstruction.`);
}
console.log('Crosshair targeting regression checks passed.');
