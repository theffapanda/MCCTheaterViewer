'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const input=path.resolve(process.argv[2]||'.local-smoke/vehicle-gap-audit'),output=path.resolve(__dirname,'../web/slice/assets');
const maps={};
for(const file of fs.readdirSync(input).filter(n=>/^presentation-.+\.json$/.test(n))){
 const data=JSON.parse(fs.readFileSync(path.join(input,file)));
 if(data.schema!=='halo3-vehicle-presentation-source/v1'||!/^[a-f0-9]{64}$/.test(data.mapSha256))throw Error('Invalid vehicle presentation source');
 const vehicles={};
 for(const [tag,v]of Object.entries(data.vehicles)){
  const widgets=[];
  for(const w of v.widgets){
   const placement=w.placement[0];
   if(w.render[0]?.ShaderType!=='Crosshair'||placement?.anchor!=='Crosshair'||w.sprites?.length!==1)continue;
   const bytes=fs.readFileSync(path.join(input,w.file)),hash=crypto.createHash('sha256').update(bytes).digest('hex');
   const name='vehicle-hud-'+hash+'.png';fs.writeFileSync(path.join(output,name),bytes);
   widgets.push({file:name,sequence:w.sequence,sprite:w.sprites[0],placement,name:w.name});
  }
  if(!widgets.length)continue;
  vehicles[tag]={tag:v.tag,pitch:v.pitch,cameraTrack:v.cameraTrack,hud:{weaponTagId:v.weaponTagId,weapon:v.weapon,hudTagId:v.hudTagId,widgets}};
 }
 maps[data.mapSha256]={vehicles};
}
fs.writeFileSync(path.join(output,'vehicle-presentation.json'),JSON.stringify({schema:'halo3-vehicle-presentation/v1',maps})+'\n');
console.log('Vehicle presentation profiles: '+Object.keys(maps).length+' maps');
