'use strict';
// Exports the tag data that halo3.dll projectile collision (0x180387EA8) reads
// for projectile hits on multiplayer bipeds (D-2b):
//  - collision_model BSPs per node (materials, planes, edge-loop polygons);
//  - model materials (collision material -> global material) and the global
//    shield material used while shield vitality > 0 (0x18038833F..3883E8);
//  - projectile flags and material responses (row lookup 0x18038B6B8).
// Values are copied from H3EK tags; nothing is simplified or re-derived.
// Usage: node desktop/tools/build-biped-collision.cjs [out.json]
// Needs H3EK at the default Steam path (tool.exe export-tag-to-xml).
const fs=require('fs'),path=require('path'),os=require('os'),{execFileSync}=require('child_process');
const root=path.resolve(__dirname,'../..');
const h3ek=process.env.H3EK||'C:\\Program Files (x86)\\Steam\\steamapps\\common\\H3EK';
const out=path.resolve(process.argv[2]||path.join(root,'desktop/web/slice/assets/biped-collision.json'));
const characters=[
 {tag:'objects\\characters\\masterchief\\masterchief',kind:'spartan'},
 {tag:'objects\\characters\\elite\\elite',kind:'elite'},
];
// Tag enum order (H3EK projectile material response block).
const RESPONSES=['impact (detonate)','fizzle','overpenetrate','attach','bounce','bounce (dud)','fizzle (ricochet)'];
const SCALE_BY=['damage','angle'];
// Minimal reader for tool.exe's tag XML: nested <block>/<element> with <field>s.
// Fields keep the first value per name and per name|type.
function parse(xml){
 const rootNode={blocks:{},fields:{}},stack=[rootNode],blocks=[];
 for(const line of xml.split(/\r?\n/)){const t=line.trim();let m;
  if((m=/^<block name="([^"]+)"/.exec(t))){const top=stack[stack.length-1],list=top.blocks[m[1]]??=[];if(!/\/>$/.test(t))blocks.push(list);continue;}
  if(t.startsWith('</block>')){blocks.pop();continue;}
  if((m=/^<element index="(\d+)"/.exec(t))){const e={blocks:{},fields:{}};blocks[blocks.length-1][+m[1]]=e;stack.push(e);continue;}
  if(t.startsWith('</element>')){stack.pop();continue;}
  if((m=/^<field name="([^"]+)" value="([^"]*)" type="([^"]+)"/.exec(t))){const top=stack[stack.length-1];if(!(m[1] in top.fields))top.fields[m[1]]=m[2];if(!(m[1]+'|'+m[3] in top.fields))top.fields[m[1]+'|'+m[3]]=m[2];}
 }
 return rootNode;
}
const nums=s=>s.split(',').map(Number);
function polygon(bsp,s){
 const surface=bsp.surfaces[s],loop=[];let e=surface.firstEdge,guard=0;
 do{const edge=bsp.edges[e];if(!edge||guard++>256)throw Error('Collision surface edge loop is broken');
  if(edge.left===s){loop.push(edge.start);e=edge.forward;}else if(edge.right===s){loop.push(edge.end);e=edge.reverse;}else throw Error('Edge does not border its surface');
 }while(e!==surface.firstEdge);
 return loop;
}
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'biped-coll-'));
function exportTag(file){const xml=path.join(tmp,String(Math.random()).slice(2)+'.xml');
 execFileSync(path.join(h3ek,'tool.exe'),['export-tag-to-xml',path.join(h3ek,'tags',file),xml],{cwd:h3ek,stdio:'ignore'});
 const tag=parse(fs.readFileSync(xml,'latin1'));fs.rmSync(xml);return tag;}
const result={schema:'halo3-biped-collision/v2',source:'H3EK tool.exe export-tag-to-xml',characters:[],projectiles:[]};
for(const c of characters){
 const tag=exportTag(c.tag+'.collision_model'),model=exportTag(c.tag+'.model');
 const nodes=(tag.blocks.nodes||[]).map(n=>n.fields.name);
 const materials=(tag.blocks.materials||[]).map(m=>m.fields.name);
 const modelMaterials=Object.fromEntries((model.blocks.materials||[]).map(m=>[m.fields['material name'],m.fields['global material name']]));
 const damage=(model.blocks['new damage info']||[])[0];
 const regions=(tag.blocks.regions||[]).map(r=>({name:r.fields.name,permutations:(r.blocks.permutations||[]).map(p=>({name:p.fields.name,bsps:(p.blocks.bsps||[]).map(b=>{
  const bsp={planes:(b.blocks.planes||[]).map(x=>nums(x.fields.plane)),vertices:(b.blocks.vertices||[]).map(x=>nums(x.fields.point)),
   edges:(b.blocks.edges||[]).map(x=>({start:+x.fields['start vertex'],end:+x.fields['end vertex'],forward:+x.fields['forward edge'],reverse:+x.fields['reverse edge'],left:+x.fields['left surface'],right:+x.fields['right surface']})),
   surfaces:(b.blocks.surfaces||[]).map(x=>({plane:+x.fields.plane,firstEdge:+x.fields['first edge'],material:+x.fields.material,flags:+x.fields.flags}))};
  return {node:+b.fields['node index'],nodeName:nodes[+b.fields['node index']]??null,planes:bsp.planes,vertices:bsp.vertices,
   surfaces:bsp.surfaces.map((s,i)=>({plane:s.plane,material:s.material,flags:s.flags,polygon:polygon(bsp,i)}))};
 })}))}));
 result.characters.push({tag:c.tag,kind:c.kind,nodes,materials,
  globalMaterials:materials.map(name=>modelMaterials[name]??null),shieldMaterial:damage?.fields['global shield material name']||null,regions});
}
const projectileFiles=[];
(function walk(dir){for(const e of fs.readdirSync(dir,{withFileTypes:true})){const p=path.join(dir,e.name);if(e.isDirectory())walk(p);else if(e.name.endsWith('.projectile'))projectileFiles.push(p);}})(path.join(h3ek,'tags','objects','weapons'));
for(const file of projectileFiles){
 const rel=path.relative(path.join(h3ek,'tags'),file).replace(/\.projectile$/,''),tag=exportTag(rel+'.projectile');
 const flags=tag.fields['flags|long flags'];
 result.projectiles.push({path:rel,flags:flags==null?null:+flags,materialResponses:(tag.blocks['material responses']||[]).map(r=>({
  material:r.fields['material name'],defaultResponse:RESPONSES.indexOf(r.fields['default response']),potentialResponse:RESPONSES.indexOf(r.fields['potential response']),
  flags:+r.fields.flags,responseFlags:+r.fields['response flags'],chance:+r.fields['chance fraction'],between:nums(r.fields.between),and:nums(r.fields.and),
  scaleEffectsBy:SCALE_BY.indexOf(r.fields['scale effects by']),angularNoise:+r.fields['angular noise'],velocityNoise:+r.fields['velocity noise']}))});
}
fs.rmSync(tmp,{recursive:true,force:true});
fs.mkdirSync(path.dirname(out),{recursive:true});fs.writeFileSync(out,JSON.stringify(result));
console.log(out,result.characters.map(c=>c.kind+': '+c.regions.reduce((n,r)=>n+r.permutations.reduce((m,p)=>m+p.bsps.length,0),0)+' bsps').join(', ')+', '+result.projectiles.length+' projectiles');
