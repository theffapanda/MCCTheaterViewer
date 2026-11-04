// Snapshot the authored pose fields by value: replay packets may mutate their
// arrays in place or be freshly allocated on every redraw. No clock assumptions.
const equal3=(a,b)=>Object.is(a?.[0],b?.[0])&&Object.is(a?.[1],b?.[1])&&Object.is(a?.[2],b?.[2]);
const copy3=(out,a)=>{out[0]=a[0];out[1]=a[1];out[2]=a[2];};
export class ObjectInputCache {
 constructor(){this.position=[];this.rotation=[];this.forward=[];this.left=[];this.up=[];this.valid=false;}
 update(s){
  const mode=s.orientation?2:s.rotation?1:0,scale=s.scale??1,marker=!!s.editorMarker;
  const changed=!this.valid||this.tag!==s.tagPath||!Object.is(this.scale,scale)||this.marker!==marker||!equal3(this.position,s.position)||this.mode!==mode||(mode===2&&(!equal3(this.forward,s.orientation.forward)||!equal3(this.left,s.orientation.left)||!equal3(this.up,s.orientation.up)))||(mode===1&&!equal3(this.rotation,s.rotation));
  if(!changed)return false;
  this.valid=true;this.tag=s.tagPath;this.scale=scale;this.marker=marker;this.mode=mode;copy3(this.position,s.position);
  if(mode===2){copy3(this.forward,s.orientation.forward);copy3(this.left,s.orientation.left);copy3(this.up,s.orientation.up);}else if(mode===1)copy3(this.rotation,s.rotation);
  return true;
 }
}
export class LightingInputCache {
 constructor(){this.position=[];this.up=[];this.basis=[[],[],[]];this.valid=false;}
 update(s){
  const changed=!this.valid||this.tag!==s.tag||!Object.is(this.scale,s.scale)||!equal3(this.position,s.position)||!equal3(this.up,s.up)||!equal3(this.basis[0],s.basis?.[0])||!equal3(this.basis[1],s.basis?.[1])||!equal3(this.basis[2],s.basis?.[2]);
  if(!changed)return false;
  // Validation belongs to the source geometry query. Retain invalid poses as
  // invalid, so the next update retries rather than caching an exception.
  this.valid=false;
  if(!s.position||!s.up||!s.basis?.[0]||!s.basis?.[1]||!s.basis?.[2])return true;
  this.tag=s.tag;this.scale=s.scale;copy3(this.position,s.position);copy3(this.up,s.up);for(let i=0;i<3;i++)copy3(this.basis[i],s.basis[i]);this.valid=true;return true;
 }
}
