// MCC host emblems (docs/mcc-player-emblem-trace-2026-10-27.md).
// halo3.dll 180288B68 asks the MCC host (slots 73/74) for the player's emblem by
// XUID. MCC builds it from data\ui\playercustomization.xml and its UI texture
// packs; the per-XUID record is MCC online data whose only local copy is the
// carnage report. Players without a record keep halo3's own bitmap with zero
// colours, exactly as the host leaves them.

const f32=Math.fround;
const clamp01=v=>v<0?0:v>1?1:v;
const MCC_FOREGROUND_DEFAULT=0x31,MCC_BACKGROUND_DEFAULT=0x1f9,MCC_COLOR_DEFAULT=2;
export const MCC_HOST_TARGET_SIZE=128;

const entity=s=>s.replace(/&(lt|gt|quot|apos|amp);/g,(_,e)=>({lt:'<',gt:'>',quot:'"',apos:"'",amp:'&'})[e]);
function attributes(source){const out={};for(const m of source.matchAll(/([A-Za-z_][\w.-]*)\s*=\s*"([^"]*)"/g))out[m[1]]=entity(m[2]);return out;}
const section=(text,tag)=>text.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`))?.[1]??'';
const elements=(text,tag)=>[...text.matchAll(new RegExp(`<${tag}\\b([^>]*?)/?>`,'g'))].map(m=>attributes(m[1]));
// 1405A1A34 / 1408E8BF0: absent or unparsable numbers become 0 (alpha: 1).
const integer=v=>{const n=Number.parseInt(v??'',10);return Number.isFinite(n)?n:0;};
const real=(v,fallback)=>{if(v===undefined)return fallback;const n=Number.parseFloat(v);return Number.isFinite(n)?f32(n):0;};
// 140370AF4: cvttss2si(channel * 255.0f), packed A,R,G,B.
const byte=v=>Math.trunc(f32(f32(v)*f32(255)))&255;

// 14037080C / 140370AF4: HaloPlayerCustomization/Emblems/Emblem and
// Colors/Color. An Emblem with a background attribute is a background.
function parseCatalog(xml){
 const text=String(xml).replace(/<!--[\s\S]*?-->/g,''),root=section(text,'HaloPlayerCustomization');
 if(!root)throw Error('MCC player customization catalog has no HaloPlayerCustomization root');
 const foregrounds=[],backgrounds=[],colors=[];
 for(const a of elements(section(root,'Emblems'),'Emblem')){
  const id=integer(a.id);
  if(a.background!==undefined)backgrounds.push({id,background:a.background,backgroundSmall:a.background_small??a.background});
  else foregrounds.push({id,image1:a.image1??'',image2:a.image2??'',image1Small:a.image1_small??a.image1??'',image2Small:a.image2_small??a.image2??''});
 }
 for(const a of elements(section(root,'Colors'),'Color')){
  const r=real(a.r,0),g=real(a.g,0),b=real(a.b,0),alpha=real(a.a,1);
  colors.push({id:integer(a.id),argb:((byte(alpha)<<24)|(byte(r)<<16)|(byte(g)<<8)|byte(b))>>>0});
 }
 return {foregrounds,backgrounds,colors};
}
// 140371E04/E30/E64: first exact id in file order, else the last default-id entry.
function catalogLookup(list,id,fallbackId){
 let fallback=null;
 for(const entry of list){if(entry.id===id)return entry;if(entry.id===fallbackId)fallback=entry;}
 return fallback;
}

// Film player identifiers are the XUID's little-endian bytes; carnage reports
// write 0x-prefixed big-endian hex.
function filmIdentifierXuid(identifier){
 return /^[0-9a-f]{16}$/i.test(identifier??'')?identifier.match(/../g).reverse().join('').toUpperCase():null;
}
const reportXuid=value=>/^0x[0-9a-f]{16}$/i.test(value??'')?value.slice(2).toUpperCase():null;
// MCC uses the record current when the film is watched; the newest report
// holding the XUID is the closest local copy.
function selectRecord(reports,xuid){
 let best=null;
 for(const report of reports??[])for(const row of report.players??[])
  if(reportXuid(row.xuid)===xuid&&(!best||report.modifiedUtc>best.report.modifiedUtc))best={row,report};
 return best;
}

// 140331CD8: every lookup and all six textures must resolve or no record is
// registered (host colours stay 0, no host texture).
function buildHostRecord(row,catalog,available){
 const fg=catalogLookup(catalog.foregrounds,row.foreground,MCC_FOREGROUND_DEFAULT);
 const bg=catalogLookup(catalog.backgrounds,row.background,MCC_BACKGROUND_DEFAULT);
 const colors=(row.colors??[]).slice(0,3).map(id=>catalogLookup(catalog.colors,id,MCC_COLOR_DEFAULT));
 if(!fg||!bg||colors.length!==3||colors.some(c=>!c))return {status:'mcc-record-unresolved'};
 const textures={primary:fg.image1,secondary:fg.image2,background:bg.background,primarySmall:fg.image1Small,secondarySmall:fg.image2Small,backgroundSmall:bg.backgroundSmall};
 const missing=Object.values(textures).filter(name=>!available.has(String(name).toUpperCase()));
 if(missing.length)return {status:'mcc-record-texture-missing',missing};
 return {status:'mcc-record',foreground:fg.id,background:bg.id,colors:colors.map(c=>c.argb),textures};
}

// BC3 alpha block, interpolated without 8-bit requantization.
function decodeBc3Alpha(bytes,width,height){
 const out=new Float32Array(width*height),bw=Math.ceil(width/4),bh=Math.ceil(height/4);
 if(bytes.length!==bw*bh*16)throw Error('BC3 data size does not match its dimensions');
 const palette=new Float32Array(8);
 for(let by=0;by<bh;by++)for(let bx=0;bx<bw;bx++){
  const p=(by*bw+bx)*16,a0=bytes[p],a1=bytes[p+1];palette[0]=a0;palette[1]=a1;
  if(a0>a1)for(let i=1;i<7;i++)palette[i+1]=((7-i)*a0+i*a1)/7;
  else{for(let i=1;i<5;i++)palette[i+1]=((5-i)*a0+i*a1)/5;palette[6]=0;palette[7]=255;}
  let lo=bytes[p+2]|bytes[p+3]<<8|bytes[p+4]<<16,hi=bytes[p+5]|bytes[p+6]<<8|bytes[p+7]<<16;
  for(let i=0;i<16;i++){
   const index=i<8?(lo>>(3*i))&7:(hi>>(3*(i-8)))&7,x=bx*4+(i&3),y=by*4+(i>>2);
   if(x<width&&y<height)out[y*width+x]=palette[index]/255;
  }
 }
 return out;
}
// BC2: explicit 4-bit alpha per pixel in the block's first 8 bytes.
function decodeBc2Alpha(bytes,width,height){
 const out=new Float32Array(width*height),bw=Math.ceil(width/4),bh=Math.ceil(height/4);
 if(bytes.length!==bw*bh*16)throw Error('BC2 data size does not match its dimensions');
 for(let by=0;by<bh;by++)for(let bx=0;bx<bw;bx++){
  const p=(by*bw+bx)*16;
  for(let i=0;i<16;i++){
   const x=bx*4+(i&3),y=by*4+(i>>2);
   if(x<width&&y<height)out[y*width+x]=((bytes[p+(i>>1)]>>((i&1)*4))&15)/15;
  }
 }
 return out;
}
// BC1: alpha is 1 except the punch-through texel (colour0 <= colour1, index 3), which samples as 0.
function decodeBc1Alpha(bytes,width,height){
 const out=new Float32Array(width*height),bw=Math.ceil(width/4),bh=Math.ceil(height/4);
 if(bytes.length!==bw*bh*8)throw Error('BC1 data size does not match its dimensions');
 for(let by=0;by<bh;by++)for(let bx=0;bx<bw;bx++){
  const p=(by*bw+bx)*8,c0=bytes[p]|bytes[p+1]<<8,c1=bytes[p+2]|bytes[p+3]<<8,punch=c0<=c1;
  for(let i=0;i<16;i++){
   const index=(bytes[p+4+(i>>2)]>>((i&3)*2))&3,x=bx*4+(i&3),y=by*4+(i>>2);
   if(x<width&&y<height)out[y*width+x]=punch&&index===3?0:1;
  }
 }
 return out;
}
// The host serves the pack's own block format (MccEmblems.cs: bc1, bc2 or bc3); the EMBLEM shader reads alpha only.
const ALPHA_DECODERS={bc1:decodeBc1Alpha,bc2:decodeBc2Alpha,bc3:decodeBc3Alpha};
function bilinear(mask,u,v){
 const {alpha,width:w,height:h}=mask,x=u*w-.5,y=v*h-.5,x0=Math.floor(x),y0=Math.floor(y),fx=x-x0,fy=y-y0;
 const at=(i,j)=>alpha[Math.min(h-1,Math.max(0,j))*w+Math.min(w-1,Math.max(0,i))];
 const top=at(x0,y0)+(at(x0+1,y0)-at(x0,y0))*fx,bottom=at(x0,y0+1)+(at(x0+1,y0+1)-at(x0,y0+1))*fx;
 return top+(bottom-top)*fy;
}
// data\shaders\shaders.temp.bin "EMBLEM" pixel shader (cbEmblem): background,
// then secondary, then primary, each weighted by texture alpha x colour alpha.
function emblemShader(p,s,b,primary,secondary,background,global){
 const back=b*background[3],sw=s*secondary[3],keep=1-sw,pw=p*primary[3],over=1-pw;
 const out=[0,1,2].map(i=>(keep*background[i]+sw*secondary[i])*over+pw*primary[i]);
 out.push((keep*back+sw*sw)*over+pw*pw);
 return out.map((v,i)=>v*global[i]);
}
const unpack=argb=>[(argb>>>16)&255,(argb>>>8)&255,argb&255,(argb>>>24)&255].map(v=>f32(v/255));

// 140331568: PlayerEmblemTarget is 128x128, cleared to 0, drawn once with the
// large textures and Illusion.AlphaState.Modulated (SrcAlpha/InvSrcAlpha on
// colour and alpha). For Halo 3 the colours keep their alpha with pure green
// (primary), red (secondary) and blue (background): halo3's emblem channels.
function composeHostTarget(masks,colors){
 const size=MCC_HOST_TARGET_SIZE,out=new Uint8Array(size*size*4);
 const channel=(argb,rgb)=>[...rgb,f32(((argb>>>24)&255)/255)];
 const primary=channel(colors[0],[0,1,0]),secondary=channel(colors[1],[1,0,0]),background=channel(colors[2],[0,0,1]);
 for(let y=0;y<size;y++)for(let x=0;x<size;x++){
  const u=(x+.5)/size,v=(y+.5)/size;
  const [r,g,b,a]=emblemShader(bilinear(masks.primary,u,v),bilinear(masks.secondary,u,v),bilinear(masks.background,u,v),primary,secondary,background,[1,1,1,1]);
  const o=(y*size+x)*4;
  out[o]=Math.round(clamp01(r*a)*255);out[o+1]=Math.round(clamp01(g*a)*255);out[o+2]=Math.round(clamp01(b*a)*255);out[o+3]=Math.round(clamp01(a*a)*255);
 }
 return out;
}
// 1801DC0D0: extern colours are exact sRGB->linear of the host's bytes.
const srgbToLinear=c=>{c=clamp01(c);return c<.04045?c/12.92:((c+.055)/1.055)**2.4;};
const hostExternColor=argb=>[16,8,0].map(shift=>srgbToLinear(((argb>>>shift)&255)/255));

// Slot 72 (1401E6A70 -> 140330C10): GUI emblems draw straight into halo3's UI
// with the small textures, record colours raised to 2.2 (Halo 3), widget alpha
// as the global alpha, Modulated blending. Evaluated at the covered pixel
// centres of the destination rect; returns linear RGB and coverage alpha.
export function composeUiEmblem(masks,colors,rect,alpha=1){
 const left=Math.ceil(rect.x0-.5),top=Math.ceil(rect.y0-.5),right=Math.ceil(rect.x1-.5),bottom=Math.ceil(rect.y1-.5);
 const width=Math.max(0,right-left),height=Math.max(0,bottom-top),pixels=new Float32Array(width*height*4);
 const [primary,secondary,background]=colors.map(argb=>unpack(argb).map(c=>c**2.2)),global=[1,1,1,alpha];
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const u=(left+x+.5-rect.x0)/(rect.x1-rect.x0),v=(top+y+.5-rect.y0)/(rect.y1-rect.y0);
  const out=emblemShader(bilinear(masks.primarySmall,u,v),bilinear(masks.secondarySmall,u,v),bilinear(masks.backgroundSmall,u,v),primary,secondary,background,global);
  pixels.set(out.map(clamp01),(y*width+x)*4);
 }
 return {left,top,width,height,pixels};
}

// Host endpoints (App.cs): carnage-report rows, the installed catalog, and
// texture-pack BC3 blocks by name.
export async function loadMccEmblems(identifiers,{fetch:get=globalThis.fetch,base='/mcc-emblems/'}={}){
 const entries=new Map(),wanted=[...new Set(identifiers)].filter(Boolean);
 const fail=reason=>{for(const id of wanted)entries.set(id,{status:'mcc-no-record',reason});return {status:reason,entries};};
 const json=async name=>{const r=await get(base+name);if(!r.ok)throw Error(name+' '+r.status);return r.json();};
 let records,catalog,textures;
 try{
  [records,textures]=await Promise.all([json('records.json'),json('textures.json')]);
  const r=await get(base+'catalog.xml');if(!r.ok)throw Error('catalog '+r.status);catalog=parseCatalog(await r.text());
 }catch{return fail('mcc-host-data-unavailable');}
 if(records?.schema!=='mcc-carnage-emblem-records/v1'||textures?.schema!=='mcc-emblem-textures/v1')return fail('mcc-host-data-schema');
 const available=new Set(textures.textures.map(t=>t.name.toUpperCase())),masks=new Map();
 const mask=name=>{
  const key=name.toUpperCase();
  if(!masks.has(key))masks.set(key,json('texture/'+encodeURIComponent(key)).then(t=>{
   const decode=ALPHA_DECODERS[t.format];
   if(!decode)throw Error('MCC emblem texture '+key+' has unsupported format '+t.format);
   const bytes=(r=>{const b=new Uint8Array(r.length);for(let i=0;i<r.length;i++)b[i]=r.charCodeAt(i);return b;})(atob(t.data));
   return {name:key,width:t.width,height:t.height,format:t.format,alpha:decode(bytes,t.width,t.height)};
  }));
  return masks.get(key);
 };
 await Promise.all(wanted.map(async id=>{
  const xuid=filmIdentifierXuid(id),found=xuid&&selectRecord(records.reports,xuid);
  if(!found)return entries.set(id,{status:'mcc-no-record',reason:xuid?'no-carnage-report-record':'identifier-not-xuid'});
  const record=buildHostRecord(found.row,catalog,available);
  if(record.status!=='mcc-record')return entries.set(id,{status:'mcc-no-record',reason:record.status,report:found.report.file});
  // 140331CD8: a texture that does not resolve leaves the player without a host record; it must not stop the film.
  let loaded;
  try{loaded=Object.fromEntries(await Promise.all(Object.entries(record.textures).map(async([role,name])=>[role,await mask(name)])));}
  catch(error){return entries.set(id,{status:'mcc-no-record',reason:'mcc-record-texture-unreadable',detail:String(error?.message??error),report:found.report.file});}
  entries.set(id,{status:'mcc-record',xuid,record,report:found.report.file,reportModifiedUtc:found.report.modifiedUtc,
   hostTarget:composeHostTarget(loaded,record.colors),externColors:record.colors.map(hostExternColor),uiMasks:loaded});
 }));
 return {status:'ready',entries};
}
