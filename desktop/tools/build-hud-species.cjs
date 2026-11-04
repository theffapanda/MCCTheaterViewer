'use strict';
// Per-species CHUD data (docs/hud-crosshair-autoaim-trace-2026-10-27.md, memory chud-skin-per-species):
// MP players use their biped's unit HUD chdt (mp_masterchief -> ui\chud\spartan, mp_elite ->
// ui\chud\elite) and the chgd skin whose type matches the player (halo3.dll 0x1802D2D2C: Spartan ->
// "default", Elite -> "dervish"). Writes desktop/web/slice/assets/hud-species.json:
//  skins.{spartan,elite}: the skin colours the CHUD colour outputs name (primary/secondary/highlight
//   background, crosshair normal/enemy/friendly), as [r,g,b] linear tag values.
//  widgets["<species>/<collection>/<widget>"].render: shader, external inputs, custom colours/scalars
//   and colour/scalar outputs of the visor, shield meter and grenade widgets of both species.
//  widgets["elite/..."] also carry placement, bitmap, sequence, mirror flags and the resolved anchor
//   point (in_helmet 720p, shield_meter, grenades) in hud-layout.json's widget format.
//  bitmaps: the Elite bitmaps exported with tool.exe export-bitmap-tga (channels intact) as
//   hud-<name>-native.png; the CHUD shaders read their G/B channels and alpha.
// Usage: node desktop/tools/build-hud-species.cjs [--h3ek dir] [--work dir]
const fs=require('fs'),path=require('path'),os=require('os'),zlib=require('zlib'),crypto=require('crypto'),{execFileSync}=require('child_process');
const arg=(n,f)=>{const i=process.argv.indexOf(n);return i>=0?process.argv[i+1]:f;};
const h3ek=arg('--h3ek','C:/Program Files (x86)/Steam/steamapps/common/H3EK'),work=arg('--work',fs.mkdtempSync(path.join(os.tmpdir(),'hud-species-')));
const assets=path.join(__dirname,'..','web','slice','assets');
const tool=args=>execFileSync(path.join(h3ek,'tool.exe'),args,{cwd:h3ek,stdio:'ignore'});
const exportXml=(tag,name)=>{const out=path.join(work,name+'.xml');if(!fs.existsSync(out))tool(['export-tag-to-xml',path.join(h3ek,'tags',tag),out]);return fs.readFileSync(out,'latin1');};
// Element tree (see build-dual-wield-hud.cjs).
function parse(xml){
 const root={name:'root',fields:{},flags:{},blocks:{}},stack=[root],blocks=[];let open=null;
 const re=/<block name="([^"]*)"[^>]*>|<\/block>|<element index="\d+" name="([^"]*)">|<\/element>|<field name="([^"]*)" value="([^"]*)" type="([^"]*)"\s*(\/)?>|<\/field>|([^<]+)/g;let m;
 while((m=re.exec(xml))){
  if(m[1]!==undefined){const b=[];stack.at(-1).blocks[m[1]]=b;blocks.push(b);}
  else if(m[0]==='</block>')blocks.pop();
  else if(m[2]!==undefined){const e={name:m[2],fields:{},flags:{},blocks:{}};blocks.at(-1).push(e);stack.push(e);}
  else if(m[0]==='</element>')stack.pop();
  else if(m[3]!==undefined){if(!(m[3] in stack.at(-1).fields))stack.at(-1).fields[m[3]]=m[4];if(!m[6]){open=m[3];stack.at(-1).flags[m[3]]??=[];}}
  else if(m[0]==='</field>')open=null;
  else if(m[7]!==undefined&&open){const v=m[7].trim();if(v)stack.at(-1).flags[open].push(...v.split(/\r?\n/).map(s=>s.trim()).filter(Boolean));}
 }
 return root;
}
const rgb=v=>{const n=Number(v)>>>0;return [(n>>16)&255,(n>>8)&255,n&255];};
// Skins.
const globals=parse(exportXml('ui\\chud\\globals.chud_globals_definition','chud_globals'));
const skin=type=>{const s=globals.blocks.skins.find(e=>e.fields.type===type);if(!s)throw Error('chgd skin missing '+type);
 const f=k=>rgb(s.fields[k]);return {type,primaryBackground:f('primary background'),secondaryBackground:f('secondary background'),highlight:f('highlight background'),flash:f('flash background'),crosshairNormal:f('crosshair normal'),crosshairEnemy:f('crosshair enemy)'),crosshairFriendly:f('crosshair friendly')};};
const skins={spartan:skin('default'),elite:skin('dervish')};
// Unit HUD widgets: render data for both species (shader inputs/outputs, custom colours and
// scalars), placement for the Elite (the Spartan placements are already in hud-layout.json).
const anchorPoint={'top left':[0,0],'top center':[640,0],'top right':[1280,0],'center':[640,360],'bottom left':[0,720],'bottom center':[640,720],'bottom right':[1280,720]};
const scale=s=>s.split(',').map(v=>Number(v)===0?'1':v).join(',');
const widgets={},bitmapTags=new Set();
const fullscreen=e=>(e.blocks['state data']?.[0]?.flags['window state']||[]).length===0||(e.blocks['state data'][0].flags['window state']).includes('720p fullscreen');
const grenades=['frag_grenade','plasma_grenade','brute_grenade','firebomb_grenade'];
const render=r=>({shader:r['shader type'],externalInputs:[r['external input A'],r['external input B']],
 customColors:['A','B','C','D'].map(k=>rgb(r['custom color '+k])),customScalars:['A','B','C','D'].map(k=>Number(r['custom scalar '+k])),
 colorOutputs:['A','B','C','D','E','F'].map(k=>r['color output '+k]),scalarOutputs:['A','B','C','D','E','F'].map(k=>r['scalar output '+k])});
for(const [species,tag,collections] of [['spartan','ui\\chud\\spartan.chud_definition',['in_helmet_top','in_helmet_bottom','shield_meter',...grenades]],['elite','ui\\chud\\elite.chud_definition',['in_helmet','shield_meter',...grenades]]]){
 const chdt=parse(exportXml(tag,'chud_'+species));
 for(const c of chdt.blocks['widget collections']||[]){
  if(!collections.includes(c.name))continue;
  const cp=c.blocks['placement data']?.[0]?.fields,collection=cp?{anchor:cp['anchor type'],offset:cp['origin offset'].split(',').map(Number)}:null;
  for(const b of c.blocks['bitmap widgets']||[]){
   if(!fullscreen(b))continue;
   const p=b.blocks['placement data']?.[0]?.fields,r=b.blocks['render data']?.[0]?.fields;if(!p||!r||!b.fields.bitmap)continue;
   const key=species+'/'+c.name+'/'+b.name,flags=b.flags.flags||[];
   if(species==='spartan'){widgets[key]={render:render(r)};continue;}
   let point=null;
   if(p['anchor type']==='parent'&&collection&&anchorPoint[collection.anchor])point=[anchorPoint[collection.anchor][0]+collection.offset[0],anchorPoint[collection.anchor][1]+collection.offset[1]];
   else if(anchorPoint[p['anchor type']])point=anchorPoint[p['anchor type']];
   widgets[key]={'sequence index':b.fields['sequence index'],'widget scale':scale(p['widget scale']),'anchor flags':p['anchor flags']??'0','anchor type':p['anchor type'],'widget origin':p['widget origin'],'origin offset':p['origin offset'],bitmap:b.fields.bitmap,
    anchorPoint:point,mirrorHorizontal:flags.includes('mirror horizontal'),mirrorVertical:flags.includes('mirror vertical'),collection:c.name,collectionAnchor:collection,render:render(r)};
   bitmapTags.add(b.fields.bitmap.split(',')[0]);
  }
 }
}
const layout=JSON.parse(fs.readFileSync(path.join(assets,'hud-layout.json'),'utf8'));
// Bitmaps.
const chunk=(type,data)=>{const len=Buffer.alloc(4);len.writeUInt32BE(data.length);const body=Buffer.concat([Buffer.from(type,'ascii'),data]);const crc=Buffer.alloc(4);crc.writeUInt32BE(zlib.crc32(body)>>>0);return Buffer.concat([len,body,crc]);};
const png=(width,height,rgba)=>{const raw=Buffer.alloc((width*4+1)*height);for(let y=0;y<height;y++)rgba.copy(raw,y*(width*4+1)+1,y*width*4,(y+1)*width*4);const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(width,0);ihdr.writeUInt32BE(height,4);ihdr[8]=8;ihdr[9]=6;return Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),chunk('IHDR',ihdr),chunk('IDAT',zlib.deflateSync(raw,{level:9})),chunk('IEND',Buffer.alloc(0))]);};
const bitmaps={};
for(const tag of bitmapTags){
 // Bitmaps shared with the Spartan HUD (grenade_scematics) already load from hud-layout sprites.
 const base=tag.split('\\').at(-1);if(base in layout.sprites)continue;
 const prefix=path.join(work,base+'_');tool(['export-bitmap-tga',tag,prefix]);
 const tgaFile=prefix+base+'_00_00.tga';if(!fs.existsSync(tgaFile))throw Error('bitmap export failed: '+tag);
 const tga=fs.readFileSync(tgaFile);if(tga[2]!==2||tga[16]!==32)throw Error('expected 32-bit uncompressed TGA: '+tag);
 const width=tga.readUInt16LE(12),height=tga.readUInt16LE(14),topDown=(tga[17]&0x20)!==0,start=18+tga[0],native=Buffer.alloc(width*height*4);
 for(let y=0;y<height;y++){const sy=topDown?y:height-1-y;for(let x=0;x<width;x++){const s=start+(sy*width+x)*4,d=(y*width+x)*4;native[d]=tga[s+2];native[d+1]=tga[s+1];native[d+2]=tga[s];native[d+3]=tga[s+3];}}
 const nativeFile='hud-'+base+'-native.png',n=png(width,height,native);
 fs.writeFileSync(path.join(assets,nativeFile),n);
 bitmaps[base]={tag,width,height,native:nativeFile,sha256:crypto.createHash('sha256').update(n).digest('hex')};
}
const out={schema:'halo3-hud-species/v1',source:'H3EK ui\\chud\\globals (skins), ui\\chud\\spartan + elite.chud_definition (720p fullscreen widgets)',
 skins,widgets,bitmaps};
fs.writeFileSync(path.join(assets,'hud-species.json'),JSON.stringify(out,null,1)+'\n');
console.log(JSON.stringify({widgets:Object.keys(widgets).length,bitmaps:Object.keys(bitmaps),work}));
