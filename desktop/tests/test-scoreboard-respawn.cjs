'use strict';
// Respawn-time scoreboard trigger (native-scoreboard.js respawnState).
const assert=require('node:assert/strict');
const S=require('../web/native-scoreboard.js');
const ev=(clock,eventId,slot=2)=>({name:'game_engine',clock,order:0,payload:{category:0,eventId,field0c:slot,field10:slot}});
const replay={rate:{value:60},players:[{identifier:'v',slot:2}],events:[ev(1240,20),ev(1300,21),ev(1300,21,5)]};
const viewer={playerId:'v',dead:true,deathStart:[1000,0]};
// Seconds 2 at tick 1180 (120 ticks left): closed; 1 at 1181..1240; 0 afterwards.
assert.equal(S.respawnState(replay,viewer,1180,0,60).reason,'respawn-seconds');
let r=S.respawnState(replay,viewer,1181,0,60);
assert.equal(r.open,false);assert.equal(r.reason,'respawn-trigger-unresolved-inputs');assert.equal(r.seconds,1);
r=S.respawnState(replay,{...viewer,allowUnresolvedRespawnConditions:true},1181,0,60);
assert.equal(r.open,true);assert.equal(r.timerZero,1300);assert.deepEqual(r.unresolved,['player-flags-1-and-0x2000','theater-director-object']);
assert.equal(S.respawnState(replay,{...viewer,allowUnresolvedRespawnConditions:true},1350,0,60).seconds,0,'held at 0 until the spawn');
assert.equal(S.respawnState(replay,{...viewer,dead:false},1250,0,60).reason,'viewer-alive');
assert.equal(S.respawnState({...replay,events:[]},viewer,1250,0,60).reason,'no-recorded-respawn-timer');
// Game-start guard: game time must exceed 3 s.
const early={...replay,events:[ev(100,21)]};
assert.equal(S.respawnState(early,{...viewer,deathStart:[0,0],allowUnresolvedRespawnConditions:true},150,0,60).reason,'game-start-guard');
// Row dead value (tag_test 14098A93D): in round and no controlled unit. The viewer died
// at 1000 and respawns at 1300; 'w' is alive; 'x' has not spawned yet.
const stats=[0,0,0,0,0,0,0,0,0,0,0,0,0,0];
const board={...replay,gameVariant:{teamsEnabled:false,roundCount:1},
 players:[{identifier:'v',slot:2,gamertag:'V'},{identifier:'w',slot:3,gamertag:'W'},{identifier:'x',slot:4,gamertag:'X'}],
 tracks:[{playerId:'v',slot:2,start:[10,0],end:[1000,0]},{playerId:'v',slot:2,start:[1300,0]},{playerId:'w',slot:3,start:[10,0]},{playerId:'x',slot:4,start:[1500,0]}],
 combat:{schema:'halo3-combat-scoreboard/v1',roundStates:[[0,0,1,0]],playerStats:{v:[stats],w:[stats],x:[stats]},teamStats:{}}};
const open=S.sample(board,1181,0,{...viewer,allowUnresolvedRespawnConditions:true});
assert.equal(open.visible,true);
for(const cameraMode of ['orbit','follow','third','freecam'])assert.equal(S.sample(board,1181,0,{...viewer,cameraMode,allowUnresolvedRespawnConditions:true}).visible,false,`${cameraMode} must not open the respawn board`);
assert.deepEqual(Object.fromEntries(open.rows.map(r=>[r.id,r.dead])),{v:true,w:false,x:true});
// Out of round (end-of-game board) the gate is closed: no row is dead.
const ended={...board,combat:{...board.combat,roundStates:[[0,0,1,0],[1100,0,2,0]]}};
const end=S.sample(ended,1181,0);
assert.equal(end.visible,true);assert.ok(end.rows.every(r=>r.dead===false));
console.log('test-scoreboard-respawn: ok');
