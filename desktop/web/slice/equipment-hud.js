import {equipmentInventoryAt} from './equipment-state.js';
// Equipment HUD from the loaded map's prepared scene (hud-equipment.json, extractor
// ChudEquipmentAssets.cs): each equipment tag's charges and CHUD interface, that chdt's
// widget placement and bitmap sequence, and the bitmap's sprites. Only the equipment
// anchor offsets come from the packaged profile (assets/equipment-hud.json).
const xy=v=>({X:v[0],Y:v[1]});
export function equipmentProfileFromChud(chud,mapHash){
 if(chud?.schema!=='halo3-chud-equipment/v1'||chud.sourceMapHash!==mapHash)return null;
 const equipment={},widgets={},bitmaps={};
 for(const [tagIndex,e]of Object.entries(chud.equipment||{})){
  const hud=e.hud&&chud.huds?.[e.hud.tagIndex];
  // One widget holding one bitmap widget, each with one placement, is the authored shape.
  const widget=hud?.widgets?.length===1?hud.widgets[0]:null,bitmap=widget?.bitmaps?.length===1?widget.bitmaps[0]:null;
  if(!e.charges||!bitmap?.bitmap||widget.placement?.length!==1||bitmap.placement?.length!==1)continue;
  const sprite=bitmap.bitmap.sequences?.[bitmap.sequence]?.sprites?.[0];
  if(!sprite)continue;
  const key=hud.tag.split('\\').at(-1),p=bitmap.placement[0],a=widget.placement[0];
  bitmaps[bitmap.bitmap.file]=bitmap.bitmap;
  widgets[key]={sequence:bitmap.sequence,file:bitmap.bitmap.file,
   sprite:{Left:sprite.left,Right:sprite.right,Top:sprite.top,Bottom:sprite.bottom},
   placement:{Anchor:p.anchor,Origin:xy(p.origin),Offset:xy(p.offset),Scale:xy(p.scale)},
   anchor:{Anchor:a.anchor,Origin:xy(a.origin),Offset:xy(a.offset),Scale:xy(a.scale)}};
  equipment[tagIndex]={name:e.tag,charges:e.charges,widget:key};
 }
 return {equipment,widgets,bitmaps};
}
export class EquipmentHud{
 async load(){const r=await fetch('assets/equipment-hud.json');if(!r.ok)throw Error('Equipment HUD unavailable');this.anchor=(await r.json()).anchor;this.source=null;this.generation=0;this.profile=null;this.images={};this.status={state:'unavailable',reason:'scene-unavailable'};}
 syncSource(local){
  if(this.source===local)return;
  this.source=local;this.profile=null;this.images={};
  const entry=local?.scene?.hudEquipment,generation=++this.generation;
  this.status=entry?{state:'loading'}:{state:'unavailable',reason:local?'scene-has-no-hud-equipment':'scene-unavailable'};
  if(!entry)return;
  (async()=>{
   if(entry.schema!=='halo3-chud-equipment/v1'||entry.url!=='hud-equipment.json')throw Error('HUD equipment manifest invalid');
   const read=async file=>{const response=await fetch(new URL(file,local.sourceUrl));if(!response.ok)throw Error('HUD equipment source '+file+' unavailable');return response;};
   const profile=equipmentProfileFromChud(await(await read(entry.url)).json(),local.scene.sourceMapHash);
   if(!profile)throw Error('HUD equipment identity mismatch');
   const images={};
   for(const bitmap of Object.values(profile.bitmaps)){
    if(!/^hud-bitmap-\d+\.png$/.test(bitmap.file))throw Error('Invalid HUD equipment bitmap');
    const bytes=await(await read(bitmap.file)).arrayBuffer(),digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
    if(digest!==bitmap.sha256)throw Error('HUD equipment bitmap identity mismatch: '+bitmap.file);
    const source=await createImageBitmap(new Blob([bytes],{type:'image/png'}),{premultiplyAlpha:'none',colorSpaceConversion:'none'});
    const image=document.createElement('canvas');image.width=source.width;image.height=source.height;const x=image.getContext('2d');x.drawImage(source,0,0);x.globalCompositeOperation='source-in';x.fillStyle='#9bdcff';x.fillRect(0,0,image.width,image.height);images[bitmap.file]=image;
   }
   if(generation!==this.generation)return;
   this.images=images;this.profile=profile;this.status={state:'ready',equipment:Object.keys(profile.equipment).length};
  })().catch(error=>{if(generation===this.generation)this.status={state:'error',reason:error.message};});
 }
 draw(x,data,track,clock,layout,inspection){
  const state=inspection?{state:'inspection',count:null,tagIndex:null}:equipmentInventoryAt(data.equipment,track,clock,data.order??Infinity);
  const definition=this.profile?.equipment[state.tagIndex],widget=this.profile?.widgets[definition?.widget],image=this.images[widget?.file],sprite=widget?.sprite;
  if(!image||!widget||!sprite||!this.anchor||!state.count)return {...state,visible:false,nativeArtwork:!!image,source:this.status};
  const p=widget.placement,l=sprite.Left*image.width,t=sprite.Top*image.height,w=(sprite.Right-sprite.Left)*image.width,h=(sprite.Bottom-sprite.Top)*image.height;
  const vertical=data.weaponSupported===false?this.anchor.noWeaponVerticalOffset:this.anchor.singleVerticalOffset;
  const width=w*p.Scale.X,height=h*p.Scale.Y,anchor=widget.anchor;
  // CHUD anchor 15 (Equipment), halo3.dll 0x1802EE452: x = 0 (left edge), y = the per-user vertical
  // offset (+0x1310). CHUD origins are -1=left/top, 0=center, +1=right/bottom.
  const cx=layout.safeX+anchor.Offset.X+p.Offset.X,cy=layout.safeY+vertical+anchor.Offset.Y+p.Offset.Y;
  const left=cx-(p.Origin.X+1)*width/2,top=cy-(p.Origin.Y+1)*height/2;
  x.save();x.globalAlpha=.95;x.drawImage(image,l,t,w,h,left,top,width,height);x.restore();
  return {...state,visible:true,charges:definition.charges,nativeArtwork:true,sequence:widget.sequence,bounds:[left,top,width,height]};
 }
}
