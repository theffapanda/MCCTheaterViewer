'use strict';
// Extract the assault arming meter CHUD widgets from H3EK
// ui\chud\scoreboard.chud_definition (widget group "arming_meter") and its
// bitmap. Output: web/slice/assets/assault-arming-meter.json and
// hud-arming_meter-native.png. Read-only on H3EK.
// usage: node build-assault-arming-meter.cjs [H3EK root] [output dir]
// Native inputs (halo3.dll): group state "arming meter available" = HUD state
// +0xD6 and external input "arming meter frac" (enum 20, 0x2cefe7) = +0xD8,
// both written by the assault HUD vfunc 0x1aaab0; color output "arming meter"
// = +0xDC (0x0cfc8 team color * 255, 0x1aad20..0x1aad78).
const fs=require('node:fs'),path=require('node:path'),zlib=require('node:zlib'),{execFileSync}=require('node:child_process');
const ek=path.resolve(process.argv[2]||'C:/Program Files (x86)/Steam/steamapps/common/H3EK'),tags=path.join(ek,'tags');
const outDir=path.resolve(process.argv[3]||path.join(__dirname,'../web/slice/assets'));
const work=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'arming-meter-'));
function exportXml(tag){const out=path.join(work,tag.replace(/[\\/.]/g,'_')+'.xml');execFileSync(path.join(ek,'tool.exe'),['export-tag-to-xml',path.join(tags,tag),out],{cwd:ek,stdio:'ignore'});return parseTag(fs.readFileSync(out,'latin1'));}
// Same XML walker as build-multiplayer-intro.cjs.
function parseTag(xml){
 const root={fields:{},order:[],blocks:{}},stack=[root],re=/<(\/?)(tag|block|element|field)\b([^>]*?)(\/?)>/g,attr=(s,n)=>(new RegExp('\\b'+n+'="([^"]*)"').exec(s)||[])[1];let m;
 while((m=re.exec(xml))){const [,close,kind,attrs,self]=m,top=stack.at(-1);
  if(kind==='field'){if(!close){const name=attr(attrs,'name'),value=attr(attrs,'value');top.fields[name]??=value;top.order.push([name,value]);}continue;}
  if(kind==='tag')continue;if(close){stack.pop();continue;}
  if(kind==='block'){const list=[];top.blocks[attr(attrs,'name')]=list;stack.push({list});}
  else{const element={name:attr(attrs,'name'),fields:{},order:[],blocks:{}};top.list.push(element);stack.push(element);}
  if(self)stack.pop();}
 return root;
}
function crc32(bytes){let crc=-1;for(const byte of bytes){crc^=byte;for(let bit=0;bit<8;bit++)crc=(crc>>>1)^(crc&1?0xedb88320:0);}return (crc^-1)>>>0;}
function tgaToPng(file,crop){
 const b=fs.readFileSync(file),id=b[0],stored=b.readUInt16LE(12),storedHeight=b.readUInt16LE(14);
 if(b[2]!==2||b[16]!==32)throw Error('Unsupported TGA: '+file);
 const width=crop.width,height=crop.height,block=n=>Math.ceil(n/4)*4;
 if(!(stored===width&&storedHeight===height)&&!(/^dxt/.test(crop.format)&&stored===block(width)&&storedHeight===block(height)))throw Error('Bitmap size mismatch: '+file);
 const rowOf=y=>(b[17]&0x20)?y:storedHeight-1-y,raw=Buffer.alloc((width*4+1)*height);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){const s=18+id+(rowOf(y)*stored+x)*4,d=y*(width*4+1)+1+x*4;raw[d]=b[s+2];raw[d+1]=b[s+1];raw[d+2]=b[s];raw[d+3]=b[s+3];}
 const chunk=(type,data)=>{const t=Buffer.from(type,'ascii'),len=Buffer.alloc(4),crc=Buffer.alloc(4);len.writeUInt32BE(data.length);crc.writeUInt32BE(crc32(Buffer.concat([t,data])));return Buffer.concat([len,t,data,crc]);};
 const header=Buffer.alloc(13);header.writeUInt32BE(width,0);header.writeUInt32BE(height,4);header[8]=8;header[9]=6;
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',zlib.deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
}
const definitionTag='ui\\chud\\scoreboard.chud_definition',chud=exportXml(definitionTag);
const group=chud.blocks['widget collections']?.find(w=>w.fields['artist name']==='arming_meter');
if(!group)throw Error('arming_meter widget collection not found');
const flagsOf=element=>Object.fromEntries(element.order.filter(([n])=>/state$|game team/.test(n)).map(([n,v])=>[n,Number(v)]));
const groupState=(group.blocks['state data']||[]).map(flagsOf);
if(groupState.length!==1||groupState[0]['game engine state']!==16)throw Error('Unexpected arming_meter group state');
const widgets=[],otherWidgets=[];let bitmapTag=null;
for(const w of group.blocks['bitmap widgets']||[]){
 const placement=w.blocks['placement data']||[],render=w.blocks['render data']||[];
 // The collection also holds possession icons; only the meters read input 20.
 if(render[0]?.fields['external input A']!=='arming meter frac'){otherWidgets.push(w.fields['artist name']);continue;}
 if(placement.length!==1||render.length!==1||(w.blocks['animation data']||[]).length)throw Error('Unsupported widget layout: '+w.name);
 const p=placement[0].fields,r=render[0].fields;
 const ref=w.fields.bitmap.split(',')[0];if(bitmapTag&&bitmapTag!==ref)throw Error('Mixed arming meter bitmaps');bitmapTag=ref;
 widgets.push({artistName:w.fields['artist name'],state:(w.blocks['state data']||[]).map(flagsOf),
  placement:{anchor:p['anchor type'],anchorFlags:Number(p['anchor flags']),origin:p['widget origin'].split(',').map(Number),offset:p['origin offset'].split(',').map(Number),scale:p['widget scale'].split(',').map(Number)},
  render:{shader:r['shader type'],inputA:r['external input A'],inputB:r['external input B'],colorOutputA:r['color output A'],
   'custom scalar A':Number(r['custom scalar A']),'custom scalar B':Number(r['custom scalar B']),'custom scalar C':Number(r['custom scalar C']),'custom scalar D':Number(r['custom scalar D']),
   scalarOutputs:['A','B','C','D','E','F'].map(k=>r['scalar output '+k])},
  flags:Number(w.fields.flags),sequence:Number(w.fields['sequence index'])});
}
const bitmapDefinition=exportXml(bitmapTag+'.bitmap'),name=bitmapTag.split('\\').at(-1),prefix=path.join(work,name);
execFileSync(path.join(ek,'tool.exe'),['export-bitmap-tga',bitmapTag,prefix],{cwd:ek,stdio:'ignore'});
const tga=fs.readdirSync(work).filter(f=>f.startsWith(name+name+'_')&&f.endsWith('.tga'));
const data=bitmapDefinition.blocks.bitmaps?.[0]?.fields;
if(tga.length!==1||!data||bitmapDefinition.blocks.bitmaps.length!==1)throw Error('Expected one bitmap image: '+bitmapTag);
const file='hud-'+name+'-native.png';
fs.writeFileSync(path.join(outDir,file),tgaToPng(path.join(work,tga[0]),{width:Number(data.width),height:Number(data.height),format:data.format}));
const sequences=(bitmapDefinition.blocks.sequences||[]).map(s=>{const sp=s.blocks.sprites||[];if(sp.length!==1)return null;const f=sp[0].fields;return {left:+f.left,right:+f.right,top:+f.top,bottom:+f.bottom};});
const out={schema:'halo3-assault-arming-meter/v1',source:{definition:definitionTag,group:'arming_meter',bitmap:bitmapTag},
 groupState:groupState[0],otherWidgetsInCollection:otherWidgets,bitmap:{file,width:Number(data.width),height:Number(data.height),format:data.format,spriteSpacing:Number(bitmapDefinition.fields['sprite spacing']),sequences},widgets,
 nativeInputs:{available:'HUD state +0xD6 (0x1aace1)',frac:'HUD state +0xD8 (0x1aad18; CHUD input 20 at 0x2cefe7)',color:'HUD state +0xDC (0x1aad78)'}};
fs.writeFileSync(path.join(outDir,'assault-arming-meter.json'),JSON.stringify(out,null,1)+'\n');
console.log(JSON.stringify({widgets:widgets.map(w=>w.artistName),bitmap:out.bitmap}));
