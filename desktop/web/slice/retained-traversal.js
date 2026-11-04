// Retained Object3D.traverseVisible.
// Each walked root keeps its pre-order node rows; a walk replays them instead of
// recursing, reads .visible live (passes hide objects between and during walks)
// and skips a hidden node's subtree in one step. Visit order and callback count
// equal Three's recursive traverseVisible:
// - Each row's children array, length and child identities are re-checked as
//   the walk reaches it, so a topology change made by any route (add/remove,
//   direct children edits, a visitor mutating mid-walk) is never replayed stale.
//   From the first mismatch the walk continues with Three's own semantics
//   (captured children array and length per loop) and the plan is rebuilt on
//   the next walk.
// - Objects with their own traverseVisible keep it.
// - A root whose topology keeps changing stops using a plan for a while, so
//   per-frame structural churn never pays a rebuild on every walk.
// Opt-in: HaloPrototype.retainedTraversal=true (read at install). In-app A/B
// 11-03 (Cyberdyne 7200) measured it 0.5-1 ms/frame slower: the scene root
// changes topology every ~2 frames, so its ~27k-row plan is rebuilt about
// every other frame and costs more than the recursion it replaces.
export function installRetainedTraversal(T,{enabled=globalThis.window?.HaloPrototype?.retainedTraversal===true}={}){
 const prototype=T.Object3D.prototype,original=prototype.traverseVisible;
 const stats={enabled,walks:0,planWalks:0,legacyWalks:0,builds:0,builtRows:0,rowsVisited:0,fallbacks:0,volatileRoots:0};
 if(!enabled||original.retainedTraversal)return {stats,restore(){}};
 const plans=new WeakMap();
 // Three r1xx Object3D.traverseVisible, with nested plain objects inlined.
 function legacy(object,callback){
  if(object.traverseVisible!==walk){object.traverseVisible(callback);return;}
  if(object.visible===false)return;
  callback(object);
  const children=object.children;
  for(let i=0,l=children.length;i<l;i++)legacy(children[i],callback);
 }
 function build(root,state){
  const rows=[];
  const collect=(object,parent,ordinal)=>{
   const index=rows.length,custom=index>0&&object.traverseVisible!==walk;
   const row={object,parent,ordinal,children:object.children,count:object.children.length,childRows:custom?null:[],end:0,custom};rows.push(row);
   if(!custom)for(let i=0;i<row.count;i++){row.childRows.push(rows.length);collect(row.children[i],index,i);}
   row.end=rows.length;
  };
  collect(root,-1,0);stats.builds++;stats.builtRows+=rows.length;
  state.rows=rows;state.valid=true;return state;
 }
 // Three's loop over row's children resumes at child `from`: finish that loop
 // over the captured array/length, then every ancestor loop after its child.
 function resume(rows,index,children,length,from,callback){
  stats.fallbacks++;
  for(let i=from;i<length;i++)legacy(children[i],callback);
  for(let row=rows[index];row.parent>=0;row=rows[row.parent]){
   const parent=rows[row.parent];
   for(let i=row.ordinal+1;i<parent.count;i++)legacy(parent.children[i],callback);
  }
 }
 function childrenMatch(row,rows){
  const children=row.object.children;
  if(children!==row.children||children.length!==row.count)return false;
  for(let i=0;i<row.count;i++)if(children[i]!==rows[row.childRows[i]].object)return false;
  return true;
 }
 function walk(callback){
  stats.walks++;
  if(this.visible===false)return;
  let state=plans.get(this);
  if(!state){state={rows:null,valid:false,failures:0,walksSinceFailure:0,volatileUntil:0};plans.set(this,state);}
  // Volatile root: Three's recursion until the cool-down ends.
  if(state.volatileUntil>stats.walks){stats.legacyWalks++;callback(this);const children=this.children;for(let i=0,l=children.length;i<l;i++)legacy(children[i],callback);return;}
  if(!state.valid)build(this,state);
  stats.planWalks++;
  const rows=state.rows,n=rows.length;
  const fail=()=>{
   state.valid=false;if(state.walksSinceFailure>=32)state.failures=0;
   if(++state.failures>=4){state.volatileUntil=stats.walks+512;state.failures=0;stats.volatileRoots++;}
   state.walksSinceFailure=0;
  };
  for(let i=0;i<n;){
   const row=rows[i],object=row.object;stats.rowsVisited++;
   // Three reads each child from its parent's captured array; a visitor may
   // have changed an ancestor's array since that parent was checked.
   if(row.parent>=0){const parent=rows[row.parent];if(parent.children[row.ordinal]!==object){fail();resume(rows,row.parent,parent.children,parent.count,row.ordinal,callback);return;}}
   if(row.custom){object.traverseVisible(callback);i=row.end;continue;}
   if(object.visible===false){i=row.end;continue;}
   callback(object);
   // Three captures this node's children array and length after the callback.
   if(!childrenMatch(row,rows)){fail();const children=object.children;resume(rows,i,children,children.length,0,callback);return;}
   i++;
  }
  state.walksSinceFailure++;
 }
 walk.retainedTraversal=true;
 prototype.traverseVisible=walk;
 return {stats,restore(){if(prototype.traverseVisible===walk)prototype.traverseVisible=original;}};
}
