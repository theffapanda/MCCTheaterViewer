'use strict';
// Builds desktop/web/slice/assets/vehicle-motion.json from vehicle-motion-exporter output
// (one vehicle-motion-<map>.json per installed map). Usage:
//   dotnet build desktop/tools/vehicle-motion-exporter -c Release -p:VendorDir=<TagTool bin> -o <bin>
//   <bin>/vehicle-motion-exporter.exe <source dir> <map>.map ...
//   node desktop/tools/build-vehicle-motion-assets.cjs <source dir>
// Each map must match a packaged interaction asset (same SHA-256). A vehicle definition is kept
// when its graph skeleton equals its render model nodes in order (overlays address nodes by
// skeleton index), its overlays are local Overlay animations decoded with a traced linear rotation
// codec, and each suspension marker has exactly one instance (0x1803DA15C requires one).
// Consumer: desktop/web/vehicle-motion.js (schema halo3-vehicle-motion/v1).
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {openArchive}=require('./asset-archive.cjs');
const input=path.resolve(process.argv[2]||''),repo=path.resolve(__dirname,'../..');
const output=path.join(repo,'desktop/web/slice/assets/vehicle-motion.json');
if(!process.argv[2]||!fs.existsSync(input))throw Error('Usage: build-vehicle-motion-assets.cjs <exporter output dir>');
const manifest=JSON.parse(fs.readFileSync(path.join(repo,'desktop/generated/assets-manifest.json'),'utf8'));
const stored=new Map(manifest.files.map(f=>[f.name,f.archivePath??f.name]));
const archive=openArchive(path.join(repo,'desktop/generated/assets.zip'));
const read=name=>{if(!stored.has(name))throw Error('Packaged asset missing: '+name);return JSON.parse(archive.read(stored.get(name)).toString('utf8'));};
// Codec rotation samplers traced as linear component blends then a divide by length:
// 3 _8byte_quantized_rotation_only (0x1802373C0), 4/6 byte keyframe (0x180239B9C),
// 8 _blend_screen_codec (table 0x18094DFF0 +0x48 -> 0x18023EE3C, blend 0x18023F0C2..0x18023F17F).
const LINEAR_CODECS=new Set([3,4,6,8]);
// Physics-type hooks of 0x18039AF94 that are reconstructed: human jeep 0x1803BC6CC only.
const JEEP_LABELS={groundSpeed:'ground_speed',groundSpeedRear:'ground_speed_rear',steering:'steering'};
const stable=value=>JSON.stringify(value);
const graphs={},maps={},summary=[];
try{
 for(const file of fs.readdirSync(input).filter(n=>/^vehicle-motion-.+\.json$/.test(n)).sort()){
  const source=JSON.parse(fs.readFileSync(path.join(input,file),'utf8'));
  if(source.schema!=='halo3-vehicle-motion-source/v1'||!/^[0-9a-f]{64}$/.test(source.mapSha256))throw Error('Unexpected exporter output: '+file);
  const assetName='animated/interactions/'+source.mapSha256+'.json';
  if(!stored.has(assetName)){summary.push(source.map+': no packaged interaction asset');continue;}
  const assets=read(assetName);
  if(assets.mapSha256!==source.mapSha256)throw Error('Interaction asset hash mismatch: '+source.map);
  const definitions=new Map(assets.vehicles.map(v=>[v.id,v])),models=new Map(assets.models.map(m=>[m.id,m]));
  const vehicles={},unsupported=[];
  for(const [idText,v]of Object.entries(source.vehicles)){
   const id=Number(idText),definition=definitions.get(id);
   if(!definition)continue; // not a playback vehicle of this map
   const skip=reason=>unsupported.push({definitionId:id,tagPath:v.name,reason});
   const model=models.get(definition.model?.id),graph=source.graphs[v.graphTagId];
   if(!model||!graph){skip('no render model or animation graph');continue;}
   if(model.id!==v.modelTagId||model.render?.id!==v.renderModelTagId){skip('model binding differs from the interaction asset');continue;}
   const nodes=model.render.nodes;
   if(nodes.length!==graph.SkeletonNodes.length||graph.SkeletonNodes.some((n,i)=>n.Name!==nodes[i].Name.key||n.ParentNodeIndex!==nodes[i].ParentNode)){skip('animation skeleton does not match render model nodes in order');continue;}
   const reasons=[];
   const overlay=index=>{
    const a=graph.Animations[index],r=graph.resources[index];
    if(!a?.AnimationData)return reasons.push('animation '+index+' missing'),null;
    if(!r)return reasons.push(a.Name+': '+(graph.resourceErrors?.[index]??'resource not decoded')),null;
    if(r.name!==a.Name||r.frames!==a.AnimationData.FrameCount||r.nodes!==nodes.length)return reasons.push(a.Name+': resource does not match its graph entry'),null;
    if(r.animationType!=='Overlay'||a.AnimationData.AnimationType!=='Overlay')return reasons.push(a.Name+': not an overlay'),null;
    const codec=r.animationData?.Codec,rotated=r.animatedFlags.rotation.some(Boolean);
    if(rotated&&!LINEAR_CODECS.has(codec))return reasons.push(a.Name+': untraced rotation codec '+codec),null;
    return index;
   };
   // Suspension entries, in graph block order (the native iteration order).
   const suspension=[];
   for(const [i,s]of graph.suspension.entries()){
    if(s.graphIndex!==-1){reasons.push('suspension '+s.label+' is inherited');continue;}
    const markers=model.render.markers?.find(g=>g.Name.key===s.marker)?.Markers??[];
    if(markers.length!==1){reasons.push('suspension '+s.label+' marker '+s.marker+' has '+markers.length+' instances');continue;}
    if(overlay(s.animation)===null)continue;
    suspension.push({index:i,label:s.label,animation:s.animation,marker:s.marker,region:s.region,massPointOffset:s.massPointOffset,
     fullExtensionGroundDepth:s.fullExtensionGroundDepth,fullCompressionGroundDepth:s.fullCompressionGroundDepth,
     destroyedMassPointOffset:s.destroyedMassPointOffset,destroyedFullExtensionGroundDepth:s.destroyedFullExtensionGroundDepth,
     destroyedFullCompressionGroundDepth:s.destroyedFullCompressionGroundDepth});
   }
   let jeep=null;
   if(v.physicsType===1&&v.humanJeep){
    // Labels resolve in mode/class 'current'; the graphs carry each label once, so a unique entry is that one.
    const hooks={};
    for(const [key,label]of Object.entries(JEEP_LABELS)){
     const found=graph.modes.flatMap(m=>m.classes.flatMap(c=>c.types.flatMap(t=>t.overlays.filter(o=>o.label===label))));
     if(!found.length){hooks[key]=null;continue;}
     if(found.length!==1||found[0].graphIndex!==-1){reasons.push(label+' resolves to '+found.length+' entries');hooks[key]=null;continue;}
     hooks[key]=overlay(found[0].animation);
    }
    const j=v.humanJeep;
    jeep={hooks,overdampenCuspAngle:j.steering.overdampenCuspAngle,overdampenExponent:j.steering.overdampenExponent,
     maximumLeftTurn:j.turning.maximumLeftTurn,maximumRightTurn:j.turning.maximumRightTurn,turnRate:j.turning.turnRate,
     wheelCircumference:j.wheelCircumference,gearRatios:j.gearRatios};
   }
   if(!suspension.length&&!jeep){if(reasons.length)skip(reasons.join('; '));continue;}
   // Graph payload: skeleton, blend screens, animation entries and the decoded overlays in use.
   const used=[...new Set([...suspension.map(s=>s.animation),...Object.values(jeep?.hooks??{}).filter(i=>i!==null)])].sort((a,b)=>a-b);
   const payload={name:graph.name,SkeletonNodes:graph.SkeletonNodes,BlendScreens:graph.BlendScreens,
    Animations:graph.Animations.map(a=>({Name:a.Name,AnimationData:a.AnimationData&&{FrameCount:a.AnimationData.FrameCount,NodeCount:a.AnimationData.NodeCount,BlendScreen:a.AnimationData.BlendScreen,AnimationType:a.AnimationData.AnimationType}})),
    suspensionCount:graph.suspension.length,resources:Object.fromEntries(used.map(i=>{const {movementData,...r}=graph.resources[i];return [i,r];}))};
   const key=crypto.createHash('sha256').update(stable(payload)).digest('hex').slice(0,16);
   if(graphs[key]&&stable(graphs[key])!==stable(payload))throw Error('Graph key collision');
   graphs[key]=payload;
   vehicles[id]={tagPath:v.name,physicsType:v.physicsType,physicsTypeName:v.physicsTypeName,graph:key,
    havokVehiclePhysicsFlags:v.havokVehiclePhysicsFlags?.Halo3??v.havokVehiclePhysicsFlags,suspension,humanJeep:jeep,
    ...(reasons.length?{partial:reasons}:{})};
  }
  maps[source.mapSha256]={map:source.map,vehicles,unsupported};
  summary.push(source.map+' '+source.mapSha256.slice(0,12)+': '+Object.keys(vehicles).length+' vehicles'+(unsupported.length?', '+unsupported.length+' unsupported':''));
 }
}finally{archive.close();}
const result={schema:'halo3-vehicle-motion/v1',source:{exporter:'desktop/tools/vehicle-motion-exporter',dll:'halo3.dll b209d845'},graphs,maps};
fs.writeFileSync(output,JSON.stringify(result));
console.log(summary.join('\n'));
console.log('graphs',Object.keys(graphs).length,'bytes',fs.statSync(output).size,'->',path.relative(repo,output));
