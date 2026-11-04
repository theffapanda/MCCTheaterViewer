// Adds native first-person weapon-motion data to desktop/web/animated/weapons.json profiles.
// Source: H3EK tags via `tool.exe export-tag-to-xml` (weapon tag + its masterchief FP jmad).
//  firstPersonMotion.{movement,turning}{Acceleration,Velocity}: weapon "max movement/turning
//   acceleration/velocity" (0 = engine default 72/15/27/6; halo3.dll 0x1802C2E36..2E7D reads
//   weapon +0x450..+0x45C).
//  firstPersonMotion.pitchAndTurnScreen: jmad blend screen of first_person:pitch_and_turn, in the
//   field names native-directional-grid.js reads.
// Usage: node desktop/tools/build-first-person-motion.cjs [--h3ek <dir>] [--work <dir>]
const fs=require('fs'),path=require('path'),os=require('os'),{execFileSync}=require('child_process');
const arg=(name,fallback)=>{const i=process.argv.indexOf(name);return i>=0?process.argv[i+1]:fallback;};
const h3ek=arg('--h3ek','C:/Program Files (x86)/Steam/steamapps/common/H3EK');
const work=arg('--work',fs.mkdtempSync(path.join(os.tmpdir(),'fp-motion-')));
const weaponsPath=path.join(__dirname,'..','web','animated','weapons.json');
const weapons=JSON.parse(fs.readFileSync(weaponsPath,'utf8'));
const exportTag=(tag,out)=>{if(!fs.existsSync(out))execFileSync(path.join(h3ek,'tool.exe'),['export-tag-to-xml',path.join(h3ek,'tags',tag),out],{cwd:h3ek,stdio:'ignore'});return fs.readFileSync(out,'utf8');};
const field=(xml,name)=>{const m=new RegExp(`name="${name}" value="([^"]*)"`).exec(xml);return m?m[1]:null;};
const radians=deg=>Math.fround(Number(deg)*Math.PI/180);
let updated=0;
for(const profile of weapons.profiles){
 if(!profile.tagPath)continue;
 const weaponXml=exportTag(profile.tagPath+'.weapon',path.join(work,profile.id+'.weapon.xml'));
 const motion={source:'H3EK tags '+profile.tagPath+'.weapon'};
 for(const [key,name] of [['movementAcceleration','max movement acceleration'],['movementVelocity','max movement velocity'],['turningAcceleration','max turning acceleration'],['turningVelocity','max turning velocity']]){
  const v=Number(field(weaponXml,name));if(!Number.isFinite(v))throw Error(profile.id+': missing '+name);motion[key]=Math.fround(v);
 }
 const jmad=/name="first person animations" value="([^,"]+),jmad"/.exec(weaponXml)?.[1];
 if(jmad){
  const xml=exportTag(jmad+'.model_animation_graph',path.join(work,profile.id+'.jmad.xml'));
  const screens=[];const block=/<block name="blend screens"[\s\S]*?<\/block>/.exec(xml)?.[0]||'';
  for(const m of block.matchAll(/<element index="(\d+)"[^>]*>([\s\S]*?)<\/element>/g)){
   const e=m[2],n=k=>field(e,k);
   screens[Number(m[1])]={label:n('label'),RightYawPerFrame:{radians:radians(n('right yaw per frame'))},LeftYawPerFrame:{radians:radians(n('left yaw per frame'))},
    RightFrameCount:Number(n('right frame count')),LeftFrameCount:Number(n('left frame count')),
    DownPitchPerFrame:{radians:radians(n('down pitch per frame'))},UpPitchPerFrame:{radians:radians(n('up pitch per frame'))},
    DownPitchFrameCount:Number(n('down pitch frame count')),UpPitchFrameCount:Number(n('up pitch frame count'))};
  }
  const animations=/<block name="animations"[\s\S]*$/.exec(xml)?.[0]||'';
  const entry=/<element[^>]*>\s*<field name="name" value="first_person:pitch_and_turn"[\s\S]*?<field name="blend screen" value=",?(-?\d+)"/.exec(animations);
  const index=entry?Number(entry[1]):-1;
  motion.pitchAndTurnScreen=index>=0?screens[index]:null;
  motion.source+=' + '+jmad+'.model_animation_graph';
 }else motion.pitchAndTurnScreen=null;
 profile.firstPersonMotion=motion;updated++;
}
fs.writeFileSync(weaponsPath,JSON.stringify(weapons,null,2)+'\n');
console.log(JSON.stringify({updated,work}));
