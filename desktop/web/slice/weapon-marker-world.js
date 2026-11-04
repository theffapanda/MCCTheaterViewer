import * as T from './three.module.js';
// Per-presented-frame weapon marker world matrices for effect consumers (Agent D,
// native-firing-effects.js). Playback publishes, once per frame after poses and
// matrixWorld are final, the weapon rigs it drew: the first-person gun (fpGun) for the
// focus track and the visible third-person held gun of each actor.
// Marker local transform = compose(instance.position, instance.rotation) on the marker bone's
// world matrix, the convention the viewer's attachments already use (stowed-weapons.js,
// replay-overlays.js). Whether the tag quaternion needs conjugation in the engine is not
// traced. A marker absent from the weapon model returns null (no substitute marker).
const MODES=new Set(['first','third']);
export class WeaponMarkerWorld {
 constructor(){this.frame=null;this.rigs=new Map();this.primary=new Map();this.cache=new Map();}
 begin(frameKey){if(frameKey===undefined||frameKey===null)throw Error('Presented frame key required');this.frame=frameKey;this.rigs.clear();this.primary.clear();this.cache.clear();}
 publish(trackId,cameraMode,rig,identity=null){
  if(this.frame===null)throw Error('Weapon marker frame not begun');
  if(!MODES.has(cameraMode))throw Error('Weapon marker camera mode must be first or third');
  if(!rig?.data?.markers||!Array.isArray(rig.bones))throw Error('Weapon rig with markers required');
  const owner=trackId+'|'+cameraMode,key=owner+'|'+(identity?.weaponSlot??'primary');
  this.rigs.set(key,{rig,identity,trackId,mode:cameraMode,key});
  // The first publication remains the primary hand for consumers without an
  // explicit slot. Same-definition dual weapons must never overwrite it.
  if(!this.primary.has(owner))this.primary.set(owner,key);
  this.cache.clear();
 }
 // Weapons presented this frame: [{trackId, mode, identity}] (dynamic light attachments).
 published(){return [...this.rigs.values()].map(({trackId,mode,identity})=>({trackId,mode,identity}));}
 resolve(trackId,cameraMode,expectedIdentity){
  const owner=trackId+'|'+cameraMode;
  const key=Number.isInteger(expectedIdentity?.weaponSlot)?owner+'|'+expectedIdentity.weaponSlot:this.primary.get(owner);
  const published=this.rigs.get(key);
  if(expectedIdentity&&(!published?.identity||published.identity.weaponTagIndex!==expectedIdentity.weaponTagIndex||published.identity.weaponSlot!==expectedIdentity.weaponSlot))return null;
  const since=published?.identity?.since,created=expectedIdentity?.creationKey;
  if(since&&created&&(since[0]>created[0]||since[0]===created[0]&&since[1]>created[1]))return null;
  return published??null;
 }
 // The presented weapon rig published for this frame (same identity rules as markers).
 weaponRig(trackId,cameraMode,frameKey,expectedIdentity){
  if(frameKey!==undefined&&frameKey!==this.frame)return null;
  const published=this.resolve(trackId,cameraMode,expectedIdentity);
  return published?.rig??null;
 }
 // Returns a new Matrix4 (world) or null. frameKey, when given, must match the published frame.
 weaponMarkerWorld(trackId,markerName,cameraMode,frameKey,expectedIdentity){
  if(frameKey!==undefined&&frameKey!==this.frame)return null;
  const published=this.resolve(trackId,cameraMode,expectedIdentity);if(!published)return null;
  const key=published.key+'|'+markerName;
  if(this.cache.has(key))return this.cache.get(key)?.clone()??null;
  const rig=published?.rig,m=rig?.data.markers.find(x=>x.name===markerName)?.instances[0];
  const bone=m?rig.bones[m.bone]:null;
  const result=bone?bone.matrixWorld.clone().multiply(new T.Matrix4().compose(new T.Vector3(...m.position),new T.Quaternion(...(m.rotation??[0,0,0,1])).normalize(),new T.Vector3(1,1,1))):null;
  this.cache.set(key,result);return result?.clone()??null;
 }
 // Every instance of the marker ([] when absent): an effect makes one particle location per
 // marker instance (halo3.dll 0x180150118 -> 0x180154C18, up to 16 per location, 0x18014F620).
 weaponMarkerInstances(trackId,markerName,cameraMode,frameKey,expectedIdentity){
  if(frameKey!==undefined&&frameKey!==this.frame)return [];
  const published=this.resolve(trackId,cameraMode,expectedIdentity);if(!published)return [];
  const key=published.key+'|'+markerName+'|all';
  if(!this.cache.has(key)){const rig=published.rig,m=rig.data.markers.find(x=>x.name===markerName);
   this.cache.set(key,(m?.instances||[]).slice(0,16).map(i=>{const bone=rig.bones[i.bone];return bone?bone.matrixWorld.clone().multiply(new T.Matrix4().compose(new T.Vector3(...i.position),new T.Quaternion(...(i.rotation??[0,0,0,1])).normalize(),new T.Vector3(1,1,1))):null;}).filter(Boolean));}
  return this.cache.get(key).map(m=>m.clone());
 }
}
