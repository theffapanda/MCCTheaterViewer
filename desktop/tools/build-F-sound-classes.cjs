'use strict';
// Usage: node desktop/tools/build-F-sound-classes.cjs [--check]
// Exports H3EK sound\sound_classes.sound_classes with tool.exe and prints the
// SOUND_CLASSES literal embedded in desktop/web/replay-audio.js. --check
// compares the embedded table with the tag instead. The cache class data
// matches this tag: per-tag voice limits and priorities of every packaged
// scene sound agree with it (test-F-sound-mix.cjs).
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{execFileSync}=require('node:child_process');
const H3EK='C:/Program Files (x86)/Steam/steamapps/common/H3EK';
function exportClasses(){
 const out=path.join(fs.mkdtempSync(path.join(os.tmpdir(),'f-classes-')),'sound_classes.xml');
 execFileSync(path.join(H3EK,'tool.exe'),['export-tag-to-xml',path.join(H3EK,'tags/sound/sound_classes.sound_classes'),out],{cwd:H3EK,stdio:'ignore'});
 return fs.readFileSync(out,'latin1');
}
const camel=s=>s.replace(/!$/,'').split('_').map(w=>w[0].toUpperCase()+w.slice(1)).join('');
function parse(xml){
 const classes={};let index=0;
 for(const m of xml.matchAll(/<element index="(\d+)" name="([^"]+)">([\s\S]*?)<\/element>/g)){
  const f=n=>{const r=new RegExp(`name="${n.replace(/[[\]]/g,'\\$&')}" value="([^"]*)"`).exec(m[3]);return r?r[1]:null;},nums=n=>f(n).split(',').map(Number);
  classes[camel(m[2])]={index:Number(m[1]),perTag:Number(f('max sounds per tag [1,16]')),perObject:Number(f('max sounds per object [1,16]')),preemptionMs:Number(f('preemption time')),flags:Number(f('flags')),priority:Number(f('priority')),attack:nums('attack bounds'),distance:nums('distance bounds'),gainDb:nums('gain bounds'),doppler:Number(f('doppler factor')),airReverbGain:Number(f('air reverb gain'))};
  index++;
 }
 return classes;
}
const classes=parse(exportClasses());
if(process.argv.includes('--check')){
 const {SOUND_CLASSES}=require('../web/replay-audio.js');
 require('node:assert/strict').deepEqual(SOUND_CLASSES,classes);
 console.log('SOUND_CLASSES matches H3EK sound_classes ('+Object.keys(classes).length+' classes)');
}else console.log(JSON.stringify(classes));
