// Adds the Spartan `relaxation_poses` resource to the packaged death bundle.
//   NativeWorldExporter --animation-resources <cyberdyne.map> objects\characters\masterchief\masterchief relaxation_poses <out.json>
//   node desktop/tools/add-relaxation-pose.cjs <out.json> [desktop/web/slice/assets/native-death-animations.json]
// After ragdoll creation B259C0 freezes this clip (string id 0x228) at the frame
// B25580 picks from the render model's `body` marker; B251C0 drives the joint
// motors toward it. The marker is mp_masterchief.render_model marker group
// "body" (H3EK tag): node 6 spine1, rotation (-0.500199,-0.499801,-0.499801,-0.500199).
// See docs/death-native-delta-2026-10-27.md.
const fs=require('fs'),path=require('path');
const [source,target=path.resolve(__dirname,'../web/slice/assets/native-death-animations.json')]=process.argv.slice(2);
if(!source)throw Error('Usage: add-relaxation-pose.cjs <exporter output> [bundle]');
const exported=JSON.parse(fs.readFileSync(source,'utf8')),text=fs.readFileSync(target,'utf8'),bundle=JSON.parse(text);
if(exported.mapSha256!==bundle.mapSha256||exported.graphTagIndex!==bundle.graphTagIndex)throw Error('Relaxation pose comes from a different map or graph than the death bundle');
const clip=exported.clips.find(c=>c.name==='relaxation_poses'),resource=clip&&exported.resources[clip.index];
if(!resource||resource.animationType!=='Base'||resource.name!=='relaxation_poses')throw Error('Exporter output lacks the Base relaxation_poses resource');
if(bundle.relaxationPose||bundle.resources[clip.index])throw Error('Bundle already has relaxation_poses');
if(!text.endsWith('}}'))throw Error('Unexpected bundle layout');
const meta={index:clip.index,name:clip.name,frames:clip.frames,rawSha256:clip.rawSha256,stringId:0x228,
 bodyMarker:{node:'spine1',nodeIndex:6,translation:[0.0178069,0.00979098,-2.295e-08],rotation:[-0.500199,-0.499801,-0.499801,-0.500199],
  source:'H3EK objects\\characters\\masterchief\\mp_masterchief\\mp_masterchief.render_model marker group body (string id 0xB4)'}};
// Appended textually so the existing clips keep their exact serialization (-0 included).
fs.writeFileSync(target,text.slice(0,-2)+',"'+clip.index+'":'+JSON.stringify(resource)+'},"relaxationPose":'+JSON.stringify(meta)+'}');
console.log(`${path.basename(target)}: relaxation_poses index ${clip.index}, ${clip.frames} frames`);
