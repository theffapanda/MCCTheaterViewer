'use strict';
// Adds the Slayer/Gun Game game-start announcer to the packaged audio scenes.
// Native: halo3_tag_test hs game_engine_event_test_slayer (1407C5AC0) and
// _gun_game (1407C5F90) reach builder 1404274D0 through 140427670 (ecx=2) and
// 140427620 (ecx=13); event 0 of both enum definitions is "game start".
// Films record these as game_engine {category:2|13,eventId:0} at round start.
// Usage: node desktop/tools/build-game-start-announcer.cjs [MCC_ROOT] [H3EK_ROOT]
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const {openArchive}=require('./asset-archive.cjs');

const root=path.resolve(__dirname,'../..'),web=path.join(root,'desktop/web');
const mcc=path.resolve(process.argv[2]||'C:/Program Files (x86)/Steam/steamapps/common/Halo The Master Chief Collection');
const h3ek=path.resolve(process.argv[3]||'C:/Program Files (x86)/Steam/steamapps/common/H3EK');
const work=path.join(root,'.local-smoke/announcer-audio'),vendor=path.join(root,'.local-smoke/announcer-audio-vendor');
fs.mkdirSync(work,{recursive:true});fs.mkdirSync(vendor,{recursive:true});
const SLAYER='sound\\dialog\\multiplayer_en\\slayer\\slayer',KING='sound\\dialog\\multiplayer_en\\king_of_the_hill\\king_of_the_hill';
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const run=(command,args,options={})=>{const r=spawnSync(command,args,{encoding:'utf8',maxBuffer:1<<26,...options});if(r.error)throw r.error;if(r.status!==0)throw Error(`${path.basename(command)} failed\n${r.stdout}\n${r.stderr}`);return r.stdout;};

const archive=openArchive(path.join(root,'desktop/generated/assets.zip'));
let index,scenes;
try{
 for(const name of ['TagTool.dll','Newtonsoft.Json.dll','fmod.dll'])fs.writeFileSync(path.join(vendor,name),archive.read('extractor/'+name));
 index=JSON.parse(archive.read('audio/index.json'));
 scenes=Object.fromEntries(Object.entries(index.maps).map(([hash,entry])=>[hash,JSON.parse(archive.read(entry.url))]));
}finally{archive.close();}
assert.equal(index.schema,'halo3-replay-audio/v2');

// Authored tag data. Both events bind the same announcer sound; the sound tag is
// field-for-field the KOTH announcer apart from its name and sample payload.
const exportTag=(tag,name)=>{const out=path.join(work,name);run(path.join(h3ek,'tool.exe'),['export-tag-to-xml',path.join(h3ek,'tags',tag),out],{cwd:h3ek});return fs.readFileSync(out,'latin1');};
const globals=exportTag('multiplayer\\multiplayer_globals.multiplayer_globals','multiplayer_globals.xml');
const field=(xml,name)=>{const m=xml.match(new RegExp(`<field name="${name.replace(/[()]/g,'\\$&')}" value="([^"]*)"`));assert(m,'Missing tag field '+name);return m[1];};
function gameStart(block,eventIndex){
 const start=globals.indexOf(`<block name="${block}"`);assert(start>=0,'Missing '+block);
 const element=globals.slice(globals.indexOf('<element index="0"',start),globals.indexOf('</element>',start));
 assert.equal(field(element,'event'),'game start');
 assert.equal(field(element,'sound'),SLAYER+',snd!');
 assert.equal(field(element,'sound flags'),'1','announcer sound flag');
 assert.match(element,/<block name="sound permutations" value="sound_response_definition_block,0">/);
 const audience=field(element,'audience').replace(/(^| )(\w)/g,(_,s,c)=>c.toUpperCase());
 return {key:`${eventIndex}:0`,binding:{delay:Number(field(element,'sound delay (announcer only)')),priority:Number(field(element,'display priority')),name:field(element,'display string'),audience}};
}
const events=[gameStart('slayer events',2),gameStart('gun game events',13)];
const sampleFields=new Set(['name','samples','block relative sample end','starting sample index','ending sample index','ending xma2 offset','sample count']);
const soundLines=(tag,name)=>exportTag(tag+'.sound',name).split(/\r?\n/).filter(line=>!/^<tag |^\s*<element index="0" name=/.test(line));
const slayerXml=soundLines(SLAYER,'slayer.xml'),kingXml=soundLines(KING,'king_of_the_hill.xml');
assert.equal(slayerXml.length,kingXml.length);
for(let i=0;i<slayerXml.length;i++)if(slayerXml[i]!==kingXml[i])
 assert(sampleFields.has(slayerXml[i].match(/<field name="([^"]+)"/)?.[1]),'Slayer and KOTH sound tags differ beyond sample data: '+slayerXml[i].trim());

// Installed bank: .info records are 280 bytes, in subsound order, and carry the
// sound hash and 16-bit PCM byte count used by the existing sample identities.
const bank=path.join(mcc,'halo3/fmod/pc/sfx.fsb');
assert.equal(sha(fs.readFileSync(bank)),index.bankHashes.sfx,'Installed sfx.fsb differs from the audio library bank');
const info=fs.readFileSync(bank+'.info'),source='data\\sound\\dialog\\multiplayer_en\\slayer\\slayer.aif';
const records=[];for(let o=0;o+280<=info.length;o+=280)records.push({hash:info.readUInt32LE(o),pcm16Bytes:info.readUInt32LE(o+4),path:info.toString('latin1',o+24,o+280).split('\0')[0]});
const subsound=records.findIndex(r=>r.path===source);assert(subsound>=0&&records.filter(r=>r.path===source).length===1);
const record=records[subsound],kingRecord=records.findIndex(r=>r.path==='data\\sound\\dialog\\multiplayer_en\\king_of_the_hill\\king_of_the_hill.aif');
const kingSample=index.samples[`${index.bankHashes.sfx.slice(0,12)}-${records[kingRecord].hash.toString(16).padStart(8,'0')}`];
assert.equal(kingSample?.subsong,kingRecord+1,'Existing samples use one-based subsong numbers');
const sampleId=`${index.bankHashes.sfx.slice(0,12)}-${record.hash.toString(16).padStart(8,'0')}`;

const project=path.join(__dirname,'announcer-audio-exporter/announcer-audio-exporter.csproj');
run('dotnet',['build',project,'-c','Release','-p:VendorDir='+vendor,'-v','q']);
const exe=path.join(__dirname,'announcer-audio-exporter/bin/Release/net9.0-windows/announcer-audio-exporter.exe');
const wav=path.join(work,'slayer.wav'),ogg=path.join(work,`sample-${sampleId}.ogg`);
const decoded=JSON.parse(run(exe,['--decode',bank,String(subsound),wav]).trim().split(/\r?\n/).at(-1));
assert.equal(decoded.name,'slayer');assert.equal(decoded.frames*decoded.channels*2,record.pcm16Bytes);
// Same encoder settings as the library: libvorbis, 160 kbps nominal at 48 kHz stereo.
run('ffmpeg',['-v','error','-y','-i',wav,'-c:a','libvorbis','-q:a','5',ogg]);
const oggBytes=fs.readFileSync(ogg);

const maps=fs.readdirSync(path.join(mcc,'halo3/maps')).filter(name=>name.endsWith('.map')).map(name=>path.join(mcc,'halo3/maps',name));
const tagsPath=path.join(work,'tag-indices.json');
run(exe,['--tags',tagsPath,SLAYER,KING,'--',...maps]);
const tagIndices=new Map(JSON.parse(fs.readFileSync(tagsPath,'utf8')).maps.map(m=>[m.sha256,m.tags]));

fs.mkdirSync(path.join(web,'audio'),{recursive:true});
index.samples[sampleId]={url:`audio/sample-${sampleId}.ogg`,duration:decoded.frames/decoded.sampleRate,channels:decoded.channels,sampleRate:decoded.sampleRate,loopStart:0,loopEnd:0,sha256:sha(oggBytes),source,subsong:subsound+1,bank:'sfx.fsb',fsbSoundHash:record.hash};
fs.writeFileSync(path.join(web,index.samples[sampleId].url),oggBytes);
let patched=0;
for(const [hash,scene] of Object.entries(scenes)){
 const king=scene.announcements?.['6:0']?.[0];
 if(!king)continue;
 const tags=tagIndices.get(hash);assert(tags,'Installed map missing for '+index.maps[hash].name);
 assert.equal(String(tags[KING]),king.sound,'KOTH tag index differs from the packaged scene on '+index.maps[hash].name);
 const definition=scene.sounds[king.sound],slayer=String(tags[SLAYER]);
 assert.equal(definition.name,KING);assert.equal(definition.variants.length,1);
 assert(!scene.sounds[slayer]||scene.sounds[slayer].name===SLAYER);
 scene.sounds[slayer]={...definition,name:SLAYER,variants:[{...definition.variants[0],sample:sampleId}]};
 for(const e of events)scene.announcements[e.key]=[{sound:slayer,...e.binding}];
 fs.writeFileSync(path.join(web,index.maps[hash].url),JSON.stringify(scene));patched++;
}
fs.writeFileSync(path.join(web,'audio/index.json'),JSON.stringify(index));
console.log(`Game-start announcer: sample ${sampleId} (${decoded.frames} frames), ${patched} map scenes, events ${events.map(e=>e.key).join(' ')}.`);
