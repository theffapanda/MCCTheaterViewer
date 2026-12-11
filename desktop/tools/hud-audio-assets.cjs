'use strict';
// Shared by the updater and production build guard. Keep global-script entry
// points explicit; follow their literal module imports and discover map audio
// and HUD assets, so adding a helper cannot silently omit it from packaging.
const fs=require('node:fs'),path=require('node:path');
const roots=[
 'index.html','style.css','ui-look.js','ui-modern.css','toolbar-option-one.js','toolbar-option-one.css',
 'app.js','state.js','roster.js','game-mode-state.js','interactions.js','objectives.js','ground-weapons.js',
 'hud-projection.js','native-hud-data.js','native-kill-feed.js','equipment-pickup-messages.js',
 'medal-data.js','medal-timeline.js','medal-hud.js','notification-data.js','notifications.js','match-ui.js','match-ui-data.js',
 'scoreboard.js','native-scoreboard.js','native-scoreboard-font.js',
 'halo3-player-navpoints.js','halo3-objective-navpoints.js','player-navpoint-data.js','player-navpoint-icon-data.js',
 'player-navpoint-font.js','player-navpoint-projection.js','player-navpoint-renderer.js',
 'weapon-audio.js','vehicle-weapon-audio.js','replay-audio.js','recorded-footstep-audio.mjs',
 'recorded-vehicle-ground-audio.mjs','recorded-zoom-audio.mjs','recorded-weapon-loops.mjs','weapon-actions.js',
 'spartan-laser-state.js','plasma-pistol-state.js','animated/weapons.json','animated/map-weapons.json','animated/action-metadata.json',
 'slice/hud.js','slice/scope-hud.js','slice/equipment-hud.js','slice/interaction-hud.js','slice/native-hud-text.js',
 'slice/native-scoreboard-screen.js','slice/observer-nameplate.js','slice/native-crosshair-state.js','slice/targeting.js',
 'slice/ammo.js','slice/shield-state.js','slice/damage-response.js','slice/directional-damage-arrows.js',
 'slice/directional-damage-blobs.js','slice/motion-sensor.mjs','slice/score-meter.js','slice/assault-arming-meter.js'
];
function hudAudioAssetNames(webRoot=path.resolve(__dirname,'../web')){
 const names=new Set(roots.filter(name=>fs.existsSync(path.join(webRoot,name))));
 for(const name of names){
  if(!/\.m?js$/.test(name))continue;
  const source=fs.readFileSync(path.join(webRoot,name),'utf8');
  for(const match of source.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s*)['"](\.[^'"]+\.m?js)['"]/g)){
   const dependency=path.posix.normalize(path.posix.join(path.posix.dirname(name),match[1]));
   if(dependency.startsWith('../'))throw Error('HUD/audio dependency leaves web root: '+dependency);
   if(!fs.existsSync(path.join(webRoot,dependency)))throw Error('HUD/audio source dependency missing: '+dependency);
   names.add(dependency);
  }
 }
 const audio=path.join(webRoot,'audio');
 if(fs.existsSync(audio))for(const name of fs.readdirSync(audio))if(/\.(json|ogg|wav)$/.test(name))names.add('audio/'+name);
 const assets=path.join(webRoot,'slice/assets');
 for(const name of fs.existsSync(assets)?fs.readdirSync(assets):[]){
  if(/^(hud-|vehicle-hud-|scope-|scoreboard-|native-scoreboard|recorded-scoreboard|directional-damage|multiplayer-intro|assault-arming-meter|equipment-hud|player-effect-tables)/.test(name)&&/\.(json|png|bin)$/.test(name))names.add('slice/assets/'+name);
 }
 return [...names].sort();
}
module.exports={roots,hudAudioAssetNames};
