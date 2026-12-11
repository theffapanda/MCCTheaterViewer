// Lighting subject roots (2026-11-20): the nodes that carry userData.lightingSubject register here (their writers
// call registerLightingSubject), so native-object-lighting.js update() visits them in scene traversal order without
// walking the whole visible scene for them (traverseVisible over ~29k nodes was ~1.2 ms of every frame, 11-20
// profile). orderedLightingRoots answers exactly what the walk answered: the registered nodes attached under the
// scene with every ancestor visible, in depth-first child order (parents before their nested subject roots, siblings
// in children order), read live each call; a node whose subject was cleared leaves the registry on the next call.
// Classic scripts (ground-weapons.js, vehicles.js) reach the registry through globalThis.HaloLightingSubjects.
export const lightingSubjectRoots=new Set();
export function registerLightingSubject(node){if(node)lightingSubjectRoots.add(node);return node;}
const comparePaths=(a,b)=>{const n=Math.min(a.length,b.length);for(let i=0;i<n;i++){const d=a[i]-b[i];if(d!==0)return d;}return a.length-b.length;};
export function orderedLightingRoots(scene,registry=lightingSubjectRoots,out=[]){
 out.length=0;if(!scene||scene.visible===false)return out;
 const entries=[];
 for(const node of registry){
  if(!node.userData?.lightingSubject){registry.delete(node);continue;}
  if(node.visible===false)continue;
  const path=[];let n=node,attached=false;
  for(;;){if(n===scene){attached=true;break;}if(n.visible===false)break;const p=n.parent;if(!p)break;path.push(p.children.indexOf(n));n=p;}
  if(!attached)continue;
  path.reverse();entries.push({node,path});
 }
 entries.sort((x,y)=>comparePaths(x.path,y.path));
 for(let i=0;i<entries.length;i++)out.push(entries[i].node);
 return out;
}
if(typeof globalThis!=='undefined')globalThis.HaloLightingSubjects={registry:lightingSubjectRoots,register:registerLightingSubject,ordered:orderedLightingRoots};
