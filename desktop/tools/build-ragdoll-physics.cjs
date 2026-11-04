'use strict';
// Ragdoll physics profile (the spartan-physics.json form) from an H3EK physics_model tag.
// The tag is exported with tool.exe export-tag-to-xml; sha256 is the SHA-256 of that XML
// export (as in the packaged spartan-physics.json). Validation: masterchief.physics_model must
// reproduce the packaged spartan-physics.json field for field before any other model is written.
// Usage: node desktop/tools/build-ragdoll-physics.cjs [H3EK_ROOT]
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto'),{spawnSync}=require('node:child_process');
const {openArchive}=require('./asset-archive.cjs');
const root=path.resolve(__dirname,'../..'),h3ek=path.resolve(process.argv[2]||'C:/Program Files (x86)/Steam/steamapps/common/H3EK');
const work=path.join(root,'.local-smoke/ragdoll-physics');fs.mkdirSync(work,{recursive:true});

function exportXml(tag){
 const out=path.join(work,tag.replace(/[\\/]/g,'_')+'.xml');
 const r=spawnSync(path.join(h3ek,'tool.exe'),['export-tag-to-xml',path.join(h3ek,'tags',tag+'.physics_model'),out],{cwd:h3ek,encoding:'utf8'});
 if(r.error)throw r.error;if(!fs.existsSync(out))throw Error('tool.exe export failed '+tag+'\n'+r.stdout+r.stderr);
 return fs.readFileSync(out);
}
// Minimal reader for tool.exe tag XML: blocks of elements of fields (struct fields are flattened).
function parse(xml){
 const rootNode={fields:[],blocks:{}},stack=[rootNode];let block=null;const blocks=[];
 for(const line of xml.split(/\r?\n/)){
  let m;
  if((m=/^\s*<block name="([^"]+)"/.exec(line))){const b=[];(stack.at(-1).blocks[m[1]]??=[]).push(b);blocks.push(b);continue;}
  if(/^\s*<\/block>/.test(line)){blocks.pop();continue;}
  if((m=/^\s*<element index="(\d+)" name="([^"]*)"/.exec(line))){const e={name:m[2],fields:[],blocks:{}};blocks.at(-1).push(e);stack.push(e);continue;}
  if(/^\s*<\/element>/.test(line)){stack.pop();continue;}
  if((m=/^\s*<field name="([^"]+)" value="([^"]*)"/.exec(line)))stack.at(-1).fields.push([m[1].trim(),m[2]]);
 }
 return rootNode;
}
const field=(e,name,n=0)=>{const all=e.fields.filter(f=>f[0]===name);if(all.length<=n)throw Error('Missing field '+name+' in '+e.name);return all[n][1];};
const num=s=>{const v=Number(s);if(!Number.isFinite(v))throw Error('Not a number: '+s);return v;};
const vec=s=>s.split(',').map(num);
const idx=s=>num(s.slice(s.lastIndexOf(',')+1));
const block=(e,name,n=0)=>{const b=e.blocks[name];if(!b||b.length<=n)throw Error('Missing block '+name);return b[n];};

function profile(tag,xmlBytes,descriptive){
 const t=parse(xmlBytes.toString('utf8'));
 const nodes=block(t,'nodes').map(n=>field(n,'name'));
 const masses=block(t,'mass distributions');
 const pills=t.blocks.pills?.[0]??[],polys=t.blocks.polyhedra?.[0]??[],four=t.blocks['polyhedron four vectors']?.[0]??[];
 const fourStart=[];let acc=0;for(const p of polys){fourStart.push(acc);acc+=num(field(p,'four vectors size'));}
 const massOf=i=>{const d=masses[i];return {centerOfMass:vec(field(d,'center of mass')),inertia:[...vec(field(d,'inertia tensor i')),...vec(field(d,'inertia tensor j')),...vec(field(d,'inertia tensor k'))]};};
 const bodies=block(t,'rigid bodies').map(b=>{
  const type=field(b,'shape type'),shapeIndex=idx(field(b,'shape'));
  const common={name:b.name.replace(/ \((body base|body wildcard)\)$/,''),node:idx(field(b,'node')),linearDamping:num(field(b,'linear damping')),angularDamping:num(field(b,'angular damping'))};
  if(type==='pill'){const s=pills[shapeIndex];
   return {...common,shape:'pill',radius:num(field(s,'radius')),volume:num(field(s,'volume')),points:[vec(field(s,'bottom')),vec(field(s,'top'))],...massOf(num(field(s,'mass distribution index')))};}
  if(type==='polyhedron'){const s=polys[shapeIndex],count=num(field(s,'num vertices')),points=[];
   for(let k=fourStart[shapeIndex];points.length<count;k++){const f=four[k],xs=[...vec(field(f,'four vectors x')),num(field(f,'havok w four vectors x'))],ys=[...vec(field(f,'four vectors y')),num(field(f,'havok w four vectors y'))],zs=[...vec(field(f,'four vectors z')),num(field(f,'havok w four vectors z'))];
    for(let i=0;i<4&&points.length<count;i++)points.push([xs[i],ys[i],zs[i]]);}
   return {...common,shape:'polyhedron',radius:num(field(s,'radius')),volume:num(field(s,'volume')),points,...massOf(num(field(s,'mass distribution index')))};}
  throw Error('Unsupported ragdoll shape '+type+' on '+common.name);
 });
 const frame=c=>({name:field(c,'name'),a:nodes[idx(field(c,'node a'))],b:nodes[idx(field(c,'node b'))],
  aforward:vec(field(c,'a forward')),aleft:vec(field(c,'a left')),aup:vec(field(c,'a up')),aposition:vec(field(c,'a position')),
  bforward:vec(field(c,'b forward')),bleft:vec(field(c,'b left')),bup:vec(field(c,'b up')),bposition:vec(field(c,'b position'))});
 for(const c of [...(t.blocks['ragdoll constraints']?.[0]??[]),...(t.blocks['limited hinge constraints']?.[0]??[])])
  for(const s of ['a scale','b scale'])assert.equal(num(field(c,s)),1,'scaled constraint frames are unsupported');
 if((t.blocks['hinge constraints']?.[0]??[]).length||(t.blocks['ball and socket constraints']?.[0]??[]).length)throw Error('Unsupported constraint types in '+tag);
 const constraints=[
  ...(t.blocks['ragdoll constraints']?.[0]??[]).map(c=>({...frame(c),hinge:false,limits:[[num(field(c,'min twist')),num(field(c,'max twist'))],[num(field(c,'min cone')),num(field(c,'max cone'))],[num(field(c,'min plane')),num(field(c,'max plane'))]]})),
  ...(t.blocks['limited hinge constraints']?.[0]??[]).map(c=>({...frame(c),hinge:true,limits:[[0,0],[0,0],[num(field(c,'limit min angle')),num(field(c,'limit max angle'))]]}))];
 return {source:'H3EK '+tag.replace(/\\/g,'/')+'.physics_model',mass:num(field(t,'mass')),...descriptive,bodies,constraints,
  sha256:crypto.createHash('sha256').update(xmlBytes).digest('hex')};
}
// Field-for-field comparison (object key order is not part of the format).
function same(a,b,where){
 if(Array.isArray(a)){assert.ok(Array.isArray(b)&&a.length===b.length,where+' length');a.forEach((v,i)=>same(v,b[i],where+'['+i+']'));return;}
 if(a&&typeof a==='object'){assert.deepEqual(Object.keys(a).sort(),Object.keys(b).sort(),where+' keys');for(const k of Object.keys(a))same(a[k],b[k],where+'.'+k);return;}
 assert.equal(a,b,where);
}
const archive=openArchive(path.join(root,'desktop/generated/assets.zip'));
let packaged;try{packaged=JSON.parse((archive.read('slice/assets/spartan-physics.json')+'').replace(/^\uFEFF/,''));}finally{archive.close();}
// Descriptive viewer-solver strings and the reconstruction gravity are not tag data; they are
// carried over verbatim from the packaged profile so both profiles describe the same solver.
const descriptive={solver:packaged.solver,gravitySource:packaged.gravitySource,gravity:packaged.gravity,massSource:packaged.massSource};
const spartan=profile('objects\\characters\\masterchief\\masterchief',exportXml('objects\\characters\\masterchief\\masterchief'),descriptive);
same(packaged,spartan,'spartan-physics');
console.log('Regenerated spartan-physics.json field for field ('+spartan.bodies.length+' bodies, '+spartan.constraints.length+' constraints, sha '+spartan.sha256.slice(0,12)+').');
const elite=profile('objects\\characters\\elite\\elite',exportXml('objects\\characters\\elite\\elite'),descriptive);
fs.writeFileSync(path.join(root,'desktop/web/slice/assets/elite-physics.json'),JSON.stringify(elite,null,1)+'\n');
console.log('Elite physics: '+elite.bodies.map(b=>b.name+'@'+b.node+':'+b.shape).join(' ')+' | '+elite.constraints.map(c=>c.name+'('+c.a+'>'+c.b+(c.hinge?' hinge':'')+')').join(' '));
