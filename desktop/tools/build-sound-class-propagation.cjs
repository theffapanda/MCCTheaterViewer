'use strict';
// Usage: node desktop/tools/build-sound-class-propagation.cjs [--mix] [--check]
// Exports H3EK sound\sound_classes.sound_classes with tool.exe and prints the
// SOUND_CLASS_PROPAGATION literal embedded in desktop/web/replay-audio.js (the
// fields SOUND_CLASSES from build-F-sound-classes.cjs does not carry); --mix
// prints the NATIVE_SOUND_MIX literal from sound\sound_mix.sound_mix instead.
// --check compares both embedded tables with the tags.
// halo3.dll b209d845 reads these from the class element (cache layout = tag
// field order): +10 air reverb gain, +14 air direct path gain, +18 air base
// obstruction, +1C air base occlusion, +20..+2C the underwater four
// (1800ADEE4/1800AE99C/1800AE9C0 pick +10 when listener byte +B5 is set),
// +7C cortana channel occlusion factor (1800ADDD9), +80 doppler factor
// (1800AD175), +84 stereo playback type (1800AEA5F), +88 transmission
// multiplier (1800ADDB8), +8C obstruction max bend (1800ADEE4), +90 occlusion
// max bend (1800ADF25).
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{execFileSync}=require('node:child_process');
const H3EK='C:/Program Files (x86)/Steam/steamapps/common/H3EK';
function exportTag(tag){
 const out=path.join(fs.mkdtempSync(path.join(os.tmpdir(),'class-propagation-')),'tag.xml');
 execFileSync(path.join(H3EK,'tool.exe'),['export-tag-to-xml',path.join(H3EK,'tags',tag),out],{cwd:H3EK,stdio:'ignore'});
 return fs.readFileSync(out,'latin1');
}
const exportClasses=()=>exportTag('sound/sound_classes.sound_classes');
// sound_mix (snmx) global mix as 1801D4AF8 copies it (tag +0x18.. -> 18214F4F4..):
// +0x18 first person surround mix, +0x20 ambient surround mix, +0x28 mono
// unspatialized, +0x2C stereo to 3d (added to the 3D weight of 2-channel voices,
// 1801D5204), +0x30 rear surround to front stereo, +0x34/+0x3C surround/stereo
// center mix, +0x44 stereo unspatialized, +0x68 left/right bleed (clamped to
// [0,1]; 18214F4E0 = sqrt(1-b), 18214F4E4 = sqrt(b) for 1801D4804).
function parseMix(xml){
 const values=[...xml.matchAll(/<field name="([^"]+)" value="([^"]*)" type="real"\/>/g)].map(m=>[m[1],Number(m[2])]);
 const take=name=>{const i=values.findIndex(v=>v[0]===name);if(i<0)throw Error('sound_mix: missing '+name);return values.splice(i,1)[0][1];};
 const pair=(a,b)=>[take(a),take(b)];
 return {firstPersonLeft:pair('left stereo gain','right stereo gain'),firstPersonMiddle:pair('left stereo gain','right stereo gain'),firstPersonRight:pair('left stereo gain','right stereo gain'),
  firstPersonSurround:pair('front speaker gain','rear speaker gain'),ambientSurround:pair('front speaker gain','rear speaker gain'),
  monoUnspatializedDb:take('mono unspatialized gain'),stereoTo3dDb:take('stereo to 3d gain'),rearSurroundToFrontStereoDb:take('rear surround to front stereo gain'),
  surroundCenter:pair('front speaker gain','center speaker gain'),stereoCenter:pair('front speaker gain','center speaker gain'),stereoUnspatializedDb:take('stereo unspatialized gain'),
  leftRightBleed:take('left/right bleed')};
}
const camel=s=>s.replace(/!$/,'').split('_').map(w=>w[0].toUpperCase()+w.slice(1)).join('');
// Enum index read from the tag's own bytes (+0x84): first person 0, ambient 1.
const STEREO={'first person':0,'ambient':1};
function parse(xml){
 const classes={};
 for(const m of xml.matchAll(/<element index="(\d+)" name="([^"]+)">([\s\S]*?)<\/element>/g)){
  const f=n=>{const r=new RegExp(`name="${n}" value="([^"]*)"`).exec(m[3]);if(!r)throw Error(`${m[2]}: missing ${n}`);return r[1];},n=k=>Number(f(k));
  const stereo=f('stereo playback type');if(!(stereo in STEREO))throw Error(`${m[2]}: unknown stereo playback type ${stereo}`);
  classes[camel(m[2])]={air:{reverbGain:n('air reverb gain'),directPathGain:n('air direct path gain'),baseObstruction:n('air base obstruction'),baseOcclusion:n('air base occlusion')},
   underwater:{reverbGain:n('underwater reverb gain'),directPathGain:n('underwater direct path gain'),baseObstruction:n('underwater base obstruction'),baseOcclusion:n('underwater base occlusion')},
   cortanaOcclusionFactor:n('cortana channel occlusion factor'),doppler:n('doppler factor'),stereoPlayback:STEREO[stereo],transmission:n('transmission multiplier'),obstructionMaxBend:n('obstruction max bend'),occlusionMaxBend:n('occlusion max bend')};
 }
 return classes;
}
const classes=parse(exportClasses()),mix=parseMix(exportTag('sound/sound_mix.sound_mix'));
if(process.argv.includes('--check')){
 const {SOUND_CLASS_PROPAGATION,NATIVE_SOUND_MIX}=require('../web/replay-audio.js'),assert=require('node:assert/strict');
 assert.deepEqual(SOUND_CLASS_PROPAGATION,classes);assert.deepEqual(NATIVE_SOUND_MIX,mix);
 console.log('SOUND_CLASS_PROPAGATION and NATIVE_SOUND_MIX match H3EK ('+Object.keys(classes).length+' classes)');
}else console.log(JSON.stringify(process.argv.includes('--mix')?mix:classes));
