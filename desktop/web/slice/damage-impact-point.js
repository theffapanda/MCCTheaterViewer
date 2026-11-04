// Halo 3 damage_aftermath's optional second vector locates an impact relative
// to the victim object. Native reader 0x84A37-0x84A7C decodes field28 as a
// 12-bit distance in [0, 25]; apply 0x84E17-0x84E55 adds the offset to the
// object/node origin. A film track pose is only an origin proxy, not proof of
// exact contact with the skinned shield surface.
const finiteVec3=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);

export function damageImpactOffset(event){
 const p=event?.payload,dir=p?.field1c?.direction,q=p?.field28;
 if(event?.name!=='damage_aftermath'||!p?.['field18.present']||!finiteVec3(dir)||
    !Number.isInteger(q)||q<0||q>4095||Math.abs(Math.hypot(...dir)-1)>.01)return null;
 const distance=Math.fround(Math.fround(q*25)/4095);
 return {direction:[...dir],distance,offset:dir.map(v=>Math.fround(v*distance)),
  source:'recorded-damage-aftermath/field1c-field28',surfaceContactVerified:false};
}
