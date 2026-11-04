'use strict';
// CHUD collections hidden while the unit is zoomed (desktop/web/slice/hud.js "zoomed").
// Native frames (Cyberdyne 6eef7f40, scoped battle rifle) show only
// grenades, ammo, the scope and the kill notice: the visor frame, shield meter, motion tracker and
// score display are gone. The CHUD state data says why: ui\chud\spartan.chud_definition in_helmet_top
// and in_helmet_bottom draw "unzoomed AND first person"; shield_meter and motion_tracker carry hidden
// state "zoomed"; ui\chud\scoreboard.chud_definition variant_name, friendly_area, enemy_area,
// time_remaining and posession_markers carry hidden state "zoomed". Grenades have no zoom condition.
//   node desktop/tests/test-chud-zoom-states.cjs [--h3ek dir]   (tag check runs when H3EK is installed)
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),hud=fs.readFileSync(path.join(root,'web/slice/hud.js'),'utf8');

// hud.js gates every collection it draws from these tags on the same zoom predicate.
assert(hud.includes('const zoomed=scopeZoom?.active===true;'),'one zoom predicate');
assert(/const helmetVisor=!zoomed&&/.test(hud),'in_helmet_top/bottom: unzoomed only');
assert(hud.includes('if(!zoomed){if(this.speciesHud){'),'shield_meter: hidden while zoomed');
assert(hud.includes('if(shieldRecentDamage.active&&!zoomed)')&&hud.includes('if(shieldFlash.active&&!zoomed)'),'shield_meter recent damage and flash widgets: hidden while zoomed');
assert(hud.includes('const trackerVisible=!zoomed&&sensorOn;'),'motion_tracker: hidden while zoomed');
assert(hud.includes('const scores=inspection||zoomed?[]:this.drawScores('),'scoreboard areas, timer, variant name and markers: hidden while zoomed');

// The same rule, read from the installed tags.
const arg=(n,f)=>{const i=process.argv.indexOf(n);return i>=0?process.argv[i+1]:f;};
const h3ek=[arg('--h3ek',process.env.H3EK),'G:/SteamLibrary/steamapps/common/H3EK','C:/Program Files (x86)/Steam/steamapps/common/H3EK'].find(d=>d&&fs.existsSync(path.join(d,'tool.exe')));
if(!h3ek){console.log('CHUD zoom states: hud.js gating checked; H3EK not installed, tag check skipped.');return;}
const work=fs.mkdtempSync(path.join(os.tmpdir(),'chud-zoom-'));
function collections(tag){
  const out=path.join(work,path.basename(tag)+'.xml');
  execFileSync(path.join(h3ek,'tool.exe'),['export-tag-to-xml',path.join(h3ek,'tags',tag),out],{cwd:h3ek,stdio:'ignore'});
  const xml=fs.readFileSync(out,'latin1'),result={};
  // Top-level collections are the elements directly inside <block name="widget collections">.
  const body=xml.slice(xml.indexOf('<block name="widget collections"'));
  for(const m of body.matchAll(/\n {8}<element index="\d+" name="([^"]+)">([\s\S]*?)\n {8}<\/element>/g)){
    const state=m[2].match(/<block name="state data"[^>]*>\s*<element index="0" name="([^"]*)">([\s\S]*?)<\/element>/);
    const field=name=>(state?.[2].match(new RegExp('<field name="'+name+'" value="(\\d+)"[^>]*>([^<]*)'))||[])[2]?.trim()||'';
    result[m[1]]={state:state?.[1]??null,zoom:field('unit zoom state'),hidden:field('hidden state')};
  }
  return result;
}
const zoomHidden=c=>c.hidden.split(/\s+/).includes('zoomed')||(c.zoom==='unzoomed');
const spartan=collections('ui\\chud\\spartan.chud_definition'),scoreboard=collections('ui\\chud\\scoreboard.chud_definition');
for(const name of ['in_helmet_top','in_helmet_bottom','shield_meter','motion_tracker'])assert(spartan[name]&&zoomHidden(spartan[name]),'spartan '+name+' is zoom-hidden natively: '+JSON.stringify(spartan[name]));
for(const name of ['variant_name','friendly_area','enemy_area','time_remaining','posession_markers'])assert(scoreboard[name]&&zoomHidden(scoreboard[name]),'scoreboard '+name+' is zoom-hidden natively: '+JSON.stringify(scoreboard[name]));
for(const name of ['frag_grenade','plasma_grenade','brute_grenade','firebomb_grenade'])assert(spartan[name]&&!zoomHidden(spartan[name]),'spartan '+name+' stays visible while zoomed: '+JSON.stringify(spartan[name]));
const hidden=Object.entries({...spartan,...scoreboard}).filter(([,c])=>zoomHidden(c)).map(([n])=>n);
console.log('CHUD zoom states: hud.js gating matches H3EK ('+h3ek+'); zoom-hidden natively: '+hidden.join(', ')+'.');
fs.rmSync(work,{recursive:true,force:true});
