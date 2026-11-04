import assert from 'node:assert/strict';
import {MotionSensor,SAMPLES} from '../web/slice/motion-sensor.mjs';

const sensor=new MotionSensor();
const players=[{id:'recorder',position:[0,0,0]},{id:'other',position:[3,2,0]}];
function update(viewer,epoch=0){
 const own=players.find(p=>p.id===viewer);
 sensor.update({viewKey:JSON.stringify([epoch,viewer,1]),traits:{setting:4,range:3},
  objects:players.map(p=>({...p,type:'biped',relation:p===own?1:2,hasPlayer:true,
   velocity:[2,0,0],firing:false,respawnTimerActive:false})),
  origin:own.position,yaw:.8,ticksPerSecond:30,teamsEnabled:true,sneakForward:.9});
}
for(let i=0;i<SAMPLES;i++)update('recorder');
assert(sensor.samples.some(s=>s.blips.some(b=>b.id==='other'&&(b.x!==0||b.y!==0))));
// One update per draw, including when MCC frame cadence is unavailable. Switching
// while paused must remove every sample expressed relative to the old viewer.
update('other');
let blips=sensor.samples.flatMap(s=>s.blips);
assert.equal(blips.length,2);
const self=blips.find(b=>b.id==='other');
assert.equal(self.type,1);
assert.equal(Math.abs(self.x),0);
assert.equal(Math.abs(self.y),0);
assert(blips.filter(b=>b.id==='recorder').every(b=>b.type===2));
update('other');
assert.equal(sensor.samples.flatMap(s=>s.blips).length,4,'same POV retains trails');
update('other',1);
assert.equal(sensor.samples.flatMap(s=>s.blips).length,2,'seek clears old samples');
update('recorder',1);
assert(sensor.samples.flatMap(s=>s.blips).filter(b=>b.type===1).every(b=>b.id==='recorder'&&b.x===0&&b.y===0));
console.log('Motion sensor POV switching and seek checks passed.');
