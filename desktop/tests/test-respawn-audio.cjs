'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
require('../web/state.js');
global.HaloRoster=require('../web/roster.js');
const audio=require('../web/replay-audio.js');
const sound=sample=>({gainDb:0,className:'Ui',priority:8,variants:[{sample,gainDb:0}]});
const scene={sounds:{tick:sound('tick'),spawn:sound('spawn')},weapons:{},projectiles:{},grenades:[],damage:{},announcements:{},loops:{},emitters:[],regions:[],
 personalAnnouncements:{'0:20':[{sound:'tick',delay:0}],'0:21':[{sound:'spawn',delay:0}]}};
const index={samples:{tick:{duration:.2},spawn:{duration:.3}}};
const life=(id,playerId,slot,start,end)=>({id,playerId,slot,team:slot,start,end,positions:[[start[0],start[1],0,0,0,0,0,0]],aims:[],vitality:[]});
const replay={rate:{value:60},firstClock:0,lastClock:1000,map:{sha256:'map'},players:[{slot:0,identifier:'local'},{slot:1,identifier:'remote'}],events:[],tracks:[
 life(0,'local',0,[0,0],[100,0]),life(1,'local',0,[400,1],null),
 life(2,'remote',1,[0,1],[120,0]),life(3,'remote',1,[420,1],null)]};
const compile=r=>audio.compile(r,scene,index,null,[]);
let result=compile(replay),remote=result.cues.filter(c=>c.audiencePlayerId==='remote');
assert.deepEqual(remote.map(c=>[c.start,c.sample,c.respawnSeconds]),[[240,'tick',3],[300,'tick',2],[360,'tick',1],[420,'spawn',0]]);
assert.equal(result.stats.reconstructedRespawnCues,8);
assert(remote.every(c=>c.global&&c.exactParity===false&&!c.announcer));
const event=(clock,order,eventId,slot)=>({clock,order,name:'game_engine',sourceBit:order,payload:{category:0,eventId,'field10.none':0,field10:slot,'field0c.none':0,field0c:slot}});
const recorded={...replay,events:[event(222,5,20,0),event(282,6,20,0),event(342,7,20,0),event(400,0,21,0)]};
result=compile(recorded);
assert.equal(result.cues.filter(c=>c.audiencePlayerId==='local').length,4,'recorded countdown must not be doubled');
assert.equal(result.stats.reconstructedRespawnCues,4,'remote countdown is still supplied');
assert(result.cues.filter(c=>c.audiencePlayerId==='local').every(c=>c.evidence==='recorded-personal-respawn-event'));
const short={...replay,tracks:[life(0,'local',0,[0,0],[100,0]),life(1,'local',0,[130,1],null)]};
assert.deepEqual(compile(short).cues.map(c=>c.start),[130],'short respawn cannot beep before death');
assert.equal(compile({...replay,tracks:[life(0,'local',0,[0,0],[100,0])]}).cues.length,0,'no final-death countdown');
assert.equal(compile({...replay,tracks:[life(0,'local',0,[200,0],null)]}).cues.length,0,'no first-join countdown');
const untargeted=event(222,5,20,0);untargeted.payload['field0c.none']=1;delete untargeted.payload.field0c;
assert(compile({...replay,events:[untargeted]}).cues.some(c=>c.evidence==='recorded-personal-respawn-event'),'CausePlayer does not require an explicit target');
const reused={...replay,tracks:[],players:[{slot:0,identifier:'new'}],roster:[{slot:0,identifier:'old',clock:0,order:0},{slot:0,identifier:'new',clock:500,order:0}],events:[event(222,5,20,0)]};
assert.equal(compile(reused).cues[0].audiencePlayerId,'old','resolve identity at the event, not the final roster');

// Exercise real mixer admission during death (no live focusTrack), POV switches,
// pause, seek and speed changes. A prepared buffer must reach source.start().
const param=value=>({value,setTargetAtTime(v){this.value=v;},setValueAtTime(v){this.value=v;},linearRampToValueAtTime(v){this.value=v;},cancelScheduledValues(){}});
const node=extra=>({connect(){},disconnect(){},gain:param(1),...extra});
const context={currentTime:0,state:'running',createGain:()=>node(),createBufferSource:()=>node({playbackRate:param(1),start(...args){this.started=args;},stop(){}})};
const mixer=new audio.Mixer(replay);mixer.context=context;mixer.output=node();mixer.scene=scene;mixer.index=index;mixer.rebuild();mixer.enabled=true;
for(const [id,s]of Object.entries(index.samples))mixer.buffers.set(id,{duration:s.duration,numberOfChannels:1});
const state=(clock,extra={})=>({clock,order:Infinity,playing:true,speed:1,rate:60,personal:true,focusPlayerId:'remote',focusTrack:undefined,listener:null,...extra});
mixer.update(state(238));
assert.equal(mixer.sources.size,1,'dead viewed player hears the next countdown beep');
assert([...mixer.sources.values()][0].source.started,'a WebAudio voice is scheduled');
mixer.update(state(239,{focusPlayerId:'local'}));assert.equal(mixer.sources.size,0,'POV switch silences another player countdown');
mixer.update(state(239,{personal:false}));assert.equal(mixer.sources.size,0,'free camera does not hear personal beeps');
mixer.update(state(299,{playing:false}));assert.equal(mixer.sources.size,0,'pause does not play beeps');
mixer.update(state(299,{speed:2}));assert.equal(mixer.sources.size,1);assert.equal([...mixer.sources.values()][0].source.playbackRate.value,2);
mixer.update(state(150));assert.equal(mixer.sources.size,0,'seeking before countdown clears active audio');
mixer.update(state(419));assert.equal([...mixer.sources.values()][0].cue.sample,'spawn','the spawn chime survives the missing unit interval');
mixer.update(state(900));assert.equal(mixer.sources.size,0,'seek does not burst expired beeps');
mixer.disable();

const fixture=process.argv[2];
if(fixture){
 const r=JSON.parse(fs.readFileSync(fixture)),web=path.join(__dirname,'../web'),idx=JSON.parse(fs.readFileSync(path.join(web,'audio/index.json'))),s=JSON.parse(fs.readFileSync(path.join(web,idx.maps[r.map.sha256].url)));
 const out=audio.compile(r,s,idx,null,[]),deaths=global.HaloPlayback.deaths(r).filter(d=>d.respawn),beeps=out.cues.filter(c=>c.respawn);
 for(const d of deaths)assert(beeps.some(c=>c.audiencePlayerId===d.playerId&&c.start>=d.start[0]&&c.start<=d.respawn[0]+r.rate.value),'every recorded respawn has countdown audio');
 const recorded=beeps.filter(c=>c.evidence==='recorded-personal-respawn-event'),derived=beeps.filter(c=>c.exactParity===false);
 assert(recorded.length>0&&derived.length>0);
 console.log(`Real film: ${deaths.length} respawns, ${recorded.length} recorded and ${derived.length} reconstructed cues.`);
}
console.log('Respawn cue compilation and mixer playback checks passed.');
