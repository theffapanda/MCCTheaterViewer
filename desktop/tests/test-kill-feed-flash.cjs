'use strict';
// Kill-feed message flash (desktop/web/native-kill-feed.js flashColor/slots, notifications.js notice).
// Native frames of Cyberdyne 6eef7f40 show a new message start in its
// skin's "msg flash" colour and blend to the message colour within 0.5 s: green for "You killed" and
// "killed you", red for "Red Team took the lead!" and for an enemy killing a teammate.
//   node desktop/tests/test-kill-feed-flash.cjs [--h3ek dir]   (tag check runs when H3EK is installed)
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm'),{execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const context={window:{HaloPlayback:{beforeOrAt:(key,clock,order)=>key[0]<clock||key[0]===clock&&key[1]<=order}},console};
context.globalThis=context.window;vm.createContext(context);
for(const file of ['native-kill-feed.js','notifications.js'])vm.runInContext(fs.readFileSync(path.join(root,'web',file),'utf8'),context,{filename:file});
const {flashColor,slots}=context.window.HaloNativeKillFeed,{notice}=context.window.HaloNotifications;
const display=c=>Math.round(255*((c/=255)<=.0031308?12.92*c:1.055*c**(1/2.4)-.055)),linear=v=>(v/=255)<=.04045?v/12.92:((v+.055)/1.055)**2.4;

// Flash colours shown through the display encode, blended in linear light to #9bdcff.
assert.deepEqual([...flashColor('self',0)],[0,255,102],'default msg flash self 0x00FF22');
assert.deepEqual([...flashColor('enemy',0)],[255,0,0]);
assert.deepEqual([...flashColor('neutral',0)],[255,255,255]);
assert.deepEqual([...flashColor('self',0,'dervish')],[13,191,0].map(display),'dervish msg flash self 0x0DBF00');
assert.equal(flashColor('self',1),null,'no flash once blended');
assert.equal(flashColor(null,0),null);
const half=[0,255,34].map((c,i)=>display(255*(c/255*.5+linear([155,220,255][i])*.5)));
assert.deepEqual([...flashColor('self',.5)],half,'linear-light blend');

// Blend progress runs from slot activation over 0.5 s (30 ticks at 60).
const message={key:[100,0],text:'You killed X',flash:'self'};
const at=clock=>slots([message],clock,Infinity,60,0)[0];
assert.equal(at(100).flashProgress,0);
assert.equal(at(115).flashProgress,.5);
assert.equal(at(130).flashProgress,1);
assert.equal(at(130).flash,'self','the relation travels with the message');

// Relation: self for the viewer's own cause or effect, else by the cause team.
const event=(over={})=>({key:[1,0],recordedKey:[1,0],sourceBit:0,category:2,eventId:0,binding:{teams:['Red Team','Blue Team'],provenance:'test'},
 players:[{identifier:'me',slot:0,team:1},{identifier:'mate',slot:1,team:1},{identifier:'foe',slot:2,team:0}],slots:{target:null,cause:2,effect:1},teams:{cause:null,effect:null},
 cause:{name:'foe',team:0},effect:{name:'mate',team:1},rows:[{audience:4,required:0,excluded:0,text:'#cause_player killed #effect_player',stringId:'test'}],...over});
assert.equal(notice(event({slots:{target:null,cause:0,effect:2}}),'me').flash,'self','viewer is the cause player');
assert.equal(notice(event({slots:{target:null,cause:2,effect:0}}),'me').flash,'self','viewer is the effect player');
assert.equal(notice(event(),'me').flash,'enemy','enemy cause team (team from the cause player)');
assert.equal(notice(event({cause:{name:'mate',team:1},slots:{target:null,cause:1,effect:2}}),'me').flash,'friend','own cause team');
assert.equal(notice(event({cause:null,slots:{target:null,cause:null,effect:null},rows:[{audience:4,required:0,excluded:0,text:'Game over',stringId:'test'}]}),'me').flash,'neutral','no cause team');
assert.equal(notice(event({teams:{cause:0,effect:null},cause:null,slots:{target:null,cause:null,effect:null},rows:[{audience:4,required:0,excluded:0,text:'#cause_team took the lead!',stringId:'test'}]}),'me').flash,'enemy','enemy team took the lead');
assert.equal(notice(event(),null).flash,null,'no flash without a watched player');

// The colours come from the installed tag.
const arg=(n,f)=>{const i=process.argv.indexOf(n);return i>=0?process.argv[i+1]:f;};
const h3ek=[arg('--h3ek',process.env.H3EK),'G:/SteamLibrary/steamapps/common/H3EK','C:/Program Files (x86)/Steam/steamapps/common/H3EK'].find(d=>d&&fs.existsSync(path.join(d,'tool.exe')));
if(!h3ek){console.log('kill-feed flash: colours, blend and relation checked; H3EK not installed, tag check skipped.');return;}
const work=fs.mkdtempSync(path.join(os.tmpdir(),'kill-feed-flash-')),out=path.join(work,'globals.xml');
execFileSync(path.join(h3ek,'tool.exe'),['export-tag-to-xml',path.join(h3ek,'tags','ui\\chud\\globals.chud_globals_definition'),out],{cwd:h3ek,stdio:'ignore'});
const xml=fs.readFileSync(out,'latin1'),skins={};let skin=null;
for(const line of xml.split('\n')){const s=line.match(/^\s{8}<element index="\d+" name="([^"]+)">/);if(s)skin=s[1];const f=line.match(/name="msg flash ([a-z]+)" value="(\d+)"/);if(f&&skin)(skins[skin]??={})[f[1]]=[16,8,0].map(shift=>(Number(f[2])>>shift)&255);}
for(const name of ['default','dervish'])for(const relation of ['self','friend','enemy','neutral'])
 assert.deepEqual([...flashColor(relation,0,name)],skins[name][relation].map(display),name+' msg flash '+relation+' matches the tag');
console.log('kill-feed flash: colours match H3EK ('+h3ek+') for default and dervish; linear-light blend over 0.5 s from activation; relation self/friend/enemy/neutral.');
fs.rmSync(work,{recursive:true,force:true});
