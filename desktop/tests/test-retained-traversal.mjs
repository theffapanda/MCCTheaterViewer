// slice/retained-traversal.js must visit exactly what Three's recursive
// Object3D.traverseVisible visits, in the same order, under every topology and
// visibility change, including changes made by the visitor during the walk.
// Each scenario runs from the same seed once with Three's method and once with
// the retained one; visit sequences, thrown errors and final trees must match.
import assert from 'node:assert/strict';
import * as T from '../web/slice/three.module.js';
import {installRetainedTraversal} from '../web/slice/retained-traversal.js';

const rng=seed=>()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
function tree(random,size){
 const root=new T.Group();root.name='n0';const nodes=[root];
 for(let i=1;i<size;i++){const node=random()<.15?new T.Mesh():new T.Group();node.name='n'+i;nodes[Math.floor(random()*nodes.length)].add(node);nodes.push(node);}
 // A few custom traversals (they visit themselves only).
 for(let i=0;i<3;i++){const node=nodes[1+Math.floor(random()*(size-1))];node.traverseVisible=function(callback){if(this.visible!==false)callback(this);};}
 return {root,nodes};
}
const shape=root=>{const out=[];const visit=(o,depth)=>{out.push(depth+':'+o.name+':'+(o.visible?1:0));for(const c of o.children)visit(c,depth+1);};visit(root,0);return out.join(' ');};
// One mutation drawn from `random`; every route Three code or app code may use.
function mutate(random,nodes,inside){
 const pick=()=>nodes[Math.floor(random()*nodes.length)],kind=Math.floor(random()*(inside?9:8));
 const a=pick(),b=pick();
 switch(kind){
  case 0:case 1:a.visible=!a.visible;break;
  case 2:{let p=a;while(p&&p!==b)p=p.parent;if(!p&&a!==b&&b.parent!==null)a.add(b);break;} // move b under a (no cycles)
  case 3:if(b.parent)b.removeFromParent();break;
  case 4:{const g=new T.Group();g.name='x'+nodes.length;nodes.push(g);a.add(g);break;}
  case 5:if(a.children.length>1)a.children.reverse();break; // direct reorder
  case 6:if(a.children.length){const c=a.children.pop();c.parent=null;}break; // direct removal
  case 7:a.children=a.children.slice();break; // array replaced
  case 8:if(a.children.length)a.clear();break;
 }
}
function scenario(seed){
 const random=rng(seed),{root,nodes}=tree(random,40+Math.floor(random()*120)),log=[];
 for(let walk=0;walk<24;walk++){
  if(random()<.6)for(let k=Math.floor(random()*4);k>=0;k--)mutate(random,nodes,false);
  const mutateInside=random()<.4,nest=random()<.2,visits=[];let step=0;
  const callback=object=>{visits.push(object.name);step++;
   if(mutateInside&&random()<.08)mutate(random,nodes,true);
   if(nest&&step===3&&object.children.length)object.traverseVisible(o=>visits.push('nested:'+o.name));};
  const start=random()<.8?root:nodes[Math.floor(random()*nodes.length)];
  try{start.traverseVisible(callback);log.push(visits.join(','));}catch(error){log.push(visits.join(',')+' !'+error.constructor.name);}
 }
 return {log,final:shape(root)};
}
// Structural churn every walk (effect pools adding/removing sprites).
function churn(){
 const root=new T.Group(),pool=new T.Group();root.add(pool);root.name='root';pool.name='pool';const out=[];
 for(let walk=0;walk<200;walk++){
  if(walk%2){const s=new T.Sprite();s.name='s'+walk;pool.add(s);}else if(pool.children.length>3)pool.children[0].removeFromParent();
  const visits=[];root.traverseVisible(o=>visits.push(o.name));out.push(visits.join(','));
 }
 return out;
}

const seeds=Array.from({length:400},(_,i)=>i*7919+13);
const legacy=seeds.map(scenario),legacyChurn=churn();
const installed=installRetainedTraversal(T,{enabled:true});
try{
 for(let i=0;i<seeds.length;i++){const retained=scenario(seeds[i]);assert.deepEqual(retained.log,legacy[i].log,'seed '+seeds[i]+' visit sequences');assert.equal(retained.final,legacy[i].final,'seed '+seeds[i]+' final tree');}
 assert.deepEqual(churn(),legacyChurn,'per-walk churn');
 // Steady scenes replay a plan; nothing rebuilt after the first walk.
 const steady=tree(rng(5),2000).root,before={...installed.stats};
 for(let i=0;i<50;i++)steady.traverseVisible(()=>{});
 assert.equal(installed.stats.builds-before.builds,1,'steady root builds its plan once');
 assert.ok(installed.stats.volatileRoots>0,'churning roots fall back to recursion');
 const off=installRetainedTraversal(T,{enabled:true});assert.equal(off.stats.enabled,true);assert.equal(T.Object3D.prototype.traverseVisible.retainedTraversal,true,'double install keeps one wrapper');
}finally{installed.restore();}
assert.equal(T.Object3D.prototype.traverseVisible.retainedTraversal,undefined,'restore puts Three back');
assert.equal(installRetainedTraversal(T,{enabled:false}).stats.enabled,false);assert.equal(T.Object3D.prototype.traverseVisible.retainedTraversal,undefined,'opt-out leaves Three alone');
const s=installed.stats;
console.log(`Retained traversal: ${seeds.length} randomized scenarios (${seeds.length*24} walks with outside, in-visitor, direct-array and nested mutations) plus 200 churn walks matched Three's visit order, errors and final trees.`);
console.log(JSON.stringify({walks:s.walks,planWalks:s.planWalks,legacyWalks:s.legacyWalks,builds:s.builds,fallbacks:s.fallbacks,volatileRoots:s.volatileRoots}));
