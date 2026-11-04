// Original source geometry/order only. Scene-owned plans; no asset IDs or weapon list.
(function(root){
 'use strict';
 const SCRIPT_BASE=root.document?.currentScript?.src||root.location?.href||'';
 const fields=['start','count','material','lightAtlas','reflectionCube','singleProbe'];
  const opaque=(part,materials)=>{const mode=materials[part.material]?.alphaMode;return mode!=='blend'&&mode!=='pre_multiplied'&&mode!=='additive';};
 // Diagnostic pixels are bounded to one caller-selected ROI. The normal draw
 // path never constructs this object or performs a synchronous GPU readback.
 class EffectStageTrace {
  constructor(gl,request,output,identity){
   const roi=request?.roi;
   if(request?.enabled!==true||!roi||![roi.x,roi.y,roi.width,roi.height].every(Number.isInteger)||roi.width<1||roi.height<1||roi.width*roi.height>65536||roi.x<0||roi.y<0||roi.x+roi.width>output.width||roi.y+roi.height>output.height)throw Error('Effect stage trace requires an in-bounds ROI of at most 65536 pixels');
   this.gl=gl;this.width=output.width;this.height=output.height;this.roi={x:roi.x,y:roi.y,width:roi.width,height:roi.height};
   this.result={schema:'mcc-effect-stages/v1',variant:typeof request.variant==='string'?request.variant.slice(0,64):null,roi:this.roi,origin:'lower-left',identity,stages:{}};
  }
  capture(name,target){
   const gl=this.gl,w=target?.width,h=target?.height;
   if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||!('framebuffer'in target))throw Error('Effect stage readback target unavailable: '+name);
   const x=Math.floor(this.roi.x*w/this.width),y=Math.floor(this.roi.y*h/this.height);
   const endX=Math.ceil((this.roi.x+this.roi.width)*w/this.width),endY=Math.ceil((this.roi.y+this.roi.height)*h/this.height);
   const width=endX-x,height=endY-y;
   if(width<1||height<1||width*height>65536)throw Error('Effect stage readback exceeds ROI limit: '+name);
   const floating=name==='bloom',pixels=floating?new Float32Array(width*height*4):new Uint8Array(width*height*4);
   const priorError=gl.getError();if(priorError!==gl.NO_ERROR)throw Error('Effect stage readback blocked by prior GL error 0x'+priorError.toString(16)+': '+name);
   const saved={framebuffer:gl.getParameter(gl.READ_FRAMEBUFFER_BINDING),buffer:gl.getParameter(gl.READ_BUFFER),packBuffer:gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING),alignment:gl.getParameter(gl.PACK_ALIGNMENT),rowLength:gl.getParameter(gl.PACK_ROW_LENGTH),skipPixels:gl.getParameter(gl.PACK_SKIP_PIXELS),skipRows:gl.getParameter(gl.PACK_SKIP_ROWS)};
   let targetReadBuffer;
   try{
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER,target.framebuffer);targetReadBuffer=gl.getParameter(gl.READ_BUFFER);gl.readBuffer(target.framebuffer===null?gl.BACK:gl.COLOR_ATTACHMENT0);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER,null);gl.pixelStorei(gl.PACK_ALIGNMENT,1);gl.pixelStorei(gl.PACK_ROW_LENGTH,0);gl.pixelStorei(gl.PACK_SKIP_PIXELS,0);gl.pixelStorei(gl.PACK_SKIP_ROWS,0);
    gl.readPixels(x,y,width,height,gl.RGBA,floating?gl.FLOAT:gl.UNSIGNED_BYTE,pixels);
    const error=gl.getError();if(error!==gl.NO_ERROR)throw Error('Effect stage readback GL error 0x'+error.toString(16)+': '+name);
   }finally{
    if(targetReadBuffer!==undefined){gl.bindFramebuffer(gl.READ_FRAMEBUFFER,target.framebuffer);gl.readBuffer(targetReadBuffer);}
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER,saved.framebuffer);gl.readBuffer(saved.buffer);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER,saved.packBuffer);gl.pixelStorei(gl.PACK_ALIGNMENT,saved.alignment);gl.pixelStorei(gl.PACK_ROW_LENGTH,saved.rowLength);gl.pixelStorei(gl.PACK_SKIP_PIXELS,saved.skipPixels);gl.pixelStorei(gl.PACK_SKIP_ROWS,saved.skipRows);
   }
   let nonzero=0,sum=0,max=0;for(let i=0;i<pixels.length;i+=4){const value=Math.max(pixels[i],pixels[i+1],pixels[i+2]);if(value>0)nonzero++;sum+=pixels[i]+pixels[i+1]+pixels[i+2];max=Math.max(max,value);}
   this.result.stages[name]={x,y,width,height,format:floating?'rgba32f-readback':'rgba8-readback',nonzeroRgbPixels:nonzero,rgbSum:sum,maxRgb:max,pixels};
  }
  static compare(a,b){
   const identity=a?.identity;
   if(a?.schema!=='mcc-effect-stages/v1'||b?.schema!==a.schema||typeof identity?.sourceMapHash!=='string'||!identity.sourceMapHash||typeof identity.bloomParameters!=='string'||typeof identity.compositeParameters!=='string'||!Array.isArray(identity.gradingKeys)||identity.gradingKeys.length!==2||identity.gradingKeys.some(key=>typeof key!=='string')||JSON.stringify(a.roi)!==JSON.stringify(b.roi)||JSON.stringify(identity)!==JSON.stringify(b.identity))throw Error('Effect stage comparison requires matching map, fixed frame, render parameters, grading, and ROI');
   const result={schema:'mcc-effect-stage-delta/v1',variants:[a.variant,b.variant],stages:{}};
   for(const name of ['sceneLdr','sceneHdr','bloom','final']){
    const left=a.stages?.[name],right=b.stages?.[name];if(!left||!right||left.format!==right.format||left.x!==right.x||left.y!==right.y||left.width!==right.width||left.height!==right.height||left.pixels?.length!==right.pixels?.length)throw Error('Effect stage comparison target mismatch: '+name);
    let changedRgbPixels=0,sumAbsRgbDelta=0,maxRgbDelta=0;
    for(let i=0;i<left.pixels.length;i+=4){let pixelDelta=0;for(let channel=0;channel<3;channel++){const delta=Math.abs(left.pixels[i+channel]-right.pixels[i+channel]);if(!Number.isFinite(delta))throw Error('Nonfinite effect stage delta: '+name);pixelDelta=Math.max(pixelDelta,delta);sumAbsRgbDelta+=delta;}if(pixelDelta>0)changedRgbPixels++;maxRgbDelta=Math.max(maxRgbDelta,pixelDelta);}
    result.stages[name]={x:left.x,y:left.y,width:left.width,height:left.height,format:left.format,changedRgbPixels,sumAbsRgbDelta,maxRgbDelta};
   }
   return result;
  }
 }
 root.HaloEffectStageTrace=EffectStageTrace;
 class MapGrouping {
  constructor(){this.plans=new WeakMap();this.stats={builds:0,hits:0,parts:0,dependencies:0,buildMs:0};}
  order(owner,parts,bounds,materials,camera,universe=parts){
   // The native custom-depth route and unknown camera ranges keep source order.
   if(!camera.perspective||camera.nativeViewProjection||!(camera.near>=.025&&camera.far>camera.near&&camera.far<=500)||!(camera.fov>0&&camera.fov<=2.5))return parts;
   // Guard ties from finite depth/raster precision as well as touching surfaces.
   const padding=.25+16*camera.far*camera.far/camera.near*Math.pow(2,-23);
    let plan=this.plans.get(owner);
    // Validate mutable parts and bounds once. The update consumes this exact
    // scan synchronously; neither source identity nor in-place edits are skipped.
    const changed=plan&&plan.padding===padding?this.changes(plan,universe,bounds,materials):null;
    if(!changed||changed.length){
    const started=performance.now();
    // Animated machine parts replace only their bounds each frame. Re-test
    // just their pairs; the graph and order equal a full rebuild (desktop/diagnostics/map-grouping.cjs).
     const updated=changed?this.update(plan,universe,bounds,materials,changed):null;
    if(updated){plan=updated;this.stats.updates=(this.stats.updates||0)+1;}
    else{plan=this.build(universe,bounds,materials,padding);this.plans.set(owner,plan);this.stats.builds++;}
    this.stats.parts=parts.length;this.stats.dependencies=plan.dependencies;this.stats.buildMs+=performance.now()-started;
   }else this.stats.hits++;
   if(parts===universe)return plan.ordered;
    if(plan.subset?.length===parts.length&&parts.every((p,i)=>p===plan.subset[i]))return plan.filtered??=plan.ordered.filter(p=>plan.subsetActive.has(p));
   const sourceIndex=plan.sourceIndex??=new Map(universe.map((p,i)=>[p,i]));let last=-1;
   for(const p of parts){const index=sourceIndex.get(p);if(index===undefined||index<=last)return parts;last=index;}
    const active=plan.subsetActive??=new Set();active.clear();for(const p of parts)active.add(p);plan.subset=parts.slice();plan.filtered=plan.ordered.filter(p=>active.has(p));return plan.filtered;
  }
   changes(plan,parts,bounds,materials){
    if(plan.rows.length!==parts.length)return null;
    const changed=plan.changed??=[];changed.length=0;
    for(let i=0;i<parts.length;i++){const p=parts[i],r=plan.rows[i],b=bounds.get(p);if(r.part!==p||r.opaque!==opaque(p,materials))return null;
     const v=r.values;if(v[0]!==p.start||v[1]!==p.count||v[2]!==p.material||v[3]!==p.lightAtlas||v[4]!==p.reflectionCube||v[5]!==p.singleProbe)return null;
     let moved=r.box!==b;for(let k=0;k<3&&!moved;k++)moved=!Object.is(r.center[k],b?.center?.[k])||!Object.is(r.radius[k],b?.radius?.[k]);if(moved)changed.push(i);
    }return changed;
  }
   matches(plan,parts,bounds,materials){return this.changes(plan,parts,bounds,materials)?.length===0;}
   static nodeBounds(n,padding){const r=n.row,low=n.low??=[],high=n.high??=[];n.valid=true;for(let i=0;i<3;i++){const c=r.center[i],v=r.radius[i];if(!Number.isFinite(c)||!Number.isFinite(v)||v<0)n.valid=false;low[i]=c-v-padding;high[i]=c+v+padding;}}
  static separated(a,b){return a.valid&&b.valid&&(a.high[0]<b.low[0]||b.high[0]<a.low[0]||a.high[1]<b.low[1]||b.high[1]<a.low[1]||a.high[2]<b.low[2]||b.high[2]<a.low[2]);}
   static sort(nodes,groups,rows,scratch={}){
   for(const n of nodes){n.degree=0;n.done=false;}
   let dependencies=0;for(const n of nodes)for(const j of n.edges){nodes[j].degree++;dependencies++;}
   // P-10: non-empty ready queues live in a min-heap keyed by their head node
   // index (fixed until drained; indices unique), so each pick equals the
   // former full scan for the smallest head without visiting every group.
    const ready=scratch.ready??=Array.from({length:groups},()=>[]),ordered=[],heap=scratch.heap??=[],head=g=>ready[g][0].index;
    for(const queue of ready)queue.length=0;heap.length=0;
   const enqueue=n=>{const queue=ready[n.group];queue.push(n);if(queue.length!==1)return;let i=heap.length;heap.push(n.group);while(i>0){const p=(i-1)>>1;if(head(heap[p])<=head(heap[i]))break;{const x=heap[p];heap[p]=heap[i];heap[i]=x;}i=p;}};
   const take=()=>{const top=heap[0],last=heap.pop();if(heap.length){heap[0]=last;for(let i=0;;){const l=2*i+1,r=l+1;let m=i;if(l<heap.length&&head(heap[l])<head(heap[m]))m=l;if(r<heap.length&&head(heap[r])<head(heap[m]))m=r;if(m===i)break;{const x=heap[m];heap[m]=heap[i];heap[i]=x;}i=m;}}return top;};
   for(const n of nodes)if(!n.degree)enqueue(n);
   let left=nodes.length;
   while(left){if(!heap.length)throw Error('Invalid opaque submission dependency graph');
    const queue=ready[take()];for(let q=0;q<queue.length;q++){const n=queue[q];ordered.push(n.row.part);n.done=true;left--;for(const next of n.edges){const target=nodes[next];if(--target.degree===0)enqueue(target);}}queue.length=0;
   }
   // Their relative order is unchanged; the original pass loop still owns the
   // blend/pre-multiplied/additive ordering and transparent depth sorting.
   for(const r of rows)if(!r.opaque)ordered.push(r.part);
   return {ordered,dependencies};
  }
  build(parts,bounds,materials,padding){
   const rows=parts.map(part=>{const box=bounds.get(part);return {part,box,values:fields.map(k=>part[k]),opaque:opaque(part,materials),center:[0,1,2].map(k=>box?.center?.[k]),radius:[0,1,2].map(k=>box?.radius?.[k])};});
   const nodes=[],nodeOfRow=new Int32Array(rows.length).fill(-1);
   for(let i=0;i<rows.length;i++)if(rows[i].opaque){nodeOfRow[i]=nodes.length;nodes.push({row:rows[i],index:nodes.length,edges:[],degree:0,done:false});}
   const tree=new Map();let groups=0;
   for(const n of nodes){let t=tree;for(const key of ['material','lightAtlas','reflectionCube','singleProbe']){const value=n.row.part[key];if(!t.has(value))t.set(value,new Map());t=t.get(value);}if(!t.has('group'))t.set('group',groups++);n.group=t.get('group');MapGrouping.nodeBounds(n,padding);}
   // A DAG records source order for every touching/overlapping pair. Unknown
   // bounds act as barriers; they are never treated as safe to reorder.
   for(let i=0;i<nodes.length;i++)for(let j=i+1;j<nodes.length;j++)if(!MapGrouping.separated(nodes[i],nodes[j]))nodes[i].edges.push(j);
    const sortScratch={}, {ordered,dependencies}=MapGrouping.sort(nodes,groups,rows,sortScratch);
    return {padding,rows,nodes,nodeOfRow,groups,ordered,dependencies,sortScratch,sourceIndex:new Map(parts.map((p,i)=>[p,i]))};
  }
  // P-18: incremental uniform grid over a plan's node boxes for overlap queries.
  // Every valid box is inserted into each cell it covers, so two overlapping
  // boxes share a cell (floor and IEEE division are monotonic); invalid boxes
  // (which overlap everything) and boxes covering more than 64 cells are always
  // candidates. Hash collisions only add candidates.
  static gridOf(plan){
   if(plan.grid)return plan.grid;const nodes=plan.nodes,extents=[];
   for(const n of nodes)if(n.valid)extents.push(Math.max(n.high[0]-n.low[0],n.high[1]-n.low[1],n.high[2]-n.low[2]));
   extents.sort((a,b)=>a-b);const size=Math.max(extents.length?extents[extents.length>>1]:1,1e-3);
   const grid={size,cells:new Map(),keys:new Array(nodes.length),always:new Set(),stamp:new Int32Array(nodes.length),tick:0};
   for(let i=0;i<nodes.length;i++)MapGrouping.gridInsert(grid,nodes[i],i);return plan.grid=grid;
  }
  static gridCells(grid,n){
   const s=grid.size,x0=Math.floor(n.low[0]/s),x1=Math.floor(n.high[0]/s),y0=Math.floor(n.low[1]/s),y1=Math.floor(n.high[1]/s),z0=Math.floor(n.low[2]/s),z1=Math.floor(n.high[2]/s);
   // Finite bounds can still produce unsafe cell integers, where x++ stops
   // advancing. Keep those boxes in the exact full-scan fallback.
   if(!Number.isSafeInteger(x0)||!Number.isSafeInteger(x1)||!Number.isSafeInteger(y0)||!Number.isSafeInteger(y1)||!Number.isSafeInteger(z0)||!Number.isSafeInteger(z1))return null;
   if(!((x1-x0+1)*(y1-y0+1)*(z1-z0+1)<=64))return null;const keys=[];
   for(let x=x0;x<=x1;x++)for(let y=y0;y<=y1;y++)for(let z=z0;z<=z1;z++)keys.push((Math.imul(x,73856093)^Math.imul(y,19349663)^Math.imul(z,83492791))|0);return keys;
  }
  static gridInsert(grid,n,i){
   const keys=n.valid?MapGrouping.gridCells(grid,n):null;grid.keys[i]=keys;
   if(!keys){grid.always.add(i);return;}for(const k of keys){let bucket=grid.cells.get(k);if(!bucket)grid.cells.set(k,bucket=[]);bucket.push(i);}
  }
  static gridRemove(grid,i){
   const keys=grid.keys[i];grid.keys[i]=undefined;if(!keys){grid.always.delete(i);return;}
   for(const k of keys){const bucket=grid.cells.get(k),at=bucket.indexOf(i);if(at>=0)bucket.splice(at,1);if(!bucket.length)grid.cells.delete(k);}
  }
   static gridOverlaps(grid,nodes,m,list=[]){
    const node=nodes[m];list.length=0;
   if(!node.valid||!grid.keys[m]){for(let j=0;j<nodes.length;j++)if(j!==m&&!MapGrouping.separated(node,nodes[j]))list.push(j);return list;}
   // The stored marks are signed Int32; reset before a counter can wrap them.
   if(grid.tick>=0x7fffffff){grid.stamp.fill(0);grid.tick=0;}
   const tick=++grid.tick,stamp=grid.stamp,visit=j=>{if(stamp[j]===tick)return;stamp[j]=tick;if(j!==m&&!MapGrouping.separated(node,nodes[j]))list.push(j);};
   for(const j of grid.always)visit(j);for(const k of grid.keys[m])for(const j of grid.cells.get(k)||[])visit(j);
   return list.sort((a,b)=>a-b);
  }
   update(plan,parts,bounds,materials,changed=this.changes(plan,parts,bounds,materials)){
   if(!plan.nodes||plan.rows.length!==parts.length)return null;
    if(!changed)return null;
    const nodes=plan.nodes,flag=plan.movedFlags??=new Uint8Array(nodes.length),moved=plan.moved??=[];
    for(const m of moved)flag[m]=0;moved.length=0;
    for(const i of changed){const r=plan.rows[i],b=bounds.get(r.part);r.box=b;for(let k=0;k<3;k++){r.center[k]=b?.center?.[k];r.radius[k]=b?.radius?.[k];}const index=plan.nodeOfRow[i];if(index>=0){MapGrouping.nodeBounds(nodes[index],plan.padding);flag[index]=1;moved.push(index);}}
   if(!moved.length)return plan;
   if(moved.length*8>nodes.length)return null;
   // Rotating machines usually keep the same overlap relation. If every moved
   // node overlaps exactly the nodes it did at the last graph rewrite, the DAG,
   // order and subset cache are unchanged (desktop/diagnostics/map-grouping.cjs --candidate).
   // P-18: overlap lists come from a uniform grid over the plan's node boxes
   // (candidates are an exact superset; the same separated() test filters them).
   const grid=MapGrouping.gridOf(plan);for(const m of moved){MapGrouping.gridRemove(grid,m);MapGrouping.gridInsert(grid,nodes[m],m);}
    // Scratch lists are separate from the cached graph relations. Only a graph
    // rewrite promotes a scratch list; the previous list becomes its spare.
    const overlaps=plan.overlapResults??=[];overlaps.length=moved.length;
    for(let k=0;k<moved.length;k++){const m=moved[k];overlaps[k]=MapGrouping.gridOverlaps(grid,nodes,m,nodes[m].overlapScratch??=[]);}
   if(moved.every((m,k)=>{const old=nodes[m].overlaps;return old&&old.length===overlaps[k].length&&old.every((v,i)=>v===overlaps[k][i]);})){this.stats.relationUnchanged=(this.stats.relationUnchanged||0)+1;return plan;}
    // Only the order changed. The validated source universe and the last
    // culled subset still identify the same parts, so retain their membership.
    plan.filtered=null;
   // Cached relations of nodes not moved now may be stale after this rewrite.
    for(const n of plan.overlapCached??[])if(!flag[n.index])n.overlaps=null;
    const cached=plan.overlapCached??=[];cached.length=0;
    for(let k=0;k<moved.length;k++){const n=nodes[moved[k]],previous=n.overlaps;n.overlaps=overlaps[k];n.overlapScratch=previous??[];cached.push(n);}
   // P-18: the rewritten edges follow from the moved nodes' overlap lists (the
   // relation is symmetric): a moved node keeps its overlaps above itself; any
   // other node gains the moved nodes above it that overlap it. Same sets, ascending.
   const overlapOf=new Map(moved.map((m,k)=>[m,overlaps[k]])),gained=new Map();
   for(const m of moved)for(const j of overlapOf.get(m))if(j<m&&!flag[j]){let list=gained.get(j);if(!list)gained.set(j,list=[]);list.push(m);}
   for(let i=0;i<nodes.length;i++){const n=nodes[i];
    if(flag[i]){n.edges=overlapOf.get(i).filter(j=>j>i);continue;}
    let edges=n.edges;if(edges.some(j=>flag[j]))edges=edges.filter(j=>!flag[j]);
    const add=gained.get(i);if(add){if(edges===n.edges)edges=edges.slice();for(const m of add)edges.push(m);edges.sort((a,b)=>a-b);}n.edges=edges;
   }
    const {ordered,dependencies}=MapGrouping.sort(nodes,plan.groups,plan.rows,plan.sortScratch??={});plan.ordered=ordered;plan.dependencies=dependencies;
   return plan;
  }
 }
 root.HaloPrototypeMapGrouping=MapGrouping;
 if(typeof module==='object'&&module.exports)module.exports={MapGrouping,opaque};
})(globalThis);

/* Optional locally extracted surfaces. All game data is read from the local cache. */
(function(){
  // Base for asset URLs (periodic table, lens flare module); captured while this script runs.
  const SCRIPT_BASE=globalThis.document?.currentScript?.src||globalThis.location?.href||'';
  const H='#version 300 es\nprecision highp float;\n';
  const nativeFirstUsePass=Symbol('private native surface preparation');
  // CPU images may be reused across WebGL contexts; GPU objects remain owned by
  // each scene/context and are released by its existing dispose path.
  const decodedTextures=new Map(),decodedLimit=64*1024*1024;
  let decodedBytes=0;
  // Parent and replay canvases use distinct GL contexts. Share only immutable
  // prepared inputs for the current URL/map identity, never GPU objects. The
  // handoff retains at most64MiB of core streams and48MiB of lighting images;
  // ordinary large material PNGs keep the existing non-retaining decode path.
  const sourceStreamLimit=64*1024*1024,sourceImageLimit=48*1024*1024,finiteStreams=new WeakSet();
  let activePreparedSource=null;
  function invalidatePreparedSource(record){record.promise=null;record.streams.clear();record.streamBytes=0;record.images.clear();record.imageBytes=0;if(activePreparedSource===record)activePreparedSource=null;}
  function sourceRecord(url,hash){
    const absolute=new URL(url,location.href).href,key=absolute+'|'+hash;
    if(activePreparedSource?.key===key)return activePreparedSource;
    const record={key,url:absolute,hash,streams:new Map(),coreFiles:new Set(),streamBytes:0,images:new Map(),imageBytes:0,stats:{sourceHits:0,resourceHits:0,fetches:0,atlasDecodeHits:0,atlasDecodes:0}};
    record.read=async(name,binary=false)=>{
      const target=new URL(name,record.url);if(target.origin!==location.origin)throw Error('Scene resource must be local');
      const cached=binary&&record.streams.get(target.href);if(cached){record.stats.resourceHits++;return cached;}
      const request=(async()=>{record.stats.fetches++;const r=await fetch(target);if(!r.ok)throw Error('Local scene resource is missing: '+target.pathname+' (HTTP '+r.status+')');return binary?r.arrayBuffer():r.json();})();
      if(!binary||!record.coreFiles.has(target.href))return request;
      record.streams.set(target.href,request);
      try{const data=await request;if(record.streamBytes+data.byteLength<=sourceStreamLimit)record.streamBytes+=data.byteLength;else record.streams.delete(target.href);return data;}catch(error){record.streams.delete(target.href);throw error;}
    };
    activePreparedSource=record;return record;
  }
  function finiteStream(data,bytes,message){if(data.byteLength!==bytes)throw Error(message);if(!finiteStreams.has(data)){if(new Float32Array(data).some(n=>!Number.isFinite(n)))throw Error(message);finiteStreams.add(data);}}
  // The detailed renderer shares this context. A pending pixel-buffer read or
  // texture upload can leave transfer state set while scene loading yields.
  // Scope each CPU transfer synchronously and restore the caller's GL state.
  function pixelTransfer(gl,kind,action){
    const pack=kind==='pack',target=pack?gl.PIXEL_PACK_BUFFER:gl.PIXEL_UNPACK_BUFFER;
    const names=pack?['PACK_ALIGNMENT','PACK_ROW_LENGTH','PACK_SKIP_PIXELS','PACK_SKIP_ROWS']:['UNPACK_ALIGNMENT','UNPACK_ROW_LENGTH','UNPACK_IMAGE_HEIGHT','UNPACK_SKIP_PIXELS','UNPACK_SKIP_ROWS','UNPACK_SKIP_IMAGES','UNPACK_FLIP_Y_WEBGL','UNPACK_PREMULTIPLY_ALPHA_WEBGL','UNPACK_COLORSPACE_CONVERSION_WEBGL'];
    const binding=gl.getParameter(pack?gl.PIXEL_PACK_BUFFER_BINDING:gl.PIXEL_UNPACK_BUFFER_BINDING),saved=names.filter(name=>gl[name]!==undefined).map(name=>[gl[name],gl.getParameter(gl[name])]);
    try{
      gl.bindBuffer(target,null);
      for(const [name] of saved)gl.pixelStorei(name,name===gl.PACK_ALIGNMENT||name===gl.UNPACK_ALIGNMENT?4:name===gl.UNPACK_COLORSPACE_CONVERSION_WEBGL?gl.NONE:0);
      return action();
    }finally{
      for(const [name,value] of saved)gl.pixelStorei(name,value);
      gl.bindBuffer(target,binding);
    }
  }
  function checkedTextureUpload(gl,label,action){
    // WebGL errors are sticky across both users of this shared context.
    // Attribute an error to this upload only after clearing earlier errors.
    for(let i=0;i<8&&gl.getError()!==gl.NO_ERROR;i++){}
    return pixelTransfer(gl,'unpack',()=>{
      const result=action(),error=gl.getError();
      if(error)throw Error('GPU texture upload failed for '+label+' ('+error+')');
      return result;
    });
  }
  async function decodedAtlas(record,url,width,height){
    const key=new URL(url,record.url).href+'|'+width+'x'+height,existing=record.images.get(key);
    if(existing){record.stats.atlasDecodeHits++;record.images.delete(key);record.images.set(key,existing);return existing.promise;}
    const bytes=width*height*4;
    for(const [oldKey,old]of record.images){if(record.imageBytes+bytes<=sourceImageLimit)break;if(!old.ready)continue;record.images.delete(oldKey);record.imageBytes-=old.bytes;}
    const retained=bytes<=sourceImageLimit&&record.imageBytes+bytes<=sourceImageLimit,entry={bytes:retained?bytes:0,ready:false};if(retained)record.imageBytes+=bytes;
    entry.promise=(async()=>{record.stats.atlasDecodes++;const image=new Image();image.src=new URL(url,record.url).href;await image.decode();if(image.width!==width||image.height!==height)throw Error('Baked lighting image dimensions differ');entry.ready=true;if(!retained)record.images.delete(key);return image;})().catch(error=>{if(record.images.get(key)===entry){record.images.delete(key);record.imageBytes-=entry.bytes;}throw error;});
    record.images.set(key,entry);return entry.promise;
  }
  async function decodedTexture(url,identity,stats){
    const key=/^[a-f0-9]{64}$/.test(identity||'')?'png/v1/'+identity:url;
    let entry=decodedTextures.get(key);
    if(entry){stats.cacheHits++;decodedTextures.delete(key);decodedTextures.set(key,entry);return entry.promise;}
    entry={bytes:0};decodedTextures.set(key,entry);
    entry.promise=(async()=>{
      const img=new Image();img.src=url;await img.decode();
      const size=img.width*img.height*4;
      // Large map images otherwise evict the entire reusable working set during
      // each sequential map load. Keep the small shared material textures.
      if(size>1024*1024){decodedTextures.delete(key);return img;}
      entry.bytes=size;decodedBytes+=entry.bytes;
      for(const [oldKey,old]of decodedTextures){if(decodedBytes<=decodedLimit)break;if(!old.bytes)continue;decodedTextures.delete(oldKey);decodedBytes-=old.bytes;}
      return img;
    })().catch(e=>{if(decodedTextures.get(key)===entry)decodedTextures.delete(key);throw e;});
    return entry.promise;
  }
  const add=(a,b,s=1)=>a.map((v,i)=>v+b[i]*s),cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],unit=a=>{const l=Math.hypot(...a);return l>1e-6?a.map(v=>v/l):[1,0,0];};
  class MapEffects {
    // Render-method postprocess blend modes the map-effect pass draws: 1 additive,
    // 3 alpha_blend, 5 pre_multiplied_alpha, 9 add_src_times_srcalpha (MapEffects.cs).
    static BLENDS=[1,3,5,9];
    // particle_render_hlsl 659-668: additive and add_src_times_srcalpha particles are
    // self-illuminated (V_ILLUM_EXPOSURE); other blends take v_exposure.x.
    static selfIllumBlend(blend){return blend===1||blend===9;}
    // particle.rmdf option indices from the template name (_albedo_blend_specialized_
    // lighting_targets_depthfade_blackpoint_fog_frameblend[_selfillum]). This pass
    // samples diffuse, scales by colour/alpha and blends; it evaluates no other option.
    static PARTICLE_OPTIONS=['albedo','blend_mode','specialized_rendering','lighting','render_targets','depth_fade','black_point','fog','frame_blend','self_illumination'];
    static particleCoverage(entry){
      const issues=[],match=/particle_templates\\_([\d_]+)$/.exec(entry?.template||'');
      if(!match)return entry?.template===undefined?[]:[{category:'particle',value:entry?.template??null,reason:'particle shader template not recognised'}];
      match[1].split('_').map(Number).forEach((index,i)=>{const name=MapEffects.PARTICLE_OPTIONS[i];if(name&&name!=='blend_mode'&&index!==0)issues.push({category:'particle '+name,value:index,reason:'particle_render option not evaluated by the map-effect pass'});});
      return issues;
    }
    static validate(e){
      if(!e)return;
      if(e.schema!=='mcc-map-effects/v1'||!Array.isArray(e.volumes)||!Array.isArray(e.particles)||(e.weather!==undefined&&!Array.isArray(e.weather))||e.volumes.length+e.particles.length+(e.weather?.length??0)>4096)throw Error('Invalid map effects');
      const vec=a=>Array.isArray(a)&&a.length===3&&a.every(Number.isFinite);
      for(const v of [...e.volumes,...e.particles]){
        if(!vec(v.origin)||!vec(v.direction)||Math.abs(Math.hypot(...v.direction)-1)>.01||!/^effect-\d+-\d+\.png$/.test(v.texture)||!Array.isArray(v.profiles)||v.profiles.length!==33)throw Error('Invalid effect emitter');
        const particle=e.particles.includes(v);
        if(v.profiles.some((p,i)=>!Array.isArray(p)||p.length!==(particle?8:7)||p.some(n=>!Number.isFinite(n)||n<0)||p[0]!==i/32||p[1]>1000||p[5]>1||p[6]>100))throw Error('Invalid effect profiles');
        if(particle&&v.blend!==undefined&&!MapEffects.BLENDS.includes(v.blend))throw Error('Invalid effect blend mode');
        if(particle?(!Number.isFinite(v.life)||v.life<=0||v.life>120||!Number.isFinite(v.rate)||v.rate<=0||v.rate>120||!Number.isFinite(v.velocity)||!Number.isFinite(v.radius)||v.radius<0||v.radius>1000||!Number.isInteger(v.style)||v.style<0||v.style>5):(!Number.isFinite(v.length)||v.length<=0||v.length>1000))throw Error('Invalid effect dimensions');
        if(!particle&&v.profileGeometry!==undefined&&(v.profileGeometry!=='h3-light-volume-profile/v1'||![v.profileDensity,v.profileLength,v.brightness].every(Number.isFinite)||v.profileDensity<0||v.profileLength<0))throw Error('Invalid native light volume profiles');
      }
      for(const w of e.weather??[]){
        if(!Number.isInteger(w.setting)||w.setting<0||w.setting>255||!/^effect-\d+-\d+\.png$/.test(w.texture)||!Number.isFinite(w.life)||w.life<=0||w.life>120||!Number.isFinite(w.rate)||w.rate<=0||!Number.isFinite(w.maxCount)||w.maxCount<0||w.maxCount>10000||!Number.isFinite(w.radius)||w.radius<=0||w.radius>100||!Number.isFinite(w.velocity)||!Number.isInteger(w.style)||w.style<0||w.style>5||!MapEffects.BLENDS.includes(w.blend)||!Array.isArray(w.profiles)||w.profiles.length!==33||w.profiles.some((p,i)=>!Array.isArray(p)||p.length!==8||p.some(n=>!Number.isFinite(n)||n<0)||p[0]!==i/32||p[1]>1000||p[5]>1))throw Error('Invalid authored weather emitter');
        if(w.template!==undefined&&w.template!==null&&typeof w.template!=='string')throw Error('Invalid authored weather shader template');
        if(w.spriteBounds!==undefined&&(!Array.isArray(w.spriteBounds)||w.spriteBounds.length<1||w.spriteBounds.length>64||w.spriteBounds.some(s=>!Array.isArray(s)||s.length!==4||s.some(n=>!Number.isFinite(n)||Math.abs(n)>100)||s[2]<=0||s[3]<=0)))throw Error('Invalid authored weather sprite bounds');
        if(w.native!==undefined){
          const n=w.native,property=p=>p&&typeof p.data==='string'&&/^[A-Za-z0-9+/]*={0,2}$/.test(p.data)&&[p.input,p.range,p.modifier,p.modifierInput].every(v=>Number.isInteger(v)&&v>=0&&v<256)&&Number.isFinite(p.constant);
          if(n?.schema!=='halo3-native-weather-emitter/v1'||!['rate','maxCount','life','velocity','radius','translation','acceleration'].every(k=>property(n.properties?.[k]))||![n.translationStart,n.translationEnd,n.accelerationStart,n.accelerationEnd].every(vec)||!Array.isArray(n.movement?.controllers)||n.movement.controllers.some(c=>!Number.isInteger(c.type)||!Array.isArray(c.parameters)||c.parameters.some(p=>!Number.isInteger(p.id)||!property(p.property))))throw Error('Invalid native weather emitter');
          if(!Number.isFinite(w.lodIn)||!Number.isFinite(w.lodOut)||w.lodIn<0||!(w.lodOut>w.lodIn)||w.lodOut>1000||!Number.isInteger(w.systemFlags)||w.systemFlags<0||w.systemFlags>65535)throw Error('Invalid native weather tile box');
        }
      }
    }
    constructor(scene,program){
      this.scene=scene;this.gl=scene.gl;this.data=scene.scene.effects;this.locations=new Map();const gl=this.gl;
      this.program=program(H+`layout(location=0)in vec3 position;layout(location=1)in vec2 uv;layout(location=2)in vec4 tint;
uniform mat3 view;uniform vec3 center;uniform vec2 scale;uniform bool perspective;uniform bool nativeProjection;uniform mat4 nativeViewProjection;uniform float distance;uniform float tanHalfFov;uniform float aspect;uniform vec2 depthRange;
out vec2 UV;out vec4 T;out vec3 P;out vec2 nativeDepthOutput;
void main(){vec3 q=view*(position-center);if(nativeProjection){vec4 clip=nativeViewProjection*vec4(position,1.);gl_Position=vec4(clip.xy,clip.z*2.-clip.w,clip.w);nativeDepthOutput=clip.zw;}else if(perspective){float n=depthRange.x,f=depthRange.y,d=distance-q.z;gl_Position=vec4(q.x/(tanHalfFov*aspect),q.y/tanHalfFov,(f+n)/(f-n)*d-2.*f*n/(f-n),d);}else gl_Position=vec4(q.xy*scale,clamp(-q.z/1500.,-.99,.99),1.);UV=uv;T=tint;P=position;}`,H+`in vec2 UV;in vec4 T;in vec3 P;in vec2 nativeDepthOutput;uniform sampler2D image;uniform bool clipGeometry;uniform bool nativeProjection;uniform vec3 low;uniform vec3 high;uniform float exposure;uniform bool nativeSceneOutput;uniform float nativeHdrScale;uniform bool premultiply;layout(location=0)out vec4 color;layout(location=1)out vec4 hdrColor;
void main(){gl_FragDepth=nativeProjection?nativeDepthOutput.x/nativeDepthOutput.y:gl_FragCoord.z;if(clipGeometry&&(any(lessThan(P,low))||any(greaterThan(P,high))))discard;vec4 tex=texture(image,UV);vec3 radiance=pow(tex.rgb,vec3(2.2))*T.rgb*exposure;if(premultiply)radiance*=tex.a*T.a;if(nativeSceneOutput){color=vec4(radiance,tex.a*T.a);hdrColor=vec4(radiance/nativeHdrScale,color.a);return;}vec3 mapped=pow(vec3(1.)-exp(-radiance),vec3(1./2.2));color=vec4(mapped,tex.a*T.a);}`);
      this.vao=scene.keep('VertexArray',gl.createVertexArray());gl.bindVertexArray(this.vao);
      this.buffer=scene.keep('Buffer',gl.createBuffer());gl.bindBuffer(gl.ARRAY_BUFFER,this.buffer);
      for(const [slot,size,offset]of[[0,3,0],[1,2,12],[2,4,20]]){gl.enableVertexAttribArray(slot);gl.vertexAttribPointer(slot,size,gl.FLOAT,false,36,offset);}
    }
    uniform(name){this.scene.programPreparation.requireReady(this.program);if(!this.locations.has(name))this.locations.set(name,this.gl.getUniformLocation(this.program,name));return this.locations.get(name);}
    static sample(profiles,age,out=[]){const t=Math.max(0,Math.min(1,age))*32,i=Math.min(31,Math.floor(t));out.length=profiles[i].length;for(let k=0;k<out.length;k++){const v=profiles[i][k];out[k]=v+(profiles[i+1][k]-v)*(t-i);}return out;}
    // light_volume.fx default_vs, same geometry contract as projectile volumes
    // (halo3.dll 2A976C / 22706B). Profiles face the eye; width and opacity
    // account for angle and overlapping profiles instead of a single ribbon.
    static lightVolumeProfile(point,direction,eye,thickness,profileLength,brightness,alpha,spacing,num,out={}){
      const c=point.map((x,i)=>x-eye[i]),distance=Math.hypot(...c);if(!(distance>0))return null;
      const view=c.map(x=>x/distance),b1=[view[1]*direction[2]-view[2]*direction[1],view[2]*direction[0]-view[0]*direction[2],view[0]*direction[1]-view[1]*direction[0]],sin=Math.hypot(...b1);if(!(sin>1e-6))return null;
      for(let i=0;i<3;i++)b1[i]/=sin;
      const b0=[view[1]*b1[2]-view[2]*b1[1],view[2]*b1[0]-view[0]*b1[2],view[0]*b1[1]-view[1]*b1[0]],width=thickness+(profileLength-thickness)*sin,overdraw=Math.min(num,width/(spacing*sin));if(!(overdraw>0))return null;
      out.alpha=alpha*(brightness+(1-brightness)*sin)/overdraw;
      const points=out.corners??=Array.from({length:4},()=>[0,0,0]);
      for(let corner=0;corner<4;corner++){const x=(corner===1||corner===2 ? .5 : -.5)*width,y=(corner>=2 ? .5 : -.5)*thickness;for(let axis=0;axis<3;axis++)points[corner][axis]=point[axis]+x*b0[axis]+y*b1[axis];}
      return out;
    }
    draw(camera,bounds,options){
      this.scene.assertActive();
      // Quad construction consumes its temporary vectors synchronously. Retain
      // scratch storage across frames instead of allocating dozens of arrays
      // per particle. Each vector remains distinct until the draw completes.
      const reuse=window.HaloPrototype?.effectScratch!==false,pool=this.vectorScratch??=[];let cursor=0;
      const vector=()=>reuse?(pool[cursor]??(pool[cursor]=[0,0,0]),pool[cursor++]):[0,0,0];
      const add=(a,b,s=1)=>{const out=vector();for(let i=0;i<3;i++)out[i]=a[i]+b[i]*s;return out;};
      const cross=(a,b)=>{const out=vector();out[0]=a[1]*b[2]-a[2]*b[1];out[1]=a[2]*b[0]-a[0]*b[2];out[2]=a[0]*b[1]-a[1]*b[0];return out;};
      const unit=a=>{const out=vector(),l=Math.hypot(...a);for(let i=0;i<3;i++)out[i]=l>1e-6?a[i]/l:Number(i===0);return out;};
      const profileSample=reuse?(this.profileScratch??=[]):undefined;
      const gl=this.gl,canvas=this.scene.parent.canvas,basis=window.HaloRenderer.basis(camera),right=[basis[0],basis[3],basis[6]],up=[basis[1],basis[4],basis[7]],forward=[basis[2],basis[5],basis[8]];
      this.batches??=new Map();this.activeBatches??=[];this.activeBatches.length=0;
      for(const batch of this.batches.values())batch.cursor=0;
      // Batches are keyed by texture and blend mode; tintScale carries the exposure
      // rule of the emitter being submitted. HaloPrototype.mapEffectBlendModes=false
      // restores the add_src_times_srcalpha-only pass.
      const blendModes=window.HaloPrototype?.mapEffectBlendModes!==false;let blendMode=9,tintScale=1;
      const vertex=(batch,pos,u,v,p)=>{const out=batch.vertices;let i=batch.cursor;out[i++]=pos[0];out[i++]=pos[1];out[i++]=pos[2];out[i++]=u;out[i++]=v;out[i++]=p[2]*p[6]*tintScale;out[i++]=p[3]*p[6]*tintScale;out[i++]=p[4]*p[6]*tintScale;out[i++]=p[5];batch.cursor=i;},quad=(texture,a,b,c,d,pa,pb,va=0,vb=1)=>{
        const key=blendMode===9?texture:texture+'|'+blendMode;let batch=this.batches.get(key);if(!batch){batch={texture,blend:blendMode,cursor:0,vertices:new Float32Array(1024)};this.batches.set(key,batch);}
        if(batch.cursor===0)this.activeBatches.push(batch);
        const required=batch.cursor+54;if(required>batch.vertices.length){let size=batch.vertices.length;while(size<required)size*=2;const grown=new Float32Array(size);grown.set(batch.vertices);batch.vertices=grown;}
        vertex(batch,a,0,va,pa);vertex(batch,b,1,va,pa);vertex(batch,c,1,vb,pb);vertex(batch,a,0,va,pa);vertex(batch,c,1,vb,pb);vertex(batch,d,0,vb,pb);
      };
      for(const v of this.data.volumes){
        if(v.profileGeometry==='h3-light-volume-profile/v1'){
          const num=v.length*v.profileDensity,count=Math.trunc(num);if(count<=0||!(v.profileDensity>0))continue;
          const spacing=1/v.profileDensity,eye=add(camera.center,forward,camera.safeDistance||camera.distance||1),out=this.volumeProfileScratch??={};
          for(let i=0;i<count;i++){
            const p=MapEffects.sample(v.profiles,num>1?i/(num-1):0,profileSample),point=add(v.origin,v.direction,i*spacing);
            const profile=MapEffects.lightVolumeProfile(point,v.direction,eye,p[1],v.profileLength,v.brightness,p[5],spacing,num,out);if(!profile)continue;
            p[5]=profile.alpha;quad(v.texture,...profile.corners,p,p);
          }
          continue;
        }
        const side=unit(cross(v.direction,forward));
        for(let i=0;i<32;i++){const a=v.profiles[i],b=v.profiles[i+1],start=add(v.origin,v.direction,a[0]*v.length),end=add(v.origin,v.direction,b[0]*v.length);
          quad(v.texture,add(start,side,-a[1]),add(start,side,a[1]),add(end,side,b[1]),add(end,side,-b[1]),a,b,.5,.5);}
      }
      // Film time gives deterministic seeking and pausing; map browsing uses a local animation clock.
      const time=Number.isFinite(options.effectTime)?options.effectTime:performance.now()/1000;
      const particleEye=add(camera.center,forward,camera.safeDistance||camera.distance||1);
      const illumRatio=this.scene.nativeSceneOutput&&this.scene.exposure>0&&this.scene.nativeEmissiveExposure>0?this.scene.nativeEmissiveExposure/this.scene.exposure:1;
      for(const e of this.data.particles){blendMode=e.blend??9;if(!blendModes&&blendMode!==9)continue;tintScale=blendModes&&MapEffects.selfIllumBlend(blendMode)&&Number.isFinite(illumRatio)?illumRatio:1;const count=Math.min(128,Math.max(1,Math.ceil(e.life*e.rate)));
        // These emitters move along direction*velocity; normalize(velocity) needs a speed.
        const velocityBasis=e.style===2||e.style===3;if(velocityBasis&&!(Math.abs(e.velocity)>1e-8))continue;
        const motion=velocityBasis?unit(add(e.direction,e.direction,Math.sign(e.velocity)-1)):null;
        for(let i=0;i<count;i++){
          const age=((time/e.life+i/count)%1+1)%1,p=MapEffects.sample(e.profiles,age,profileSample);if(p[5]<.001||p[1]<.001)continue;
          const pos=add(e.origin,e.direction,age*e.life*e.velocity),angle=i*2.399963,radius=e.radius*Math.sqrt((i+.5)/count);
          const radial=unit(cross(e.direction,Math.abs(e.direction[2])>.9?[1,0,0]:[0,0,1]));
          const center=add(add(pos,radial,Math.cos(angle)*radius),cross(e.direction,radial),Math.sin(angle)*radius);
          // particle_render.hlsl billboard_basis: basis[0] carries the aspect and u,
          // basis[1] v. Parallel-to-direction (2) lays u along the velocity and v
          // along cross(velocity, position - camera); lift beam streaks run up the lift.
          let x=right,y=up;
          if(e.style===1){const view=unit(add(center,particleEye,-1));x=unit(cross(view,Math.abs(view[2])<.99?[0,0,1]:[1,0,0]));y=unit(cross(x,view));}
          else if(e.style===2||e.style===4){x=e.style===2?motion:[0,0,1];const perpendicular=cross(x,add(center,particleEye,-1)),length=Math.hypot(...perpendicular);if(length<1e-8)continue;y=add(perpendicular,perpendicular,1/length-1);}
          else if(e.style===3){x=unit(cross(motion,Math.abs(motion[2])<.99?[0,0,1]:[1,0,0]));y=cross(motion,x);}
          else if(e.style===5){x=[1,0,0];y=[0,1,0];}
          const w=p[1]*p[7],h=p[1],a=add(add(center,x,-w),y,-h),b=add(add(center,x,w),y,-h),c=add(add(center,x,w),y,h),d=add(add(center,x,-w),y,h);
          quad(e.texture,a,b,c,d,p,p);
        }
      }
      // Sky weather, native model. tag_test 1405F48AD (change_pvs) keeps one effect
      // per PVS-referenced atmosphere setting with a weather effect, created at the
      // global origin (140455D40). Emission rate and max count are authored
      // "Times location lod"; location lod is the setting's atmosphere effect
      // weight (1405F4B90 +0xA0, Halo3Spatial.atmosphereBlend). Particles persist
      // per weather system (advanceWeather) and wrap into the camera tile box every
      // update (particle_update_hlsl wrap_to_tile, box 14089EC20). The random draws
      // are the viewer's deterministic stream, not the engine particle RNG, so the
      // flakes match native statistically (count, size, depth band, drift) only.
      blendMode=9;tintScale=1;
      const effectWeights=this.scene.nativeAtmosphereStatus?.effectWeights,weather=this.data.weather??[];let weatherQuads=0;
      // Blend 9 uses V_ILLUM_EXPOSURE instead of the ordinary v_exposure.x.
      // The common effect shader applies v_exposure.x later, so cancel it for
      // authored weather before applying the resolved self-illumination value.
      const weatherExposureRatio=this.scene.nativeSceneOutput?this.scene.nativeEmissiveExposure/this.scene.exposure:1;
      if(this.scene.nativeSceneOutput&&weather.length&&(!Number.isFinite(this.scene.exposure)||this.scene.exposure<=0||!Number.isFinite(this.scene.nativeEmissiveExposure)||this.scene.nativeEmissiveExposure<=0||!Number.isFinite(weatherExposureRatio)))throw Error('Resolved native weather self-illumination exposure required');
      // CPU-only, opt-in visibility trace. These are submitted billboard bounds
      // and shader gains, not surviving pixels: the map depth, sprite texels,
      // bloom and final compose cannot be inferred from the quad count.
      // Viewport overlap counts require all four corners to project; near-clipped
      // quads are omitted. Heights are full projected AABBs, not visible pixels.
      const trace=window.HaloPrototype?.weatherVisibilityTrace===true?{schema:'mcc-weather-visibility/v1',effectTime:time,stage:'map-forward-after-surfaces-before-world-and-bloom',weightsResolved:!!effectWeights,depthTest:gl.isEnabled(gl.DEPTH_TEST),depthFunc:gl.getParameter(gl.DEPTH_FUNC),depthWrite:false,clipGeometry:options.clipGeometry!==false,nativeSceneOutput:this.scene.nativeSceneOutput===true,exposure:this.scene.exposure,nativeEmissiveExposure:this.scene.nativeEmissiveExposure??null,blend:'SRC_ALPHA,ONE',pixelSurvival:'unmeasured',emitters:[]}:null;
      const include=(range,value)=>{range[0]=Math.min(range[0],value);range[1]=Math.max(range[1],value);};
      const projected=trace?(point)=>{const matrix=camera.nativeViewProjection;if(matrix){const x=matrix[0]*point[0]+matrix[4]*point[1]+matrix[8]*point[2]+matrix[12],y=matrix[1]*point[0]+matrix[5]*point[1]+matrix[9]*point[2]+matrix[13],z=matrix[2]*point[0]+matrix[6]*point[1]+matrix[10]*point[2]+matrix[14],w=matrix[3]*point[0]+matrix[7]*point[1]+matrix[11]*point[2]+matrix[15];return w>0&&z>=0&&z<=w?[x/w,y/w]:null;}if(!camera.perspective)return null;const rel=point.map((v,j)=>v-camera.center[j]),depth=(camera.safeDistance||camera.distance||1)-rel.reduce((sum,v,j)=>sum+v*forward[j],0);if(depth<=(camera.near??.1)||depth>=(camera.far??250))return null;return [rel.reduce((sum,v,j)=>sum+v*right[j],0)/(depth*Math.tan((camera.fov||1)/2)*canvas.clientWidth/canvas.clientHeight),rel.reduce((sum,v,j)=>sum+v*up[j],0)/(depth*Math.tan((camera.fov||1)/2))];}:null;
      const pools=effectWeights&&weather.length?this.advanceWeather(camera,time,effectWeights,Number.isFinite(options.effectTime)):null;
      if(pools){
        const eye=add(camera.center,forward,camera.safeDistance||camera.distance||1);
        for(let index=0;index<weather.length;index++){const e=weather[index],pool=pools[index],weight=effectWeights[e.setting]??0,record=trace?{setting:e.setting,particle:e.particle??null,texture:e.texture,weight,reason:pool?.reason??null,capacity:pool?.live?.length??0,birthsEvaluated:0,profileRejected:0,basisRejected:0,quads:0,zeroRadianceGainQuads:0,radianceAlphaGainSum:0,centersInsideClipBounds:0,fullyProjectedViewportAabbOverlaps:0,projectedAabbHeightPx:[Infinity,-Infinity],worldHeight:[Infinity,-Infinity],alphaGain:[Infinity,-Infinity],radianceAlphaGain:[Infinity,-Infinity],submittedToMapPass:false}:null;if(record)trace.emitters.push(record);if(!pool?.live)continue;
          blendMode=e.blend;if(!blendModes&&blendMode!==9)continue;const weatherRatio=MapEffects.selfIllumBlend(blendMode)?weatherExposureRatio:1;
          const sprite=e.spriteBounds?.[0]??[-1,-1,2,2];
          for(const q of pool.live){
            if(record)record.birthsEvaluated++;
            // particle_update_hlsl: colour, alpha, size and aspect are evaluated
            // from particle age; the exported profiles sample those functions.
            const p=MapEffects.sample(e.profiles,q.age,profileSample);
            if(p[5]<.001||p[1]<.0001){if(record)record.profileRejected++;continue;}
            const center=q.position,speed=e.style===2?Math.hypot(...q.velocity):0;
            if(e.style===2&&!(speed>1e-8)){if(record)record.basisRejected++;continue;}
            // Native screen-parallel billboards put their X/aspect axis along
            // particle velocity and Y along cross(X, position - camera eye).
            const x=e.style===2?add(q.velocity,q.velocity,1/speed-1):right,perpendicular=e.style===2?cross(x,add(center,eye,-1)):null,perpendicularLength=perpendicular?Math.hypot(...perpendicular):0;
            if(perpendicular&&perpendicularLength<1e-8){if(record)record.basisRejected++;continue;}
            const y=perpendicular?add(perpendicular,perpendicular,1/perpendicularLength-1):up,w=p[1]*p[7],h=p[1],a=add(add(center,x,sprite[0]*w),y,sprite[1]*h),b=add(add(center,x,(sprite[0]+sprite[2])*w),y,sprite[1]*h),c=add(add(center,x,(sprite[0]+sprite[2])*w),y,(sprite[1]+sprite[3])*h),d=add(add(center,x,sprite[0]*w),y,(sprite[1]+sprite[3])*h),tint=[...p];tint[2]*=weatherRatio;tint[3]*=weatherRatio;tint[4]*=weatherRatio;
            if(record){record.quads++;if(center.every((v,j)=>v>=bounds[j][0]&&v<=bounds[j][1]))record.centersInsideClipBounds++;include(record.worldHeight,Math.hypot(...c.map((v,j)=>v-b[j])));include(record.alphaGain,tint[5]);const gain=Math.max(tint[2],tint[3],tint[4])*tint[6]*(this.scene.exposure||1)*tint[5];include(record.radianceAlphaGain,gain);record.radianceAlphaGainSum+=gain;if(gain<=1e-8)record.zeroRadianceGainQuads++;const corners=[a,b,c,d].map(projected);if(corners.every(Boolean)){const xs=corners.map(v=>v[0]),ys=corners.map(v=>v[1]);if(Math.min(...xs)<=1&&Math.max(...xs)>=-1&&Math.min(...ys)<=1&&Math.max(...ys)>=-1)record.fullyProjectedViewportAabbOverlaps++;include(record.projectedAabbHeightPx,(Math.max(...ys)-Math.min(...ys))*canvas.clientHeight/2);}}
            quad(e.texture,a,b,c,d,tint,tint);weatherQuads++;
          }
        }
      }
      else if(trace)for(const e of weather)trace.emitters.push({setting:e.setting,particle:e.particle??null,texture:e.texture,weight:0,reason:'atmosphere effect weights unresolved',capacity:0,birthsEvaluated:0,profileRejected:0,basisRejected:0,quads:0,zeroRadianceGainQuads:0,radianceAlphaGainSum:0,centersInsideClipBounds:0,fullyProjectedViewportAabbOverlaps:0,projectedAabbHeightPx:null,worldHeight:null,alphaGain:null,radianceAlphaGain:null,submittedToMapPass:false});
      if(trace)for(const record of trace.emitters)for(const key of ['projectedAabbHeightPx','worldHeight','alphaGain','radianceAlphaGain'])if(record[key]?.[0]===Infinity)record[key]=null;
      this.scene.weatherDiagnostics={emitters:weather.length,effectWeights:effectWeights??null,quads:weatherQuads,pools:pools?weather.map((e,i)=>({setting:e.setting,live:pools[i]?.live?.length??0,reason:pools[i]?.reason??null,occlusionUnsupported:!!(e.systemFlags&8192)})):null,positionMatch:'statistical',...(trace?{trace}:{})};
      const saved=options.managedState===true?null:{blend:gl.isEnabled(gl.BLEND),cull:gl.isEnabled(gl.CULL_FACE),depth:gl.getParameter(gl.DEPTH_WRITEMASK),src:gl.getParameter(gl.BLEND_SRC_RGB),dst:gl.getParameter(gl.BLEND_DST_RGB),srcA:gl.getParameter(gl.BLEND_SRC_ALPHA),dstA:gl.getParameter(gl.BLEND_DST_ALPHA),eq:gl.getParameter(gl.BLEND_EQUATION_RGB),eqA:gl.getParameter(gl.BLEND_EQUATION_ALPHA)};
      gl.enable(gl.BLEND);gl.blendEquation(gl.FUNC_ADD);gl.blendFunc(gl.SRC_ALPHA,gl.ONE);gl.disable(gl.CULL_FACE);gl.depthMask(false);gl.useProgram(this.program);gl.bindVertexArray(this.vao);
      gl.uniformMatrix3fv(this.uniform('view'),false,basis);gl.uniform3fv(this.uniform('center'),camera.center);gl.uniform2f(this.uniform('scale'),camera.scale*2/canvas.clientWidth,camera.scale*2/canvas.clientHeight);gl.uniform1i(this.uniform('perspective'),camera.perspective?1:0);gl.uniform1i(this.uniform('nativeProjection'),camera.nativeViewProjection?1:0);if(camera.nativeViewProjection)gl.uniformMatrix4fv(this.uniform('nativeViewProjection'),false,camera.nativeViewProjection);gl.uniform1f(this.uniform('distance'),camera.safeDistance||camera.distance||1);gl.uniform1f(this.uniform('tanHalfFov'),Math.tan((camera.fov||1)/2));gl.uniform1f(this.uniform('aspect'),canvas.clientWidth/canvas.clientHeight);gl.uniform2f(this.uniform('depthRange'),camera.near??.1,camera.far??250);
      gl.uniform1i(this.uniform('clipGeometry'),options.clipGeometry!==false?1:0);gl.uniform3fv(this.uniform('low'),bounds.map(a=>a[0]));gl.uniform3fv(this.uniform('high'),bounds.map(a=>a[1]));gl.uniform1f(this.uniform('exposure'),this.scene.exposure||1);gl.uniform1i(this.uniform('nativeSceneOutput'),this.scene.nativeSceneOutput?1:0);gl.uniform1f(this.uniform('nativeHdrScale'),this.scene.nativeHdrScale??128);gl.uniform1i(this.uniform('image'),0);
      gl.activeTexture(gl.TEXTURE0);gl.bindBuffer(gl.ARRAY_BUFFER,this.buffer);
      // blend_fx states: alpha_blend, pre_multiplied_alpha (render target premultiplies),
      // additive, add_src_times_srcalpha.
      for(const batch of this.activeBatches){const blend=batch.blend??9;if(blend===3)gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);else if(blend===5)gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);else if(blend===1)gl.blendFunc(gl.ONE,gl.ONE);else gl.blendFunc(gl.SRC_ALPHA,gl.ONE);gl.uniform1i(this.uniform('premultiply'),blend===5?1:0);gl.bufferData(gl.ARRAY_BUFFER,batch.vertices.subarray(0,batch.cursor),gl.DYNAMIC_DRAW);gl.bindTexture(gl.TEXTURE_2D,this.scene.textures.get(batch.texture));gl.drawArrays(gl.TRIANGLES,0,batch.cursor/9);if(trace)for(const record of trace.emitters)if(record.quads&&record.texture===batch.texture)record.submittedToMapPass=true;}
      if(saved){gl.depthMask(saved.depth);gl.blendFuncSeparate(saved.src,saved.dst,saved.srcA,saved.dstA);gl.blendEquationSeparate(saved.eq,saved.eqA);if(!saved.blend)gl.disable(gl.BLEND);if(saved.cull)gl.enable(gl.CULL_FACE);}
      if(!Number.isFinite(options.effectTime)&&this.data.particles.length&&this.scene.refresh&&!this.timer)this.timer=setTimeout(()=>{this.timer=null;this.scene.refresh();},33);
    }
    // Weather tile box, tag_test 14089EC20 (uploaded as world_to_tile/tile_to_world
    // 3E0005/3E0002): left = normalize(up x forward); half height =
    // tan(max(vfov, 0.759203)/2) * LOD out; half width = aspect * half height;
    // depth = LOD out - LOD in; corner = eye + forward*LOD in - left*hw - up*hh.
    weatherBox(camera,lodIn,lodOut){
      const canvas=this.scene.parent.canvas,aspect=canvas.clientWidth/canvas.clientHeight,fov=camera.fov;
      if(!(camera.perspective||camera.nativeViewProjection)||!Number.isFinite(fov)||!(aspect>0))return null;
      // HaloRenderer basis column 2 points from the view centre back to the eye.
      const basis=window.HaloRenderer.basis(camera),back=[basis[2],basis[5],basis[8]],up=[basis[1],basis[4],basis[7]],forward=back.map(v=>-v),distance=camera.safeDistance||camera.distance||1,eye=camera.center.map((v,i)=>v+back[i]*distance);
      const raw=[up[1]*forward[2]-up[2]*forward[1],up[2]*forward[0]-up[0]*forward[2],up[0]*forward[1]-up[1]*forward[0]],length=Math.hypot(...raw);if(!(length>1e-6))return null;
      const left=raw.map(v=>v/length),hh=Math.tan(Math.max(fov,0.759203)*.5)*lodOut,hw=aspect*hh;
      return {origin:eye.map((v,i)=>v+forward[i]*lodIn-left[i]*hw-up[i]*hh),axes:[forward,left,up],size:[lodOut-lodIn,2*hw,2*hh]};
    }
    // particle_update_hlsl wrap_to_tile: position = tile_to_world(frac(world_to_tile(position))).
    static wrapToTile(position,box){
      const o=box.origin,x=position[0]-o[0],y=position[1]-o[1],z=position[2]-o[2],[f,l,u]=box.axes,c=box.scratch??=[0,0,0];
      for(let k=0;k<3;k++){const axis=box.axes[k],t=(axis[0]*x+axis[1]*y+axis[2]*z)/box.size[k];c[k]=(t-Math.floor(t))*box.size[k];}
      for(let i=0;i<3;i++)position[i]=o[i]+f[i]*c[0]+l[i]*c[1]+u[i]*c[2];
    }
    // Deterministic viewer random stream (same hash/input layout as
    // slice/equipment-particles.js). The engine particle RNG is not recorded.
    static weatherRandom(seed,n){let x=(seed+Math.imul(n+1,362437))>>>0;x^=x>>>16;x=Math.imul(x,0x45d9f3b);x^=x>>>16;return (x>>>0)/4294967296;}
    static weatherInputs(seed,systemSeed){const a=Array.from({length:27},(_,n)=>MapEffects.weatherRandom(seed,n));for(const n of [3,8,9,25,26])a[n]=MapEffects.weatherRandom(systemSeed,n);a[0]=0;a[1]=0;a[10]=0;a[11]=0;a[12]=0;a[13]=a[14]=a[15]=0;return a;}
    weatherEmitter(index,e){
      const cache=this.weatherEmitters??=new Map();let prepared=cache.get(index);if(prepared)return prepared;
      const fail=reason=>{prepared={reason};cache.set(index,prepared);return prepared;},F=globalThis.HaloNativeFunctions,n=e.native;
      if(!n)return fail('weather emitter lacks native functions; re-extract map effects');
      if(!F)return fail('native particle function evaluator unavailable');
      if(e.shape!==2)return fail('only the globe emission shape is implemented for weather');
      const property=p=>({Function:{Data:p.data},__enums:{InputVariable:p.input,RangeVariable:p.range,OutputModifier:p.modifier,OutputModifierInput:p.modifierInput}});
      const properties=Object.fromEntries(Object.entries(n.properties).map(([k,v])=>[k,property(v)]));
      const controllers=n.movement.controllers;if(controllers.some(c=>c.type!==0))return fail('unsupported weather movement controller');
      const physics=controllers.find(c=>c.type===0),parameters=Object.fromEntries((physics?.parameters||[]).map(p=>[p.id,property(p.property)]));
      // Physics parameters 0/1/2 = gravity, air friction, rotational friction
      // (s_update_state, same mapping as slice/equipment-particles.js). Rotation
      // is not drawn by these billboards, so rotational friction has no effect.
      if(Object.keys(parameters).some(id=>!['0','1','2'].includes(id)))return fail('unsupported weather movement parameter');
      // Inputs this path supplies: particle age, random/correlation channels and
      // location lod. System age, emit time and object inputs are not modelled.
      const supplied=new Set([0,2,3,4,5,6,7,8,9,11]),inputs=p=>{const e2=p.__enums,b=atob(p.Function.Data),used=[];if(b.length&&b.charCodeAt(0)!==1)used.push(e2.InputVariable);if(b.length>1&&b.charCodeAt(1)&1)used.push(e2.RangeVariable);if(e2.OutputModifier)used.push(e2.OutputModifierInput);return used;};
      for(const p of [...Object.values(properties),...Object.values(parameters)]){const used=inputs(p);if(used.some(v=>!supplied.has(v)))return fail('weather function input '+used.find(v=>!supplied.has(v))+' unsupported');}
      // Per-particle physics values only change when they read particle age or
      // location lod; otherwise they are fixed by the birth random channels.
      const varying=p=>!!p&&inputs(p).some(v=>v===0||v===11);
      // Longest lifespan over the random range (exact for linear range functions).
      let lifeBound=0;for(const r of [0,1]){const a=new Array(27).fill(r);a[0]=0;a[11]=1;lifeBound=Math.max(lifeBound,F.evaluateTagProperty(properties.life,a));}
      if(!(lifeBound>0&&lifeBound<=120))return fail('invalid weather lifespan');
      prepared={properties,parameters,lifeBound,seed:Math.imul(index+1,0x9e3779b1)>>>0,accelerationRange:{properties:[[0,0,0,8]],colors:[n.accelerationStart,n.accelerationEnd]},varyingPhysics:varying(properties.acceleration)||varying(parameters[0])||varying(parameters[1])};
      cache.set(index,prepared);return prepared;
    }
    // CPU emission (rate and max count x location lod), then the
    // particle_update_hlsl order: age, position, self-acceleration, gravity,
    // saturating air friction, wrap_to_tile. A new particle gets one update with
    // dt = 0 ("one frame of no updating after spawn"), so it is wrapped before
    // it is drawn.
    stepWeather(pool,prepared,e,dt,now,weight,box,wrap){
      const F=globalThis.HaloNativeFunctions,P=prepared.properties,system=pool.systemInputs;system[10]=now;system[11]=weight;
      pool.carry+=Math.max(0,F.evaluateTagProperty(P.rate,system))*dt;
      const maximum=Math.floor(F.evaluateTagProperty(P.maxCount,system));
      while(pool.carry>=1-1e-8){pool.carry-=1;if(maximum>0&&pool.live.length>=maximum)continue;
        const seed=(prepared.seed+Math.imul(pool.index+1,69069))>>>0;pool.index++;
        const a=MapEffects.weatherInputs(seed,prepared.seed);a[10]=now;a[11]=weight;
        const life=F.evaluateTagProperty(P.life,a);if(!(life>0&&Number.isFinite(life)))continue;
        const speed=F.evaluateTagProperty(P.velocity,a),radius=F.evaluateTagProperty(P.radius,a),t=F.evaluateTagProperty(P.translation,a);
        // Globe emission is omnidirectional: position = location + offset +
        // direction*radius, velocity = direction*speed. The effect location is
        // the world origin; the offset is applied in world axes (the location
        // basis is not traced, and the tile wrap removes any constant shift).
        const z=2*MapEffects.weatherRandom(seed,28)-1,az=MapEffects.weatherRandom(seed,29)*Math.PI*2,r=Math.sqrt(Math.max(0,1-z*z)),d=[z,r*Math.cos(az),r*Math.sin(az)];
        const origin=e.native.translationStart.map((v,j)=>v+(e.native.translationEnd[j]-v)*t);
        pool.live.push({position:origin.map((v,j)=>v+d[j]*radius),velocity:d.map(v=>v*speed),age:0,inverseLife:1/life,newborn:true,inputs:a,acceleration:null,gravity:0,friction:0});
        if(pool.index>4194304)throw Error('Native weather particle count exceeds supported resource budget');
      }
      let alive=0;
      const physics=q=>{const a=q.inputs;a[0]=q.age;a[11]=weight;q.acceleration=F.mapRange(prepared.accelerationRange,0,F.evaluateTagProperty(P.acceleration,a),true,q.acceleration);q.gravity=prepared.parameters[0]?F.evaluateTagProperty(prepared.parameters[0],a):0;q.friction=prepared.parameters[1]?F.evaluateTagProperty(prepared.parameters[1],a):0;};
      for(const q of pool.live){
        const h=q.newborn?0:dt;q.newborn=false;q.age+=q.inverseLife*h;if(q.age>=1)continue;
        if(h>0){
          if(prepared.varyingPhysics||!q.acceleration)physics(q);
          for(let j=0;j<3;j++)q.position[j]+=q.velocity[j]*h;
          for(let j=0;j<3;j++)q.velocity[j]+=q.acceleration[j]*h;
          q.velocity[2]-=q.gravity*h;const damping=1-Math.max(0,Math.min(1,q.friction*h));for(let j=0;j<3;j++)q.velocity[j]*=damping;
        }
        if(wrap)MapEffects.wrapToTile(q.position,box);pool.live[alive++]=q;
      }
      pool.live.length=alive;
    }
    // Persistent pools per weather system. Native updates use the frame delta;
    // updates here are split into steps of at most 1/60 s. After a seek (time
    // moved backwards or further than one lifespan) the pool restarts at most
    // one lifespan earlier (film time 0 = effect creation) and is warmed up with
    // the current camera box and effect weight, which is an approximation of the
    // unrecorded history; per-flake positions are statistical either way.
    advanceWeather(camera,time,effectWeights,film){
      const pools=this.weatherPools??=new Map(),result=[];
      this.data.weather.forEach((e,index)=>{
        const prepared=this.weatherEmitter(index,e);if(prepared.reason){result[index]={reason:prepared.reason};return;}
        const box=this.weatherBox(camera,e.lodIn,e.lodOut);if(!box){result[index]={reason:'perspective camera required for the weather tile box'};return;}
        const weight=effectWeights[e.setting]??0;let pool=pools.get(index);
        if(!pool||!(time>=pool.time)||time-pool.time>prepared.lifeBound){pool={time:film?Math.max(0,time-prepared.lifeBound):time-prepared.lifeBound,live:[],carry:0,index:0,systemInputs:MapEffects.weatherInputs(prepared.seed,prepared.seed)};pools.set(index,pool);}
        // One camera box per call: motion never depends on position, so with a
        // fixed box frac(frac(x)+d) = frac(x+d) and wrapping after the last
        // sub-step equals wrapping after every sub-step.
        const span=time-pool.time,steps=Math.max(1,Math.ceil(span*60-1e-6));
        for(let s=1;s<=steps;s++)this.stepWeather(pool,prepared,e,span/steps,pool.time+span*s/steps,weight,box,s===steps);
        pool.time=time;result[index]=pool;
      });
      return result;
    }
    dispose(){clearTimeout(this.timer);this.batches?.clear();if(this.activeBatches)this.activeBatches.length=0;this.weatherPools?.clear();}
  }
  // Program submission owns no map data. Start the unchanged shader sources as
  // soon as the final GL context exists, while immutable source reads proceed.
  // Never reflect a program or check compile/link status until parallel work is
  // complete. The compatibility path without KHR remains explicitly atomic.
  class LocalScenePrograms {
    constructor(gl,{signal,onProgress}={}){
      this.gl=gl;this.signal=signal;this.onProgress=onProgress;this.entries=new Map();this.owners=new Set();this.generation=0;this.startedAt=performance.now();
      this.parallel=gl.getExtension('KHR_parallel_shader_compile');this.canvas=gl.canvas;
      this.invalidate=()=>{this.contextInvalidated=true;this.generation++;this.dispose();};
      this.abort=()=>this.dispose();
      this.canvas?.addEventListener('webglcontextlost',this.invalidate);this.canvas?.addEventListener('webglcontextrestored',this.invalidate);signal?.addEventListener('abort',this.abort,{once:true});
    }
    assertActive(){if(this.disposed||this.contextInvalidated||this.signal?.aborted||this.gl.isContextLost())throw Error('Local scene preparation cancelled or graphics context invalidated');}
    snapshot(){return {mode:this.parallel?'parallel':'yielded-validation',nonblocking:!!this.parallel,unsupported:this.parallel?null:'KHR_parallel_shader_compile unavailable; shader status validation may block',elapsedMs:performance.now()-this.startedAt,programs:[...this.entries.values()].map(e=>({name:e.name,state:e.state,elapsedMs:e.elapsedMs??performance.now()-e.startedAt,reason:e.reason??null}))};}
    publish(){this.onProgress?.(this.snapshot());}
    submit(vs,fs,name='program-'+this.entries.size){
      this.assertActive();for(const entry of this.entries.values())if(entry.vs===vs&&entry.fs===fs)return entry.program;
      const gl=this.gl,p=gl.createProgram();if(!p)throw Error('Local scene program allocation unavailable');
      const entry={program:p,name,vs,fs,shaders:[],state:'linking',startedAt:performance.now(),generation:this.generation};this.entries.set(p,entry);
      try{for(const[type,source]of[[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fs]]){const s=gl.createShader(type);if(!s)throw Error('Local scene shader allocation unavailable');entry.shaders.push(s);gl.shaderSource(s,source);gl.compileShader(s);gl.attachShader(p,s);}gl.linkProgram(p);}
      catch(error){entry.state='error';entry.reason=error.message;this.release(entry);throw error;}
      // Without KHR, let the caller choose the preparation boundary for the
      // potentially blocking status checks instead of interrupting source I/O.
      if(this.parallel)this.completion(entry);
      this.publish();return p;
    }
    completion(entry){
      if(entry.promise)return entry.promise;
      const check=()=>{this.assertActive();if(entry.generation!==this.generation)throw Error('Local scene shader generation cancelled');};
      entry.promise=(async()=>{
        const gl=this.gl;try{
          await new Promise(resolve=>setTimeout(resolve,0));check();
          if(this.parallel)while(!gl.getProgramParameter(entry.program,this.parallel.COMPLETION_STATUS_KHR)){await new Promise(resolve=>setTimeout(resolve,10));check();}
          check();
          for(const shader of entry.shaders)if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader)||'Local scene shader compilation failed');
          if(!gl.getProgramParameter(entry.program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(entry.program)||'Local scene program linking failed');
          check();entry.state='ready';entry.elapsedMs=performance.now()-entry.startedAt;this.publish();return entry.program;
        }catch(error){entry.state=this.disposed||this.contextInvalidated||this.signal?.aborted?'cancelled':'error';entry.reason=error.message;entry.elapsedMs=performance.now()-entry.startedAt;this.release(entry);this.publish();throw error;}
        finally{this.releaseShaders(entry);}
      })();
      // Source conversion can fail or take longer than compilation. Keep the
      // failure for prepare(), with no unhandled rejection during that overlap.
      entry.promise.catch(()=>{});return entry.promise;
    }
    prepare(programs){this.assertActive();return Promise.all(programs.filter(Boolean).map(p=>{const entry=this.entries.get(p);if(!entry)throw Error('Local scene program ownership mismatch');return this.completion(entry);})).then(()=>{this.assertActive();return this;});}
    requireReady(program){this.assertActive();const entry=this.entries.get(program);if(entry?.state!=='ready')throw Error(entry?.reason||'Prepared local scene shaders required before rendering');return program;}
    releaseShaders(entry){if(!this.contextInvalidated&&!this.gl.isContextLost())for(const shader of entry.shaders)this.gl.deleteShader(shader);entry.shaders=[];}
    release(entry){this.releaseShaders(entry);if(!entry.released&&!this.contextInvalidated&&!this.gl.isContextLost())this.gl.deleteProgram(entry.program);entry.released=true;}
    dispose(){if(this.disposed)return;this.disposed=true;this.generation++;this.canvas?.removeEventListener('webglcontextlost',this.invalidate);this.canvas?.removeEventListener('webglcontextrestored',this.invalidate);this.signal?.removeEventListener('abort',this.abort);for(const entry of this.entries.values()){if(entry.state==='linking')entry.state='cancelled';this.release(entry);}for(const scene of [...this.owners])scene.dispose();this.owners.clear();}
  }
  class LocalScene {
    // Authored render_method option values this renderer evaluates, per group and
    // category: each listed value has its H3EK pixel function ported below (or, for
    // the categories noted, is provably not read by the entry point that draws it).
    // materialCoverage() reports every other value; the sky draw list and the
    // world-coverage scan (desktop/tools/report-world-coverage.cjs) share it.
    static NATIVE_OPTIONS={
      rmsh:{
        albedo:['default','constant_color','two_detail','two_detail_overlay','two_detail_black_point','detail_blend','three_detail_blend','color_mask','chameleon','chameleon_albedo_masked'],
        bump_mapping:['off','standard','detail','detail_masked'],alpha_test:['none','simple'],
        specular_mask:['no_specular_mask','specular_mask_from_diffuse','specular_mask_from_texture'],
        // foliage_material_fx.hlsl_include is diffuse_only_fx with no other term:
        // diffuse*prt + simple lights, no specular, envmap area 0.282*SH0, multiplier 1.
        material_model:['diffuse_only','foliage','two_lobe_phong','single_lobe_phong','glass','cook_torrance','cook_torrance_rim_fresnel','none'],
        environment_mapping:['none','dynamic','per_pixel'],
        self_illumination:['off','simple','simple_with_alpha_mask','3_channel_self_illum','plasma','from_diffuse','illum_detail','self_illum_times_diffuse'],
        blend_mode:['opaque','additive','alpha_blend','pre_multiplied_alpha'],parallax:['off','simple','interpolated'],
        misc:['first_person_never','first_person_sometimes','first_person_always'],distortion:['off'],soft_fade:['off'],misc_attr_animation:['off']},
      rmhg:{
        albedo:['default','constant_color','two_detail','two_detail_overlay','two_detail_black_point','detail_blend'],
        self_illumination:['off','simple','3_channel_self_illum','plasma','from_diffuse','illum_detail','self_illum_times_diffuse','multilayer_additive','scope_blur'],
        blend_mode:['opaque','additive','alpha_blend'],misc:['first_person_never','first_person_sometimes','first_person_always'],
        warp:['none','from_texture'],overlay:['none','additive','additive_detail','multiply','multiply_and_additive_detail'],edge_fade:['none','simple'],distortion:['off'],soft_fade:['off','on']},
      rmtr:{
        blending:['morph','dynamic_morph'],environment_map:['none','dynamic','per_pixel'],
        material_0:['diffuse_only','diffuse_plus_specular','off'],material_1:['diffuse_only','diffuse_plus_specular','off'],material_2:['diffuse_only','diffuse_plus_specular','off'],
        // DETAIL_BUMP_ENABLED (terrain_fx: ACTIVE_MATERIAL_COUNT < 4) is terrainDetailBump.
        material_3:['off','diffuse_only_(four_material_shaders_disable_detail_bump)','diffuse_plus_specular_(four_material_shaders_disable_detail_bump)']},
      // foliage_fx: calc_albedo_default_ps, calc_alpha_test_on_ps (DX11 clip at 0.5) and
      // static_common_ps vertex lighting (nativeFoliage).
      rmfl:{albedo:['default'],alpha_test:['none','simple'],material_model:['default']}
    };
    // The sky is drawn through static_per_vertex_color (entry_points_fx): vertex
    // colour * albedo + self-illumination. It reads no material model, bump,
    // specular mask or environment map, and calls neither calc_parallax_ps (halogram warp)
    // nor APPLY_OVERLAYS, so those categories never gate a sky.
    static SKY_IGNORED_CATEGORIES=new Set(['material_model','bump_mapping','specular_mask','environment_mapping','warp','overlay']);
    static materialCoverage(material,{sky=false}={}){
      if(!material||material.decoratorSet!==undefined)return [];
      const n=material.nativeParameters,issues=[];
      if(!n)return [{category:'material',value:null,reason:'no native render_method parameters exported'}];
      if(n.unsupported)return [{category:'material',value:n.sourceGroup,reason:n.unsupported}];
      const table=LocalScene.NATIVE_OPTIONS[n.sourceGroup];
      if(!table)return [{category:'group',value:n.sourceGroup,reason:'render_method group has no renderer path'}];
      const flags=new Map((n.booleans||[]).map(b=>[b.name,b.value])),options=new Map((n.categories||[]).map(c=>[c.name,c.value]));
      // foliage_fx tree_animation_special_local_to_view displaces vertices by the
      // g_tree_animation_coeff extern, whose engine source is not traced yet.
      if(n.sourceGroup==='rmfl'&&(n.arguments||[]).some(a=>a.name==='animation_amplitude_horizontal'&&a.value[0]!==0))issues.push({category:'vertex_animation',value:'tree_animation',reason:'g_tree_animation_coeff extern untraced; wind displacement not applied',partial:true});
      for(const {name,value}of n.categories||[]){
        if(sky&&LocalScene.SKY_IGNORED_CATEGORIES.has(name))continue;
        const supported=table[name];
        if(!supported){issues.push({category:name,value,reason:'category has no renderer path'});continue;}
        if(!supported.includes(value)){issues.push({category:name,value,reason:'option value has no renderer path'});continue;}
        // detail_map3 shares the noiseA sampler: free on the sky, or when the material
        // model and specular mask do not claim it (as two_detail_overlay).
        if(name==='albedo'&&value==='three_detail_blend'&&(!material.detail2Map||!material.detail3Map||options.get('self_illumination')==='plasma'||!sky&&!(['diffuse_only','foliage','two_lobe_phong','single_lobe_phong','none'].includes(options.get('material_model'))&&['no_specular_mask','specular_mask_from_diffuse'].includes(options.get('specular_mask')))))issues.push({category:name,value,reason:material.detail3Map?'noiseA sampler claimed by the material model or specular mask':'detail_map3 not exported'});
        if(n.sourceGroup==='rmhg'&&name==='overlay'&&value!=='none'&&!sky&&!LocalScene.halogramOverlayMode(material,options))issues.push({category:name,value,reason:'overlay maps not exported or overlay_multiply_map sampler shared'});
        if(n.sourceGroup==='rmhg'&&name==='warp'&&value==='from_texture'&&!sky&&!material.warpMap)issues.push({category:name,value,reason:'warp_map not exported'});
        if(n.sourceGroup==='rmtr'&&name==='environment_map'&&value==='per_pixel'&&!material.terrain?.environmentCube)issues.push({category:name,value,reason:'terrain cube not exported: '+(material.terrain?.unsupportedMaps?.find(m=>m.name==='environment_map')?.reason??'scene predates the terrain cube export')});
        // World parallax needs its height map and a free sampler unit. A transparent
        // sky (static_per_vertex_color albedo, no parallax) keeps its existing route; an
        // opaque sky's albedo pass takes the world parallax path.
        if(name==='parallax'&&value!=='off'&&!(sky&&material.alphaMode!=='opaque')){
          if(!material.heightMap)issues.push({category:name,value,reason:'height map not exported'});
          else if(LocalScene.parallaxHeightUnit(material,options)<0)issues.push({category:name,value,reason:'no sampler unit free for the height map'});
        }
        // Halogram soft fade: only the sky Fresnel term is evaluated; soft Z needs
        // scene depth. A sky keeps drawing without it (partial, not blocking).
        if(n.sourceGroup==='rmhg'&&name==='soft_fade'&&value==='on'&&!(sky&&flags.get('use_soft_fresnel')&&!flags.get('use_soft_z')))issues.push({category:name,value,reason:sky&&flags.get('use_soft_fresnel')?'soft Z term not evaluated':'soft fade is evaluated for sky Fresnel only',partial:sky&&flags.get('use_soft_fresnel')});
      }
      return issues;
    }
    // Sky materials draw only without a blocking coverage issue (as the
    // extractor's former whitelist did); partial issues keep drawing.
    static skyMaterialDrawable(material){return LocalScene.materialCoverage(material,{sky:true}).every(issue=>issue.partial);}
    static authoredWeatherCount(scene){
      const weather=scene?.effects?.weather;
      if(weather===undefined)return null;
      if(!Array.isArray(weather))throw Error('Invalid authored weather collection');
      return weather.length;
    }
    // Fragment uniforms written only by the material evaluator (bindOpacity,
    // bindTerrain, evaluateSurfaceMaterial, evaluateNativeMaterial). They live
    // in one std140 block so a material bind is one buffer bind instead of a
    // uniform call per value. Samplers, frame inputs (emissionScale, atmosphere)
    // and uniforms the vertex stage also declares (nativeFoliage) stay plain.
    // So do vectors the shader indexes dynamically (terrainActive[layer]):
    // ANGLE's D3D11 translator emits its dyn_index helper twice for a block
    // member, the draw-time pixel shader recompile fails (X3003) and the
    // context is lost.
    // A plain-GL write to a member's block location throws, so a writer outside
    // the evaluator cannot be dropped silently. HaloPrototype.materialUniformBlock=false
    // compiles the original declarations (read when the program is prepared).
    static materialBlockMembers=new Set(('opacityTile alphaCutoff baseTile normalTile emissiveTile nativeTerrain terrainSampleCount terrainArraySize terrainDynamic terrainTransfer terrainDynamicMaterial terrainTransition terrainTint terrainMipBias terrainDetailBump terrainBlend '+
      'diffuseCoefficient baseGamma emissiveGamma hasNormal hasEmissive nativeSkyParallax parallaxMode parallaxHeightUnit heightTransform heightScale nativeNormalDetail nativeNormalDetailMasked normalDetailMaskFromEmissive invertNormalDetailMask normalDetailTransform normalDetailMaskTransform normalOffset normalDetailCoefficient '+
      'nativeChameleon nativeChameleonMasked chameleonColor0 baseMaskedTransform chameleonMaskTransform albedoMaskedColor detailAlbedoMode detail2Transform detail2Gamma detailOverlayTransform detailOverlayGamma nativeColorMask colorMaskTransform albedoTint2 albedoTint3 neutralGray '+
      'nativeSinglePhong phongOrder3 phongRoughness phongSingleTint nativeGlass premultipliedMaterial glassParameters glassScale nativePhong nativeAlbedo noDynamicLights albedoTint detailTransform baseOffset detailGamma baseMaskedGamma nativeGbuffer diagnosticOutput nativeTangentFrame stableNormalFrame '+
      'nativeEnvironment environmentPerPixel environmentBlend environmentTint environmentScale nativeTimesDiffuse nativeMultilayer halogramLayers halogramDepthDarken nativeHalogram halogramEdgeFade edgeFadeCenter edgeFadeEdge edgeFadePower halogramSoftFresnelPower '+
      'emissionAlphaMask authoredDetailEmission emissionDetailTransform emissiveDetailGamma authoredEmission emissionTint emissionTransform nativeThreeChannel illumChannelA illumChannelB illumChannelC nativeScopeBlur illumHeatColor skyFromDiffuse alphaBlendMaterial '+
      'nativePlasma materialUnlit constantAlbedo additiveMaterial nativeCook cookEnvFresnel cookEnvironmentFresnel cookRim cookUseTexture cookTintAlbedo cookParameters cookAnalyticScale cookFresnel cookTint cookMaterialTransform specularTransform specularMaskMode '+
      'cookAreaEnabled cookAreaParameters cookRimColor cookRimAlbedoBlend noiseATransform noiseBTransform plasmaMaskTransform plasmaMedium plasmaWide plasmaSharp plasmaThinness phongPower phongScale phongNormalTint phongGlancingTint '+
      'overlayMode overlayTint overlayTransform overlayDetailTransform overlayMultiplyTransform overlayGammas warpAmount').split(' '));
    static materialBlockSource(fs){
      if(globalThis.HaloPrototype?.materialUniformBlock===false||!fs.startsWith(H))return fs;
      const members=[],body=fs.slice(H.length).replace(/\buniform\s+(float|int|bool|vec[234]|ivec[234]|bvec[234])\s+(\w+(?:\s*,\s*\w+)*)\s*;/g,(declaration,type,list)=>{
        const names=list.split(',').map(name=>name.trim()),kept=names.filter(name=>!LocalScene.materialBlockMembers.has(name));
        if(kept.length===names.length)return declaration;
        for(const name of names)if(!kept.includes(name))members.push(type+' '+name+';');
        return kept.length?'uniform '+type+' '+kept.join(',')+';':'';
      });
      return members.length?H+'layout(std140) uniform NativeMaterialBlock{'+members.join('')+'};\n'+body:fs;
    }
    static submitSurface(program){return program(H+`
layout(location=0)in vec3 position;layout(location=1)in vec3 normal;layout(location=2)in vec2 uv;
uniform mat3 view;uniform vec3 center;uniform vec2 scale;uniform bool perspective;uniform float distance;uniform float tanHalfFov;uniform float aspect;uniform vec2 depthRange;
uniform bool nativeProjection;uniform mat4 nativeViewProjection;
layout(location=3)in vec3 lightUVRoute;layout(location=4)in vec3 sh0;layout(location=5)in vec3 sh1;layout(location=6)in vec3 sh2;layout(location=7)in vec3 sh3;layout(location=8)in vec3 intensity;
out vec3 LM;out vec3 C0;out vec3 C1;out vec3 C2;out vec3 C3;out vec3 DI;
layout(location=9)in vec3 tangent;layout(location=10)in vec3 binormal;out vec3 T;out vec3 B;
out vec3 P;out vec3 N;out vec2 vertexUV;
uniform vec3 eyePosition;uniform vec4 atmosphere[7];out vec3 extinction;out vec3 inscatter;
${globalThis.Halo3Decorators?.VS_DECLARATIONS??'out float decoratorFade;out float decoratorShade;bool h3DecoratorVertex(inout vec3 w,inout vec3 n,inout vec3 l){decoratorFade=1.;decoratorShade=1.;return true;}'}
// BEGIN NATIVE ATMOSPHERE
void nativeScattering(vec3 eye,vec3 point,out vec3 ext,out vec3 scatter){
 ext=vec3(1.);scatter=vec3(0.);if(atmosphere[1].w<0.)return;
 vec3 delta=eye-point;float distanceToPoint=length(delta),cosTheta=-dot(delta/distanceToPoint,atmosphere[0].xyz);
 float dist=min(max(distanceToPoint+atmosphere[0].w,0.),atmosphere[1].w);
 float h0=max(eye.z-atmosphere[3].w,0.),h1=max(point.z-atmosphere[3].w,0.),diff=h0-h1;
 vec2 heights=vec2(atmosphere[4].w,atmosphere[5].w),density;
 if(diff*diff>.001)density=-(exp2(-h0*1.4426950408889634/heights)-exp2(-h1*1.4426950408889634/heights))*dist*heights/diff;
 else density=exp2(-h0*1.4426950408889634/heights)*dist;
 ext=exp2(-(atmosphere[2].xyz*density.y+atmosphere[3].xyz*density.x));
 vec3 phase=atmosphere[4].xyz*(1.+cosTheta*cosTheta)+atmosphere[5].xyz*pow(atmosphere[2].w-atmosphere[6].x*cosTheta,-1.5);
 scatter=atmosphere[1].xyz*phase*(1.-ext);
}
// END NATIVE ATMOSPHERE
// rmfl foliage (H3EK foliage_fx.hlsl_include): lighting is evaluated per vertex with
// the vertex normal (static_per_vertex_vs: ravi_order_2_with_dominant_light over the
// vertex SH; static_sh_vs: ravi_order_3 over the probe) and only multiplies albedo in
// static_common_ps: no bump, simple lights, specular or diffuse coefficient. Same
// coefficient conventions as the fragment sourceDiffuse paths.
uniform bool nativeFoliage;uniform bool singleProbeEnabled;uniform vec4 singleProbeLighting[10];out vec3 foliageLighting;
vec3 foliageVertexLight(vec3 n,vec3 c0,vec3 c1,vec3 c2,vec3 c3,vec3 intensity){
 if(singleProbeEnabled){vec3 a=n.xyz*n.yzx;vec4 b=vec4(n*n,1./3.);vec3 linear=vec3(dot(n,singleProbeLighting[1].xyz),dot(n,singleProbeLighting[2].xyz),dot(n,singleProbeLighting[3].xyz)),quadA=vec3(dot(a,singleProbeLighting[4].xyz),dot(a,singleProbeLighting[5].xyz),dot(a,singleProbeLighting[6].xyz)),quadB=vec3(dot(b,singleProbeLighting[7]),dot(b,singleProbeLighting[8]),dot(b,singleProbeLighting[9]));
  return max(vec3(0.),(.886227*singleProbeLighting[0].rgb-1.023328*linear-.858086*quadA-.429043*quadB)/3.1415926535);}
 vec3 luma=vec3(.212656,.715158,.0721856),direction=vec3(-dot(c3,luma),-dot(c1,luma),dot(c2,luma));direction=length(direction)>1e-8?normalize(direction):vec3(0.);
 vec3 linear=c3*n.x+c1*n.y-c2*n.z+.4886025*dot(n,direction)*intensity;c0-=.2820948*intensity;
 return max(vec3(0.),(.886227*c0-1.023328*linear)/3.1415926535+max(dot(direction,n),0.)*intensity*.281);
}
void main(){vec3 h3Position=position,h3Normal=normal,h3Light=sh0;bool h3Visible=h3DecoratorVertex(h3Position,h3Normal,h3Light);foliageLighting=nativeFoliage&&lightUVRoute.z>1.5&&lightUVRoute.z<2.5||nativeFoliage&&singleProbeEnabled?foliageVertexLight(h3Normal,h3Light,sh1,sh2,sh3,intensity):vec3(0.);vec3 q=view*(h3Position-center);if(nativeProjection){vec4 clip=nativeViewProjection*vec4(h3Position,1.);gl_Position=vec4(clip.xy,clip.z*2.-clip.w,clip.w);}else if(perspective){float n=depthRange.x,f=depthRange.y,d=distance-q.z;gl_Position=vec4(q.x/(tanHalfFov*aspect),q.y/tanHalfFov,(f+n)/(f-n)*d-2.*f*n/(f-n),d);}else gl_Position=vec4(q.xy*scale,clamp(-q.z/1500.,-.99,.99),1.);P=h3Position;N=h3Normal;T=tangent;B=binormal;vertexUV=uv;LM=lightUVRoute;C0=h3Light;C1=sh1;C2=sh2;C3=sh3;DI=intensity;nativeScattering(eyePosition,h3Position,extinction,inscatter);if(!h3Visible)gl_Position=vec4(0.);}`,H+`
in vec3 T;in vec3 B;uniform bool nativeTangentFrame;in vec3 P;in vec3 N;in vec2 vertexUV;vec2 UV;layout(location=0)out vec4 color;layout(location=1)out vec4 hdrColor;uniform bool nativeSceneOutput;uniform bool nativeGeometryOutput;uniform float nativeHdrScale;
in vec3 LM;in vec3 C0;in vec3 C1;in vec3 C2;in vec3 C3;in vec3 DI;
in vec3 extinction;in vec3 inscatter;in vec3 foliageLighting;uniform bool nativeFoliage;
${globalThis.Halo3Decorators?.FS_DECLARATIONS??'in float decoratorFade;in float decoratorShade;float h3DecoratorContrast(){return 1.;}'}
uniform highp sampler2DArray lightCoefficients;uniform highp sampler2DArray lightIntensity;
uniform bool bakedLighting;uniform vec4 lightRanges;uniform float intensityRange;uniform float exposure;uniform float displayGamma;uniform bool meterPass;
vec3 decodeLight(vec4 a,vec4 b,float range){return ((a.rgb+b.rgb)*2.-2.)*(a.a*b.a*range);}
uniform bool nativePhong,nativeSinglePhong,phongOrder3;uniform float phongRoughness;uniform vec3 phongSingleTint;uniform vec3 eyePosition;uniform vec4 phongPower;uniform vec4 phongScale;uniform vec3 phongNormalTint;uniform vec3 phongGlancingTint;
uniform bool nativeGbuffer;uniform bool stableNormalFrame;uniform int diagnosticOutput;
uniform bool nativeEnvironment;uniform samplerCube environment0;uniform samplerCube environment1;uniform vec3 environmentBlend;uniform vec3 environmentTint;uniform vec2 environmentScale;
// environment_mapping_fx: per_pixel samples the material's own cube with implicit LOD
// (sampleCUBE) and returns rgb*a; dynamic samples both spatial cubes at the computed
// LOD and returns their rgb*a*256 blended by dynamic_environment_blend.
uniform bool environmentPerPixel;
vec3 nativeEnvironmentSample(vec3 d,float lod){if(environmentPerPixel){vec4 e=texture(environment0,d);return e.rgb*e.a;}vec4 e0=textureLod(environment0,d,lod),e1=textureLod(environment1,d,lod);return (e0.rgb*e0.a*environmentBlend+e1.rgb*e1.a*(1.-environmentBlend))*256.;}
vec3 srgbDecode(vec3 c){return mix(pow((c+.055)/1.055,vec3(2.4)),c/12.92,lessThanEqual(c,vec3(.04045)));}
vec3 srgbEncode(vec3 c){return mix(1.055*pow(max(c,vec3(0.)),vec3(1./2.4))-.055,c*12.92,lessThanEqual(c,vec3(.0031308)));}
uniform sampler2D noiseAMap;uniform sampler2D noiseBMap;
uniform bool cookEnvFresnel;uniform vec3 cookEnvironmentFresnel;uniform bool cookAreaEnabled;uniform vec4 cookAreaParameters;uniform vec3 cookRimColor;uniform float cookRimAlbedoBlend;
uniform float diffuseCoefficient;
uniform bool nativeGlass;uniform bool premultipliedMaterial;uniform vec4 glassParameters;uniform vec3 glassScale;
// BEGIN NATIVE COOK AREA
void cookArea(vec3 n,vec3 v,vec3 c0,vec3 c1,vec3 c2,vec3 c3,float rough,float rdotl,float power,out vec3 spec,out vec3 schlick){
 vec3 projected=v-dot(v,n)*n;float len=length(projected);vec3 x=len>0.?projected/len:vec3(0.);
 vec2 lookup=vec2(pow(max(dot(v,x),0.),power)+.5/32.,max(rough,.05));
 vec3 c=texture(noiseAMap,lookup).xyz,d=texture(noiseBMap,lookup).xyz;
 vec3 z=-(n.x*c3+n.y*c1-n.z*c2)*rdotl,t=(x.x*c3+x.y*c1-x.z*c2)*rdotl;
 spec=c.x*c0+c.y*z+c.z*t;schlick=(d.x*c0+d.y*z+d.z*t)*.01;
}
// END NATIVE COOK AREA
// BEGIN NATIVE COOK ANALYTIC
uniform bool nativeCook;uniform bool cookRim;uniform bool cookUseTexture;uniform bool cookTintAlbedo;
uniform highp sampler2DArray materialArray;uniform vec2 terrainArraySize;uniform vec4 cookMaterialTransform;uniform vec4 cookParameters;
uniform vec3 cookFresnel;uniform vec3 cookTint;uniform vec2 cookAnalyticScale;
uniform vec4 specularTransform;uniform int specularMaskMode;
vec3 cookAnalytic(vec3 n,vec3 v,vec3 l,vec3 intensity,vec3 f0,float rough,float vertexNL){
 float nl=dot(n,l),nv=dot(n,v),minimum=min(nl,nv);if(minimum<=0.)return vec3(.00001);
 vec3 h=normalize(v+l);float nh=dot(n,h),vh=dot(v,h),geometry=2.*nh*minimum/(clamp(vh,0.,1.)+.00001);
 vec3 root=sqrt(min(f0,vec3(.999))),eta=(1.+root)/(1.-root),g=sqrt(eta*eta+vh*vh-1.),plus=g+vh,minus=g-vh,ratio=(vh*plus-1.)/(vh*minus+1.);
 vec3 fresnel=.5*(minus*minus/(plus*plus+.00001))*(1.+ratio*ratio);
 float m=max(rough,.05);m*=m;float cos2=nh*nh,distribution=exp((cos2-1.)/(m*cos2))/(m*cos2*cos2+.00001);
 return min(distribution*clamp(geometry,0.,1.)/(3.14159265*nv+.00001)*fresnel,vec3(vertexNL+1.))*intensity;
}
// END NATIVE COOK ANALYTIC
// H3EK simple_lights_fx calc_simple_lights_analytical over the per-view GPU light list (five vec4 per
// light, slice/native-dynamic-lights.js; HaloPrototype.dynamicLights=false disables). safe_pow(x,0)=1 (DX11).
uniform vec4 simpleLights[40];uniform int simpleLightCount;uniform bool noDynamicLights;
void nativeSimpleLightTerms(vec3 p,vec3 n,vec3 r,float power,out vec3 diffuse,out vec3 specular){
 diffuse=vec3(0.);specular=vec3(0.);
 for(int i=0;i<8;i++){if(i>=simpleLightCount)break;
  vec4 a=simpleLights[i*5],b=simpleLights[i*5+1],c=simpleLights[i*5+2],f=simpleLights[i*5+3];
  vec3 l=a.xyz-p;float d2=dot(l,l);if(d2>=simpleLights[i*5+4].x)continue;l*=inversesqrt(d2);
  vec2 fall=max(vec2(.0001),vec2(1./(a.w+d2),dot(l,b.xyz))*f.xy+f.zw);fall.y=pow(fall.y,c.w)+b.w;
  vec3 radiance=c.xyz*(clamp(fall.x,0.,1.)*clamp(fall.y,0.,1.));
  diffuse+=radiance*max(.05,dot(n,l));specular+=radiance*(power==0.?1.:pow(max(0.,dot(l,r)),power));
 }
 specular*=power;
}
// Authored static_sh entry point: H3EK ravi_order_3 and the native 298cc4
// register packing. Full quadratic bands must not be discarded as SH4.
uniform bool singleProbeEnabled;uniform vec4 singleProbeLighting[10];uniform vec3 singleProbeDirection,singleProbeIntensity;
vec3 probeLinear(vec3 n){return vec3(dot(n,singleProbeLighting[1].xyz),dot(n,singleProbeLighting[2].xyz),dot(n,singleProbeLighting[3].xyz));}
vec3 probeQuadraticA(vec3 n){vec3 a=n.xyz*n.yzx;return vec3(dot(a,singleProbeLighting[4].xyz),dot(a,singleProbeLighting[5].xyz),dot(a,singleProbeLighting[6].xyz));}
vec3 probeQuadraticB(vec3 n){vec4 b=vec4(n*n,1./3.);return vec3(dot(b,singleProbeLighting[7]),dot(b,singleProbeLighting[8]),dot(b,singleProbeLighting[9]));}
// Authored rmtr samplers retain exact texels and original dimensions at every mip.
// Reuse the mutually exclusive Cook/plasma material sampler (16 total units).
uniform bool nativeTerrain;uniform bool terrainDynamic;uniform bool terrainTransfer;uniform int terrainSampleCount;
uniform vec4 terrainActive;uniform vec4 terrainDynamicMaterial;uniform vec2 terrainTransition;
uniform float terrainTint;uniform float terrainMipBias;uniform int terrainBlend;uniform bool terrainDetailBump;
uniform vec4 terrainTransform[17];uniform vec4 terrainImage[17];uniform vec4 terrainAddress[17];
uniform ivec4 terrainLayers[4];uniform vec4 terrainLighting[4];uniform vec4 terrainSpecular[4];uniform vec4 terrainSpecTint[4];
float terrainDiffuseValue;vec4 terrainNormalAlbedoValue;vec3 terrainSpecScaleValue;float terrainSpecPowerValue;float terrainFresnelValue;
int terrainCoord(int value,int size,int mode){
 if(mode==1)return clamp(value,0,size-1);
 if(mode==2){int q=((value%(size*2))+size*2)%(size*2);return q<size?q:size*2-q-1;}
 if(mode==4||mode==5)return clamp(value<0?-value-1:value,0,size-1);
 return ((value%size)+size)%size;
}
vec4 terrainFetch(int id,ivec2 texel,int level){
 ivec2 size=max(ivec2(1),ivec2(terrainImage[id].yz)>>level),mode=ivec2(terrainAddress[id].xy);
 if((mode.x==3&&(texel.x<0||texel.x>=size.x))||(mode.y==3&&(texel.y<0||texel.y>=size.y)))return vec4(0.);
 texel=ivec2(terrainCoord(texel.x,size.x,mode.x),terrainCoord(texel.y,size.y,mode.y));
 bool decoded=terrainTransfer&&terrainAddress[id].w>0.;
 vec4 value=texelFetch(materialArray,ivec3(texel,decoded?int(terrainAddress[id].w)-1:int(terrainImage[id].x)),level);
 if(terrainImage[id].w!=1.&&!decoded)value.rgb=terrainTransfer?srgbDecode(value.rgb):pow(value.rgb,vec3(terrainImage[id].w));
 return value;
}
vec4 terrainBilinear(int id,vec2 uv,int level){
 vec2 size=vec2(max(ivec2(1),ivec2(terrainImage[id].yz)>>level)),q=uv*size-.5;ivec2 p=ivec2(floor(q));vec2 f=fract(q);
 return mix(mix(terrainFetch(id,p,level),terrainFetch(id,p+ivec2(1,0),level),f.x),mix(terrainFetch(id,p+ivec2(0,1),level),terrainFetch(id,p+ivec2(1),level),f.x),f.y);
}
vec4 terrainTrilinear(int id,vec2 uv,float lod){int level=int(floor(lod));int maximum=int(floor(log2(max(terrainImage[id].y,terrainImage[id].z))));return mix(terrainBilinear(id,uv,level),terrainBilinear(id,uv,min(level+1,maximum)),fract(lod));}
vec4 terrainRead(int id,vec2 uvDx,vec2 uvDy){
 if(id<0)return vec4(0.);
 vec4 transform=terrainTransform[id];vec2 q=UV*transform.xy+transform.zw,size=terrainImage[id].yz,dx=uvDx*transform.xy,dy=uvDy*transform.xy;
 // Halo 3's terrain shader uses sample_b. Power-of-two layers tiled across
 // the packed array can use the GPU's own anisotropic mip selection as well.
 if((terrainImage[id].w==1.||(terrainTransfer&&terrainAddress[id].w>0.))&&terrainAddress[id].z==4.&&terrainAddress[id].x==0.&&terrainAddress[id].y==0.&&mod(terrainArraySize.x,size.x)==0.&&mod(terrainArraySize.y,size.y)==0.){
  vec2 ratio=size/terrainArraySize;
  return textureGrad(materialArray,vec3(fract(q)*ratio,terrainTransfer&&terrainAddress[id].w>0.?terrainAddress[id].w-1.:terrainImage[id].x),dx*ratio*exp2(terrainMipBias),dy*ratio*exp2(terrainMipBias));
 }
 // The singular values of the screen-to-texel Jacobian give the actual major
 // and minor footprint axes. max(length(dx),length(dy)) changes with camera
 // rotation and can underselect the mip by half a level.
 vec2 tx=dx*size,ty=dy*size;
 float a=dot(tx,tx),b=dot(tx,ty),c=dot(ty,ty),discriminant=sqrt(max((a-c)*(a-c)+4.*b*b,0.));
 float majorSquared=max(.5*(a+c+discriminant),0.),minorSquared=max(.5*(a+c-discriminant),0.);
 float major=sqrt(majorSquared),minor=sqrt(minorSquared),maximum=floor(log2(max(size.x,size.y))),samplingMode=terrainAddress[id].z;
 float lod=clamp(log2(max(major,1e-8))+terrainMipBias,0.,maximum);
 if(samplingMode==0.&&terrainAddress[id].x==0.&&terrainAddress[id].y==0.&&(terrainImage[id].w==1.||(terrainTransfer&&terrainAddress[id].w>0.))&&mod(terrainArraySize.x,size.x)==0.&&mod(terrainArraySize.y,size.y)==0.){
  vec2 ratio=size/terrainArraySize;
  return textureLod(materialArray,vec3(fract(q)*ratio,terrainTransfer&&terrainAddress[id].w>0.?terrainAddress[id].w-1.:terrainImage[id].x),lod);
 }
 if(samplingMode==1.)return terrainBilinear(id,q,0);
 if(samplingMode>=2.){
  float limit=exp2(min(samplingMode-1.,4.)),count=clamp(ceil(major/max(minor,1.)),1.,limit);
  vec2 screenAxis=abs(b)>1e-6*max(a,c)?normalize(vec2(b,majorSquared-a)):(a>=c?vec2(1.,0.):vec2(0.,1.));
  vec2 stepUV=dx*screenAxis.x+dy*screenAxis.y;
  lod=clamp(log2(max(max(minor,major/count),1e-8))+terrainMipBias,0.,maximum);vec4 result=vec4(0.);
  for(int i=0;i<16;i++){if(float(i)>=count)break;result+=terrainTrilinear(id,q+stepUV*((float(i)+.5)/count-.5),lod);}return result/count;
 }
 return terrainTrilinear(id,q,lod);
}
vec3 terrainColor(vec3 value,int id){return value;}
vec3 terrainBump(vec4 value){vec2 xy=value.rg*2.-1.;return vec3(xy,sqrt(max(0.,1.-dot(xy,xy))));}
void terrainSurface(inout vec3 n,out vec3 albedo,out float alpha,vec2 uvDx,vec2 uvDy,vec3 posDx,vec3 posDy){
 // One call site for the authored software sampler prevents the compiler from
 // expanding its anisotropic/trilinear/addressing implementation five times.
 // Uniform bound is always 17; original active-layer and detail-bump gates remain.
 vec4 terrainSamples[17];
 for(int slot=0;slot<terrainSampleCount;slot++){
  int id=terrainBlend;
  if(slot>0){int layer=(slot-1)/4,component=(slot-1)%4;
   if(terrainActive[layer]==0.)continue;
   id=terrainLayers[layer][component];
   // The self-illum terrain permutation can omit the diffuse detail map.
   // White is the identity for both its color multiplier and alpha.
   if(component==1&&id<0){terrainSamples[slot]=vec4(1.);continue;}
   if(component==3&&(!terrainDetailBump||id<0))continue;
  }
  terrainSamples[slot]=terrainRead(id,uvDx,uvDy);
 }
 vec4 weights=terrainSamples[0];
 if(terrainDynamic){float transition=clamp((weights.a-terrainTransition.y)*terrainTransition.x,0.,1.);weights.a=0.;weights=mix(weights,terrainDynamicMaterial,transition);}
 weights=max(weights,vec4(0.))*terrainActive;float total=dot(weights,vec4(1.));
 if(total>0.)weights/=total;else {weights=vec4(0.);for(int i=0;i<4;i++)if(terrainActive[i]>0.){weights[i]=1.;break;}}
 albedo=vec3(0.);alpha=0.;vec3 bump=vec3(0.);terrainDiffuseValue=0.;terrainNormalAlbedoValue=vec4(0.);terrainSpecScaleValue=vec3(0.);terrainSpecPowerValue=.001;terrainFresnelValue=.005;float specWeight=.001;
 for(int i=0;i<4;i++){
  if(terrainActive[i]==0.)continue;
  ivec4 layer=terrainLayers[i];vec4 base=terrainSamples[1+i*4],detail=terrainSamples[2+i*4];
  albedo+=weights[i]*terrainColor(base.rgb,layer.x)*terrainColor(detail.rgb,layer.y)*terrainTint*4.59479;
  alpha+=weights[i]*base.a*detail.a;
  vec3 normal=terrainBump(terrainSamples[3+i*4]);if(terrainDetailBump&&layer.w>=0)normal=normalize(normal+terrainBump(terrainSamples[4+i*4]));
  bump+=normal*weights[i];terrainDiffuseValue+=weights[i]*terrainLighting[i].x;
  if(terrainSpecular[i].w>0.){
   terrainNormalAlbedoValue+=weights[i]*vec4(terrainSpecTint[i].rgb*(1.-terrainSpecTint[i].a),terrainSpecTint[i].a);
   terrainSpecScaleValue+=weights[i]*terrainLighting[i].y*terrainSpecular[i].xyz;
   terrainSpecPowerValue+=weights[i]*terrainLighting[i].z;terrainFresnelValue+=weights[i]*terrainLighting[i].w;specWeight+=weights[i];
  }
 }
 terrainSpecPowerValue/=specWeight;terrainFresnelValue/=specWeight;
 bump=length(bump)>1e-8?normalize(bump):vec3(0.,0.,1.);
 bool authored=nativeTangentFrame&&dot(T,T)>1e-12&&dot(B,B)>1e-12;
 vec3 dp1=posDx,dp2=posDy;vec2 duv1=uvDx,duv2=uvDy;float det=duv1.x*duv2.y-duv1.y*duv2.x;
 vec3 t=dp1*duv2.y-dp2*duv1.y,b=dp2*duv1.x-dp1*duv2.x;
 if(authored)n=normalize(mat3(T,B,N)*bump);
 else if(abs(det)>1e-20&&dot(t,t)>1e-30&&dot(b,b)>1e-30)n=normalize(mat3(normalize(t)*sign(det),normalize(b)*sign(det),n)*bump);
}

vec3 sourceDiffuse(vec3 n,vec3 albedo,float albedoAlpha,float mask,out vec3 specular,out float diffuseMultiplier,out float opacity){vec3 c0=C0,c1=C1,c2=C2,c3=C3,intensity=DI;specular=vec3(0.);diffuseMultiplier=diffuseCoefficient;opacity=albedoAlpha;
if(LM.z>2.5&&LM.z<3.5)return C0*h3DecoratorContrast();
if(LM.z<1.5){c0=decodeLight(texture(lightCoefficients,vec3(LM.xy,0.)),texture(lightCoefficients,vec3(LM.xy,1.)),lightRanges.x);c1=decodeLight(texture(lightCoefficients,vec3(LM.xy,2.)),texture(lightCoefficients,vec3(LM.xy,3.)),lightRanges.y);c2=decodeLight(texture(lightCoefficients,vec3(LM.xy,4.)),texture(lightCoefficients,vec3(LM.xy,5.)),lightRanges.z);c3=decodeLight(texture(lightCoefficients,vec3(LM.xy,6.)),texture(lightCoefficients,vec3(LM.xy,7.)),lightRanges.w);intensity=decodeLight(texture(lightIntensity,vec3(LM.xy,0.)),texture(lightIntensity,vec3(LM.xy,1.)),intensityRange);}
vec3 luma=vec3(.212656,.715158,.0721856),direction=vec3(-dot(c3,luma),-dot(c1,luma),dot(c2,luma));direction=length(direction)>1e-8?normalize(direction):vec3(0.);
if(singleProbeEnabled){c0=singleProbeLighting[0].rgb;c1=vec3(singleProbeLighting[1].y,singleProbeLighting[2].y,singleProbeLighting[3].y);c2=-vec3(singleProbeLighting[1].z,singleProbeLighting[2].z,singleProbeLighting[3].z);c3=vec3(singleProbeLighting[1].x,singleProbeLighting[2].x,singleProbeLighting[3].x);direction=singleProbeDirection;intensity=singleProbeIntensity;}
// GPU simple lights in the material models (two_lobe_phong_fx 343-404, single_lobe_phong_fx 111-133,
// cook_torrance_fx 1084-1170, diffuse_only_fx 72-85): diffuse = (simple + SH) * diffuse coefficient;
// specular power per GET_MATERIAL_SPECULAR_POWER. Terrain and glass simple-light terms are not ported.
vec3 simpleDiffuse=vec3(0.),simpleSpecular=vec3(0.);
if(simpleLightCount>0&&!noDynamicLights&&!nativeTerrain&&!nativeGlass){vec3 v=normalize(eyePosition-P);float power=1.;
 if(nativePhong)power=mix(phongPower.x,phongPower.y,pow(clamp(1.-dot(n,v),0.,1.),phongPower.z));
 else if(nativeCook)power=cookParameters.w==0.?0.:.27291*pow(cookParameters.w,-2.1973);
 else if(nativeSinglePhong)power=phongRoughness==0.?0.:.27291*pow(phongRoughness,-2.1973);
 nativeSimpleLightTerms(P,n,reflect(-v,n),power,simpleDiffuse,simpleSpecular);}
// H3 two_lobe_phong + SH order 2, verified against native PS 27063.
// No environment cube or dynamic-light contribution is invented here.
if(nativeTerrain){
 diffuseMultiplier*=terrainDiffuseValue;
 vec3 v=normalize(eyePosition-P),r=reflect(-v,n),tint=terrainNormalAlbedoValue.rgb+albedo*terrainNormalAlbedoValue.a;
 float lr=max(dot(direction,r),0.);vec3 analytic=dot(n,direction)>0.&&dot(n,v)>0.?pow(lr,terrainSpecPowerValue)*((terrainSpecPowerValue+1.)/6.2832)*intensity:vec3(0.);
 vec3 area=vec3(c0.r*.4231425)-.3805236*(c3*r.x+c1*r.y-c2*r.z);
 if(singleProbeEnabled)area-=.4018891*probeQuadraticA(r)+.2009446*probeQuadraticB(r);
 specular=albedoAlpha*tint*(max(analytic,vec3(0.))*terrainSpecScaleValue.x+max(area,vec3(0.))*terrainSpecScaleValue.y);
 if(nativeEnvironment){vec3 d=vec3(r.x,-r.y,r.z);float lod=max(1.,sqrt(max(length(dFdx(d)),length(dFdy(d))))*6.-.6);specular+=nativeEnvironmentSample(d,lod)*environmentTint*max(c0,vec3(.001))*albedoAlpha*tint*terrainSpecScaleValue.z;}
}
if(nativePhong){vec3 v=normalize(eyePosition-P),r=reflect(-v,n);float f=pow(clamp(1.-dot(n,v),0.,1.),phongPower.z),power=mix(phongPower.x,phongPower.y,f);vec3 tint=mix(mix(phongNormalTint,phongGlancingTint,f),albedo,phongPower.w);
float lr=dot(direction,r);vec3 analytic=lr>0.?pow(lr,power)*((power+1.)/6.2832)*tint*intensity:vec3(0.);
if(phongScale.w>0.){vec3 green=vec3(c3.g,c1.g,-c2.g),removed=green+.4886025*direction*intensity.g;float dc=c0.g-.2820948*intensity.g,num=dot(removed,removed)+dc*dc,den=dot(green,green)+c0.g*c0.g;float ambient=num>0.?min(num/max(den,1e-30),1.):0.;analytic*=pow(1.-ambient,phongScale.w*100.);}
vec3 area=(vec3(c0.r*.4231425)-.3805236*(c3*r.x+c1*r.y-c2*r.z))*tint;
if(singleProbeEnabled)area-=tint*(.4018891*probeQuadraticA(r)+.2009446*probeQuadraticB(r));
specular=mask*phongScale.x*(max(analytic,vec3(0.))*phongScale.y+max(area*phongScale.z,vec3(0.)));specular+=mask*phongScale.x*simpleSpecular*phongScale.y;
if(nativeEnvironment){vec3 direction=vec3(r.x,-r.y,r.z);float footprint=max(length(dFdx(direction)),length(dFdy(direction)));float lod=max(max(1.01-power*.005,.01)*environmentScale.y*4.,sqrt(footprint)*6.-.6);vec3 env=nativeEnvironmentSample(direction,lod);specular+=env*environmentTint*max(area,vec3(.001))*mask*phongScale.x*environmentScale.x;}}
// Native glass PS28468: forward albedo, SH area, Beckmann lobe and Fresnel
// opacity. Dynamic lights are a separate unresolved input in this renderer.
if(nativeSinglePhong){
 vec3 v=normalize(eyePosition-P),r=reflect(-v,n);float r2=phongRoughness*phongRoughness;
 float linear=-.6*(.5128945834-.1407369526*phongRoughness-.002660066620*r2),quadratic=-.5*(.7212524717-.5541015389*phongRoughness+.07960539966*r2);
 vec3 area=c0*.282095+(c3*r.x+c1*r.y-c2*r.z)*linear;
 if(phongOrder3&&singleProbeEnabled)area+=(probeQuadraticA(r)+probeQuadraticB(r))*quadratic;
 area=max(area,vec3(0.));float cosine=max(dot(direction,r),0.);vec3 analytic=vec3(0.);
 if(cosine>0.&&r2>0.){float c2=cosine*cosine;analytic=3.1415926*r2*cosine*c2*exp(-(1.-c2)/(c2*r2))*intensity;}
 specular=mask*phongScale.x*phongSingleTint*(area*phongScale.z+analytic*phongScale.y+simpleSpecular);
 if(nativeEnvironment){vec3 d=vec3(r.x,-r.y,r.z);float lod=max(phongRoughness*environmentScale.y*4.,sqrt(max(length(dFdx(d)),length(dFdy(d))))*6.-.6);specular+=nativeEnvironmentSample(d,lod)*environmentTint*max(area,vec3(.001))*mask*phongScale.x*environmentScale.x;}
}
if(nativeGlass){
 vec3 v=normalize(eyePosition-P),r=reflect(-v,n);float nv=max(dot(n,v),0.),rough=glassParameters.x,rough2=rough*rough;
 float fresnel=(1.-glassParameters.y)*pow(1.-nv,glassParameters.z)+glassParameters.y+glassParameters.w;
 float lr=max(dot(direction,r),0.);vec3 analytic=vec3(0.);
 if(rough2>0.&&lr>0.)analytic=intensity*(3.14159265*rough2*lr*lr*lr*exp2(-1.442695*(1.-lr*lr)/(lr*lr*rough2)));
 float areaScale=-.6*(.512895-.140737*rough-.002660*rough2);
 vec3 area=max(c0*.282095+areaScale*(c3*r.x+c1*r.y-c2*r.z),vec3(0.));
 specular=mask*glassScale.x*(analytic*glassScale.y+area*glassScale.z);
 if(nativeEnvironment){vec3 d=vec3(r.x,-r.y,r.z);float footprint=max(length(dFdx(d)),length(dFdy(d))),lod=max(rough*environmentScale.y*4.,sqrt(footprint)*6.-.6);specular+=nativeEnvironmentSample(d,lod)*environmentTint*max(c0,vec3(.001))*mask*fresnel*glassScale.x;}
 diffuseMultiplier*=albedoAlpha;opacity=clamp(albedoAlpha+fresnel,0.,1.);
}
if(nativeCook){
 vec4 parameters=cookParameters;if(cookUseTexture){vec4 tex=texture(materialArray,vec3(UV*cookMaterialTransform.xy+cookMaterialTransform.zw,0.));parameters=cookRim?parameters*tex:tex;}
 vec3 f0=cookTintAlbedo?cookFresnel:mix(cookFresnel,albedo,parameters.g),tint=cookTintAlbedo?mix(cookTint,albedo,parameters.g):cookTint;
 vec3 analytic=cookAnalytic(n,normalize(eyePosition-P),direction,intensity,f0,parameters.a,dot(normalize(N),direction));
 if(cookAnalyticScale.y>0.){vec3 green=vec3(c3.g,c1.g,-c2.g),removed=green+.4886025*direction*intensity.g;float dc=c0.g-.2820948*intensity.g,num=dot(removed,removed)+dc*dc,den=dot(green,green)+c0.g*c0.g;float ambient=num>0.?min(num/max(den,1e-30),1.):0.;analytic*=pow(1.-ambient,cookAnalyticScale.y*100.);}
 specular+=mask*parameters.r*tint*(analytic+simpleSpecular*f0)*cookAnalyticScale.x;
 if(!cookRim&&cookUseTexture)diffuseMultiplier=1.-parameters.r;
 if(cookAreaEnabled){vec3 v=normalize(eyePosition-P),r=reflect(-v,n),area,schlick;float alignment=max(dot(direction,r),0.)*.65+.35;
  cookArea(n,v,c0,c1,c2,c3,parameters.a,alignment,cookRim?cookAreaParameters.y:1.,area,schlick);
  specular+=mask*parameters.r*tint*max(area*f0+(1.-f0)*schlick,vec3(0.))*cookAreaParameters.x; if(nativeEnvironment){vec3 envF0=cookRim&&cookEnvFresnel?(cookTintAlbedo?cookEnvironmentFresnel:mix(cookEnvironmentFresnel,albedo,parameters.g)):f0,low=max((area*envF0+(1.-envF0)*schlick)*tint,vec3(.001)),envDir=vec3(r.x,-r.y,r.z);float footprint=max(length(dFdx(envDir)),length(dFdy(envDir))),lod=max(parameters.a*environmentScale.y*4.,sqrt(footprint)*6.-.6);specular+=nativeEnvironmentSample(envDir,lod)*environmentTint*low*mask*parameters.r*parameters.b;}
  if(cookRim&&cookAreaParameters.z>0.){cookArea(n,v,c0,c1,c2,c3,parameters.a,alignment,cookAreaParameters.w,area,schlick);specular+=mask*parameters.r*cookAreaParameters.z*mix(cookRimColor,albedo,cookRimAlbedoBlend)*schlick;}
 }
}
if(singleProbeEnabled)return max(vec3(0.),(.886227*c0-1.023328*probeLinear(n)-.858086*probeQuadraticA(n)-.429043*probeQuadraticB(n))/3.1415926535)+simpleDiffuse;
vec3 linear=c3*n.x+c1*n.y-c2*n.z;linear+=.4886025*dot(n,direction)*intensity;c0-=.2820948*intensity;
return max(vec3(0.),(.886227*c0-1.023328*linear)/3.1415926535+max(dot(direction,n),0.)*intensity*.281)+simpleDiffuse;
}
uniform sampler2D baseMap;uniform sampler2D normalMap;uniform sampler2D emissiveMap;uniform sampler2D shadowMap;uniform sampler2D opacityMap;
uniform float baseGamma;uniform float emissiveGamma;uniform float alphaCutoff;uniform vec2 opacityTile;
uniform sampler2D detailMap;uniform bool nativeColorMask;uniform vec4 colorMaskTransform;uniform vec4 albedoTint2;uniform vec4 albedoTint3;uniform vec3 neutralGray;uniform bool nativeAlbedo;uniform vec4 albedoTint;uniform vec4 detailTransform;uniform vec2 baseOffset;uniform float detailGamma;
uniform bool nativeChameleon;uniform bool nativeChameleonMasked;
uniform vec4 baseMaskedTransform;uniform vec4 chameleonMaskTransform;uniform vec4 albedoMaskedColor;uniform vec3 chameleonColor0;uniform float baseMaskedGamma;
// Two-detail permutations reuse the non-plasma noiseB sampler; no extra unit.
uniform int detailAlbedoMode;uniform vec4 detail2Transform;uniform float detail2Gamma;
uniform vec4 detailOverlayTransform;uniform float detailOverlayGamma;
uniform bool hasNormal;uniform bool hasEmissive;uniform bool clipGeometry;uniform vec3 low;uniform vec3 high;
uniform bool authoredEmission;uniform bool emissionAlphaMask;uniform vec4 emissionTint;uniform vec4 emissionTransform;uniform vec2 emissionScale;
uniform bool authoredDetailEmission;uniform sampler2D emissiveDetailMap;uniform vec4 emissionDetailTransform;uniform float emissiveDetailGamma;
uniform bool nativeThreeChannel;uniform vec4 illumChannelA;uniform vec4 illumChannelB;uniform vec4 illumChannelC;uniform bool nativeScopeBlur;uniform vec3 illumHeatColor;
uniform bool nativeMultilayer;uniform vec4 halogramLayers;uniform float halogramDepthDarken;uniform bool nativeHalogram;uniform bool nativeTimesDiffuse;uniform bool halogramEdgeFade;uniform vec3 edgeFadeCenter;uniform vec3 edgeFadeEdge;uniform float edgeFadePower;uniform float halogramSoftFresnelPower;
uniform bool nativePlasma;uniform bool materialUnlit;uniform bool constantAlbedo;uniform bool additiveMaterial;
uniform bool nativeSkyParallax;uniform vec4 heightTransform;uniform float heightScale;

uniform vec4 noiseATransform;uniform vec4 noiseBTransform;uniform vec4 plasmaMaskTransform;
uniform vec4 plasmaMedium;uniform vec4 plasmaWide;uniform vec4 plasmaSharp;uniform vec3 plasmaThinness;uniform bool skyFromDiffuse;uniform bool alphaBlendMaterial;
uniform vec2 baseTile;uniform vec2 normalTile;uniform vec2 emissiveTile;
uniform sampler2D normalDetailMap;uniform bool nativeNormalDetail;uniform bool nativeNormalDetailMasked;uniform bool normalDetailMaskFromEmissive;uniform bool invertNormalDetailMask;uniform vec4 normalDetailTransform;uniform vec4 normalDetailMaskTransform;uniform vec2 normalOffset;uniform float normalDetailCoefficient;
// parallax_fx.hlsl_include calc_parallax_simple_ps / calc_parallax_interpolated_ps.
// World entry points (entry_points_fx 289-390) replace the texcoord of every material
// lookup with the parallax texcoord. The view direction is taken in the interpolated
// tangent frame, not renormalized (ALPHA_OPTIMIZATION). The height map shares a
// sampler unit the material's own permutation leaves unused (parallaxHeightUnit).
uniform int parallaxMode;uniform int parallaxHeightUnit;
float parallaxHeight(vec2 t){vec4 h=parallaxHeightUnit==15?texture(emissiveDetailMap,t):parallaxHeightUnit==14?texture(normalDetailMap,t):parallaxHeightUnit==7?texture(opacityMap,t):texture(emissiveMap,t);return (h.g-.5)*heightScale;}
vec2 nativeParallax(vec2 uv){
 vec3 v=normalize(eyePosition-P),view=vec3(dot(T,v),dot(B,v),dot(N,v));
 vec2 t=uv*heightTransform.xy+heightTransform.zw;float h1=parallaxHeight(t);vec2 shift=h1*view.xy,result=t+shift;
 if(parallaxMode==2){float current=h1*view.z,h2=parallaxHeight(result),difference=h2-current;if(sign(difference)!=sign(h1-current))result=t+h1/(current-h2+h1)*shift;else result+=difference*view.xy;}
 return (result-heightTransform.zw)/heightTransform.xy;
}
// Halogram overlays_fx (APPLY_OVERLAYS: overlay, then edge fade) and warp_fx
// calc_warp_from_texture_ps (parallaxMode 3; warp_map_xform in heightTransform). They
// sample units a halogram permutation never binds (no bump, alpha test or masks):
// overlay_map 14, overlay_detail_map 7, overlay_multiply_map 11, warp_map 1.
uniform int overlayMode;uniform vec4 overlayTransform,overlayDetailTransform,overlayMultiplyTransform;uniform vec3 overlayTint,overlayGammas;uniform vec2 warpAmount;
vec3 nativeOverlay(vec3 color){
 vec3 overlay=pow(texture(normalDetailMap,UV*overlayTransform.xy+overlayTransform.zw).rgb,vec3(overlayGammas.x));
 if(overlayMode==1)return color+overlayTint*overlay;
 if(overlayMode==3)return color*overlay*overlayTint;
 if(overlayMode==4)color*=pow(texture(noiseAMap,UV*overlayMultiplyTransform.xy+overlayMultiplyTransform.zw).rgb,vec3(overlayGammas.z));
 return color+overlay*pow(texture(opacityMap,UV*overlayDetailTransform.xy+overlayDetailTransform.zw).rgb,vec3(overlayGammas.y))*4.59479*overlayTint;
}
uniform mat3 lightView;uniform vec3 lightLow;uniform vec3 lightSize;
uniform bool heat;uniform highp sampler3D heatVolume;uniform vec3 heatOrigin;uniform vec3 heatExtent;
vec3 heatColor(float v){vec3 a=vec3(43.,93.,204.)/255.,b=vec3(28.,196.,199.)/255.,c=vec3(250.,220.,88.)/255.,d=vec3(250.,121.,48.)/255.,e=vec3(235.,48.,67.)/255.;float t=clamp(v,0.,1.)*4.;return t<1.?mix(a,b,t):t<2.?mix(b,c,t-1.):t<3.?mix(c,d,t-2.):mix(d,e,t-3.);}
float shadow(){vec3 q=(lightView*P-lightLow)/lightSize;vec3 s=vec3(q.xy,1.-q.z);if(any(lessThan(s,vec3(0.)))||any(greaterThan(s,vec3(1.))))return 1.;float v=0.;for(int x=-1;x<=1;x++)for(int y=-1;y<=1;y++)v+=s.z-.0015<=texture(shadowMap,s.xy+vec2(x,y)/1024.).r?1.:0.;return v/9.;}
// Native PS28439 instructions27-40, including alpha tint.
vec4 nativeColorMaskTint(vec3 weights){vec4 gray=vec4(neutralGray,1.);return (weights.r*albedoTint/gray+1.-weights.r)*(weights.g*albedoTint2/gray+1.-weights.g)*(weights.b*albedoTint3/gray+1.-weights.b);}
void main(){UV=parallaxMode==3?vertexUV+texture(normalMap,vertexUV*heightTransform.xy+heightTransform.zw).xy*warpAmount:parallaxMode>0?nativeParallax(vertexUV):vertexUV;vec2 terrainUvDx=dFdx(UV),terrainUvDy=dFdy(UV);vec3 terrainPosDx=dFdx(P),terrainPosDy=dFdy(P);if(!(LM.z>2.5&&LM.z<3.5)&&clipGeometry&&(any(lessThan(P,low))||any(greaterThan(P,high))))discard;
if(alphaCutoff>0.&&texture(opacityMap,UV*opacityTile).a*decoratorFade<alphaCutoff)discard;
vec3 n=length(N)>.01?normalize(N):normalize(cross(dFdx(P),dFdy(P)));if(!gl_FrontFacing)n=-n;
if(hasNormal){vec3 dp1=dFdx(P),dp2=dFdy(P);vec2 duv1=dFdx(UV*normalTile),duv2=dFdy(UV*normalTile);vec3 t=dp1*duv2.y-dp2*duv1.y,b=dp2*duv1.x-dp1*duv2.x;float det=duv1.x*duv2.y-duv1.y*duv2.x;
// Cofactors shrink with pixel footprint squared. Absolute thresholds silently
// remove valid normal maps on large/close surfaces and at high resolutions.
bool validFrame=stableNormalFrame?(det*det>1e-12*max(dot(duv1,duv1)*dot(duv2,duv2),1e-30)&&dot(t,t)>1e-30&&dot(b,b)>1e-30):(abs(det)>.00000001&&length(t)>.00001&&length(b)>.00001);
bool authoredFrame=nativeTangentFrame&&dot(T,T)>1e-12&&dot(B,B)>1e-12;if(validFrame||authoredFrame){vec2 xy=texture(normalMap,UV*normalTile+normalOffset).rg*2.-1.;vec3 bump=normalize(vec3(xy,sqrt(max(0.,1.-dot(xy,xy)))));if(nativeNormalDetail){vec2 detailXY=texture(normalDetailMap,UV*normalDetailTransform.xy+normalDetailTransform.zw).rg*2.-1.;vec3 detailNormal=normalize(vec3(detailXY,sqrt(max(0.,1.-dot(detailXY,detailXY)))));float detailMask=1.;if(nativeNormalDetailMasked){vec2 maskUv=UV*normalDetailMaskTransform.xy+normalDetailMaskTransform.zw;detailMask=normalDetailMaskFromEmissive?texture(emissiveMap,maskUv).g:texture(opacityMap,maskUv).g;if(invertNormalDetailMask)detailMask=1.-detailMask;}bump.xy+=detailNormal.xy*normalDetailCoefficient*detailMask;bump=normalize(bump);}n=normalize((authoredFrame?mat3(T,B,N):mat3(normalize(t)*sign(det),normalize(b)*sign(det),n))*bump);}}
vec2 materialUV=UV;if(nativeSkyParallax&&abs(heightTransform.x)>1e-6&&abs(heightTransform.y)>1e-6){vec3 eye=normalize(eyePosition-P);vec2 direction=length(T)>1e-6&&length(B)>1e-6?vec2(dot(eye,normalize(T)),dot(eye,normalize(B))):vec2(0.);float height=(texture(normalMap,UV*heightTransform.xy+heightTransform.zw).g-.5)*heightScale;materialUV+=height*direction/heightTransform.xy;}
vec4 base=texture(baseMap,materialUV*baseTile+baseOffset);vec3 albedo=pow(base.rgb,vec3(baseGamma)),light=normalize(vec3(.3,-.45,.84));float specularMask=base.a;
if(constantAlbedo){albedo=albedoTint.rgb;specularMask=albedoTint.a;}
if(nativeChameleonMasked){vec4 masked=texture(detailMap,UV*baseMaskedTransform.xy+baseMaskedTransform.zw);masked.rgb=pow(masked.rgb,vec3(baseMaskedGamma));float weight=texture(emissiveDetailMap,UV*chameleonMaskTransform.xy+chameleonMaskTransform.zw).r;vec4 color=mix(vec4(albedo,base.a)*albedoTint,masked*albedoMaskedColor*vec4(chameleonColor0,1.),weight);albedo=color.rgb;specularMask=color.a;}
else if(nativeChameleon){vec4 detail=texture(detailMap,UV*detailTransform.xy+detailTransform.zw);albedo*=pow(detail.rgb,vec3(detailGamma))*chameleonColor0*4.59479;specularMask*=detail.a;}
else if(nativeColorMask){vec3 weights=texture(noiseBMap,UV*colorMaskTransform.xy+colorMaskTransform.zw).rgb;vec4 tint=nativeColorMaskTint(weights);vec4 detail=texture(detailMap,UV*detailTransform.xy+detailTransform.zw);albedo*=pow(detail.rgb,vec3(detailGamma))*tint.rgb*4.59479;specularMask*=detail.a*tint.a;}
else if(nativeAlbedo){vec4 detail=texture(detailMap,materialUV*detailTransform.xy+detailTransform.zw);detail.rgb=pow(detail.rgb,vec3(detailGamma));
 if(detailAlbedoMode>0){vec2 uv2=materialUV*detail2Transform.xy+detail2Transform.zw;vec4 detail2=cookAreaEnabled?texture(emissiveDetailMap,uv2):texture(noiseBMap,uv2);detail2.rgb=pow(detail2.rgb,vec3(detail2Gamma));
  // H3EK albedo_fx: two_detail multiplies both maps; detail_blend uses base alpha.
  if(detailAlbedoMode==1){albedo*=detail.rgb*detail2.rgb*(4.59479*4.59479);specularMask*=detail.a*detail2.a;}
  else if(detailAlbedoMode==3){albedo*=detail.rgb*detail2.rgb*(4.59479*4.59479);float blackPoint=base.a,midPoint=(blackPoint+1.)*.5,alpha=detail.a*detail2.a;specularMask=midPoint*clamp((alpha-blackPoint)/max(midPoint-blackPoint,1e-6),0.,1.)+clamp(alpha-midPoint,0.,1.);}
  else if(detailAlbedoMode==4){vec4 overlay=texture(noiseAMap,UV*detailOverlayTransform.xy+detailOverlayTransform.zw);overlay.rgb=pow(overlay.rgb,vec3(detailOverlayGamma));albedo*=mix(detail.rgb,detail2.rgb,base.a)*overlay.rgb*(4.59479*4.59479);specularMask=mix(detail.a,detail2.a,base.a)*overlay.a;}
  // calc_albedo_three_detail_blend_ps: base alpha blends detail -> detail2 -> detail3 (detail_map3 shares the overlay sampler).
  else if(detailAlbedoMode==5){vec4 detail3=texture(noiseAMap,materialUV*detailOverlayTransform.xy+detailOverlayTransform.zw);detail3.rgb=pow(detail3.rgb,vec3(detailOverlayGamma));vec4 blended=mix(mix(detail,detail2,clamp(2.*base.a,0.,1.)),detail3,clamp(2.*base.a-1.,0.,1.));albedo*=blended.rgb*4.59479;specularMask=blended.a;}
  else {albedo*=mix(detail.rgb,detail2.rgb,base.a)*4.59479;specularMask=mix(detail.a,detail2.a,base.a);}
 }else {albedo*=detail.rgb*4.59479*albedoTint.rgb;specularMask*=detail.a*albedoTint.a;}}
if(halogramSoftFresnelPower>0.){float angle=clamp(abs(dot(normalize(N),normalize(eyePosition-P))),0.,1.);float smoothAngle=angle*angle*(3.-2.*angle);albedo*=pow(smoothAngle,halogramSoftFresnelPower);}
if(nativeTerrain)terrainSurface(n,albedo,specularMask,terrainUvDx,terrainUvDy,terrainPosDx,terrainPosDy);
// Retail deferred inputs: R8G8B8A8_SRGB albedo and R10G10B10A2 normals.
if(nativeGeometryOutput){color=vec4(albedo,specularMask);hdrColor=vec4(n*.5+.5,specularMask);return;}
if(nativeGbuffer){albedo=srgbDecode(round(clamp(srgbEncode(albedo),0.,1.)*255.)/255.);specularMask=round(clamp(specularMask,0.,1.)*255.)/255.;n=normalize(round(clamp(n*.5+.5,0.,1.)*1023.)/1023.*2.-1.);}
if(diagnosticOutput==1){color=vec4(srgbEncode(albedo),specularMask);return;}
if(diagnosticOutput==2){color=vec4(n*.5+.5,1.);return;}
vec3 hemi=mix(vec3(.16,.13,.1),vec3(.42,.48,.58),n.z*.5+.5);
// self_illumination from_diffuse (rmdf option 4) = calc_self_illumination_from_albedo_ps (self_illumination_fx.hlsl_include:92-101):
// emits albedo*self_illum_color*self_illum_intensity and sets albedo=0. It runs after calc_lighting, so
// entry_points_fx.hlsl_include:265/407 (diffuse_radiance*albedo + specular + self_illum + envmap) loses only the diffuse term.
float materialOpacity=specularMask;vec3 radiance=(skyFromDiffuse?vec3(0.):albedo)*(hemi+vec3(1.15,1.04,.9)*max(dot(n,light),0.)*shadow());if((bakedLighting||(LM.z>2.5&&LM.z<3.5))&&LM.z>.5&&(LM.z<3.5||singleProbeEnabled)){vec3 specular;float materialDiffuse;vec3 diffuse=sourceDiffuse(n,albedo,specularMask,specularMaskMode==0?1.:(specularMaskMode==2?texture(noiseAMap,UV*specularTransform.xy+specularTransform.zw).a:specularMaskMode==3?texture(opacityMap,UV*specularTransform.xy+specularTransform.zw).a:specularMaskMode==4?texture(emissiveDetailMap,UV*specularTransform.xy+specularTransform.zw).a:specularMask),specular,materialDiffuse,materialOpacity);radiance=(skyFromDiffuse?vec3(0.):albedo*diffuse*materialDiffuse)+specular;}
// rmfl static_common_ps: out = vertex lighting * albedo (then fog and exposure below).
if(nativeFoliage&&bakedLighting&&(LM.z>1.5&&LM.z<2.5||singleProbeEnabled))radiance=foliageLighting*albedo;

if(materialUnlit)radiance=vec3(0.);if(skyFromDiffuse)radiance+=albedo*emissionTint.rgb*emissionScale.x*emissionScale.y;if(hasEmissive){vec4 emission=texture(emissiveMap,(authoredEmission||authoredDetailEmission||nativeTimesDiffuse)?UV*emissionTransform.xy+emissionTransform.zw:UV*emissiveTile);vec3 value=pow(emission.rgb,vec3(emissiveGamma));if(nativeTimesDiffuse){float albedoBlend=max(value.g*10.-9.,0.);vec3 albedoPart=vec3(albedoBlend)+(1.-albedoBlend)*albedo;radiance+=albedoPart*emissionTint.rgb*emissionScale.x*emissionScale.y*value;}else if(authoredDetailEmission){vec3 detail=pow(texture(emissiveDetailMap,UV*emissionDetailTransform.xy+emissionDetailTransform.zw).rgb,vec3(emissiveDetailGamma));radiance+=value*detail*emissionTint.rgb*(emissionScale.x*emissionScale.y*4.59479);}else if(authoredEmission)radiance+=value*emissionTint.rgb*((emissionAlphaMask?emission.a*emissionTint.a:1.)*emissionScale.x*emissionScale.y);}

if(nativePlasma){float a=texture(noiseAMap,UV*noiseATransform.xy+noiseATransform.zw).r,b=texture(noiseBMap,UV*noiseBTransform.xy+noiseBTransform.zw).r;vec3 bands=pow(vec3(max(1.-abs(a-b),0.)),plasmaThinness);vec3 plasma=plasmaSharp.rgb*plasmaSharp.a*bands.z+plasmaMedium.rgb*plasmaMedium.a*(bands.x-bands.z)+plasmaWide.rgb*plasmaWide.a*(bands.y-bands.x);radiance+=plasma*texture(materialArray,vec3(UV*plasmaMaskTransform.xy+plasmaMaskTransform.zw,0.)).a*emissionScale.x*emissionScale.y;}
// 3_channel_self_illum (shader/halogram rmdf option 2) = calc_self_illumination_three_channel_ps,
// self_illumination_fx.hlsl_include:83-89: map.r*channel_a.a*channel_a.rgb + map.g*channel_b.a*channel_b.rgb
// + map.b*channel_c.a*channel_c.rgb, *self_illum_intensity; entry_points_fx.hlsl_include:249/391 *ILLUM_SCALE (emissionScale.y).
if(hasEmissive&&nativeThreeChannel){vec3 s=pow(texture(emissiveMap,UV*emissionTransform.xy+emissionTransform.zw).rgb,vec3(emissiveGamma));radiance+=(s.r*illumChannelA.a*illumChannelA.rgb+s.g*illumChannelB.a*illumChannelB.rgb+s.b*illumChannelC.a*illumChannelC.rgb)*emissionScale.x*emissionScale.y;}
// scope_blur (halogram rmdf option 9) = calc_self_illumination_scope_blur_ps, self_illumination_halogram_fx.hlsl_include:138-159
// (pc branch 141-146): four taps at +-(0.001736/2, 0.003125/2) around the transformed texcoord, average of .xy,
// r*self_illum_color + (1-r)*g*self_illum_heat_color, *self_illum_intensity, then *ILLUM_SCALE.
if(hasEmissive&&nativeScopeBlur){vec2 uv=UV*emissionTransform.xy+emissionTransform.zw,tap=vec2(.001736,.003125)*.5;vec2 average=(pow(texture(emissiveMap,uv+tap).rg,vec2(emissiveGamma))+pow(texture(emissiveMap,uv+vec2(-tap.x,tap.y)).rg,vec2(emissiveGamma))+pow(texture(emissiveMap,uv-tap).rg,vec2(emissiveGamma))+pow(texture(emissiveMap,uv+vec2(tap.x,-tap.y)).rg,vec2(emissiveGamma)))*.25;radiance+=(average.r*emissionTint.rgb+(1.-average.r)*average.g*illumHeatColor)*emissionScale.x*emissionScale.y;}
if(nativeMultilayer){vec3 viewDir=normalize(eyePosition-P);vec2 viewTangent=vec2(dot(viewDir,T/max(length(T),.00001)),dot(viewDir,B/max(length(B),.00001)));float count=max(4.,halogramLayers.z*4.);vec2 uv=UV*emissionTransform.xy+emissionTransform.zw,offset=viewTangent*emissionTransform.xy*vec2(halogramLayers.w,1.)*halogramLayers.x/count;vec3 accum=vec3(0.);float weight=1.;for(int layer=0;layer<64;layer++){if(float(layer)>=count)break;accum+=pow(texture(emissiveMap,uv).rgb,vec3(emissiveGamma))*weight;uv-=offset;weight*=halogramDepthDarken;}radiance=pow(max(accum/count,vec3(0.)),vec3(halogramLayers.y))*emissionTint.rgb*emissionScale.x*emissionScale.y;}
if(overlayMode>0)radiance=nativeOverlay(radiance);
if(halogramEdgeFade){float angle=abs(dot(normalize(N),normalize(eyePosition-P)));float fade=pow(max(angle,0.000001),edgeFadePower);radiance*=mix(edgeFadeEdge,edgeFadeCenter,fade);}
radiance=radiance*extinction+(additiveMaterial?vec3(0.):inscatter);
if(diagnosticOutput==3){color=vec4(srgbEncode(clamp(radiance*exposure,0.,1.)),1.);return;}
// Meter linear light before tone mapping, heatmaps, and player overlays. Alpha marks geometry.
if(meterPass){float luminance=max(dot(max(radiance,vec3(0.)),vec3(.2126,.7152,.0722)),exp2(-12.));color=vec4(clamp((log2(luminance)+12.)/24.,0.,1.),0.,0.,(alphaBlendMaterial||premultipliedMaterial)?materialOpacity:1.);return;}
if(nativeSceneOutput){color=vec4(max(radiance*exposure*(premultipliedMaterial?materialOpacity:1.),vec3(0.)),(alphaBlendMaterial||premultipliedMaterial)?materialOpacity:(additiveMaterial?0.:1.));hdrColor=vec4(color.rgb/nativeHdrScale,color.a);return;}vec3 x=max(vec3(0.),radiance*exposure);vec3 shaded=pow(clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.),vec3(1./2.2));if(heat){vec3 uv=(P-heatOrigin)/heatExtent;if(all(greaterThanEqual(uv,vec3(0.)))&&all(lessThanEqual(uv,vec3(1.)))){float density=texture(heatVolume,uv).r;shaded=mix(shaded,heatColor(density),.88*min(1.,density*8.));}}
shaded=pow(shaded,vec3(1./displayGamma));color=vec4(shaded*(premultipliedMaterial?materialOpacity:1.),(alphaBlendMaterial||premultipliedMaterial)?materialOpacity:1.);}`);}
    static prepareRenderer(renderer,options={}){
      const prepared=new LocalScenePrograms(renderer.gl,{signal:options.signal,onProgress:options.onShaderProgress});
      try{const program=(vs,fs)=>{prepared.surfaceSources={vs,fs};return prepared.submit(vs,LocalScene.materialBlockSource(fs),'surface');};prepared.surface=LocalScene.submitSurface(program);if(options.nativeProjection)LocalScene.submitNativeDepth(prepared);return prepared;}
      catch(error){prepared.dispose();throw error;}
    }
    static submitNativeDepth(prepared){
      prepared.assertActive();if(prepared.nativeProjection)return prepared.nativeProjection;
      const {vs,fs}=prepared.surfaceSources;
      // Preserve the original D3D z/w interpolation in the actual depth route.
      const vertex=vs.replace('uniform bool nativeProjection;','out vec2 nativeDepthOutput;uniform bool nativeProjection;').replace('gl_Position=vec4(clip.xy,clip.z*2.-clip.w,clip.w);','gl_Position=vec4(clip.xy,clip.z*2.-clip.w,clip.w);nativeDepthOutput=clip.zw;');
      const fragment=fs.replace('uniform bool nativeGeometryOutput;','in vec2 nativeDepthOutput;uniform bool nativeGeometryOutput;').replace('void main(){','void main(){gl_FragDepth=nativeDepthOutput.x/nativeDepthOutput.y;');
      return prepared.nativeProjection=prepared.submit(vertex,LocalScene.materialBlockSource(fragment),'native-depth');
    }
    static async loadSource(url,expectedHash){
      const record=sourceRecord(url,expectedHash);if(record.promise){record.stats.sourceHits++;return record.promise;}
      record.promise=(async()=>{
        const scene=await record.read(record.url);if(scene.schema!=='mcc-local-scene/v1'||scene.sourceMapHash!==expectedHash||scene.vertexStride!==8)throw Error('Local visuals do not match this map revision');
        MapEffects.validate(scene.effects);
        for(const m of scene.materials){const n=m.nativeParameters;if(n&&(n.schema!=='mcc-material-parameters/v1'||!Number.isFinite(n.diffuseCoefficient)||n.diffuseCoefficient<0))throw Error('Invalid native material parameters');}
        for(const file of [scene.vertices,scene.indices,scene.lighting?.vertices,scene.tangents?.vertices].filter(Boolean))record.coreFiles.add(new URL(file,record.url).href);
        const [v,i]=await Promise.all([record.read(scene.vertices,true),record.read(scene.indices,true)]);
        if(v.byteLength!==scene.vertexCount*32||i.byteLength!==scene.triangleCount*12)throw Error('Invalid local geometry buffers');
        const vertices=new Float32Array(v),indices=new Uint32Array(i);if(vertices.some(n=>!Number.isFinite(n))||indices.some(n=>n>=scene.vertexCount))throw Error('Invalid local geometry');
        if(!scene.parts.every(p=>Number.isInteger(p.start)&&p.start>=0&&p.count>=0&&p.count%3===0&&p.start+p.count<=indices.length&&p.material>=-1&&p.material<scene.materials.length))throw Error('Invalid local material ranges');
        if(scene.parts.some(p=>p.sky)&&scene.sky?.schema!=='mcc-native-sky/v1')throw Error('Unsupported sky manifest');
        const partBounds=LocalScene.sourcePartBounds(scene,vertices,indices);
        if(v.byteLength+i.byteLength>sourceStreamLimit){record.promise=null;record.streams.delete(new URL(scene.vertices,record.url).href);record.streams.delete(new URL(scene.indices,record.url).href);record.streamBytes=0;}
        return {scene,vertices,indices,partBounds,record};
      })().catch(error=>{invalidatePreparedSource(record);throw error;});
      return record.promise;
    }
    static sourcePartBounds(scene,vertices,indices){return new Map(scene.parts.map(part=>{const low=[Infinity,Infinity,Infinity],high=[-Infinity,-Infinity,-Infinity];for(let i=part.start;i<part.start+part.count;i++){const v=indices[i]*8;for(let a=0;a<3;a++){low[a]=Math.min(low[a],vertices[v+a]);high[a]=Math.max(high[a],vertices[v+a]);}}return[part,{center:low.map((v,a)=>(v+high[a])/2),radius:low.map((v,a)=>(high[a]-v)/2)}];}));}
    static async load(renderer,url,expectedHash,options={}){
      // Both large variants are submitted before any manifest/geometry await.
      const ownsPrograms=!options.preparedPrograms,prepared=options.preparedPrograms||LocalScene.prepareRenderer(renderer,options);let result,record;
      const check=()=>{if(options.signal?.aborted)throw Error('Local scene preparation cancelled');prepared.assertActive();if(prepared.gl!==renderer.gl)throw Error('Local scene shader context ownership mismatch');};
      const progress=(phase,resourcesReady=false,programsReady=false)=>options.onProgress?.({phase,resourcesReady,programsReady,shaderPreparation:prepared.snapshot()});
      try{
        check();if(options.nativeProjection)LocalScene.submitNativeDepth(prepared);progress('source');const source=await LocalScene.loadSource(url,expectedHash);check();record=source.record;
        const {scene,vertices,indices,partBounds}=source;result=new LocalScene(renderer,scene,vertices,indices,partBounds,prepared,ownsPrograms);result.sourceUrl=url;result.preparedSource=record;result.loadSignal=options.signal;result.abortLoading=()=>result.dispose();options.signal?.addEventListener('abort',result.abortLoading,{once:true});
        const get=async(...args)=>{result.assertActive();const value=await record.read(...args);result.assertActive();return value;};
        progress('resources');result.loadSingleProbes();await result.loadTextures(url);result.assertActive();await result.loadMaterialArrays(url);result.assertActive();await result.loadLighting(url,get);result.assertActive();await result.loadTangents(get);result.assertActive();await result.loadReflections(get);result.assertActive();await result.loadPerPixelEnvironments(get);result.assertActive();await result.loadCookLighting(get);result.assertActive();await result.loadExposureWeight(get);result.assertActive();await result.loadDecorators(get);result.assertActive();await result.loadWeatherFunctions();result.assertActive();
        progress('programs',true);await result.preparePrograms({nativeProjection:options.nativeProjection});result.assertActive();
        result.sourceCacheTimings={key:record.key,...record.stats,retainedStreamBytes:record.streamBytes,retainedAtlasBytes:record.imageBytes,streamLimit:sourceStreamLimit,atlasLimit:sourceImageLimit};progress('ready',true,true);return result;
      }catch(e){if(record&&!options.signal?.aborted&&!prepared.contextInvalidated)invalidatePreparedSource(record);if(result)result.dispose();else if(ownsPrograms)prepared.dispose();throw e;}
    }
    constructor(renderer,scene,vertices,indices,partBounds,prepared,ownsPrograms=true){
      this.parent=renderer;this.gl=renderer.gl;this.scene=scene;this.authoredWeatherCount=LocalScene.authoredWeatherCount(scene);this.resources=[];this.textures=new Map();const gl=this.gl;
      this.sourceVertices=vertices;this.sourceIndices=indices;
      this.withPixelTransfer=(kind,action)=>pixelTransfer(gl,kind,action);
      this.withTextureUpload=(label,action)=>checkedTextureUpload(gl,label,action);
      this.ownsPrograms=ownsPrograms;this.programPreparation=prepared||LocalScene.prepareRenderer(renderer);this.nativeShaderSources=this.programPreparation.surfaceSources;this.nativeProjectionProgram=this.programPreparation.nativeProjection;this.programPreparation.owners.add(this);
      this.partBounds=partBounds?new Map(partBounds):LocalScene.sourcePartBounds(scene,vertices,indices);
      this.partClusters=LocalScene.sourceBoundsClusters(scene,this.partBounds);
      this.hasSourceClusters=this.partClusters.size>0;
      const keep=(type,item)=>{try{this.assertActive();}catch(error){if(item&&!this.programPreparation.contextInvalidated&&!gl.isContextLost())gl['delete'+type](item);throw error;}this.resources.push([type,item]);return item;};this.keep=keep;
      const program=(vs,fs)=>this.programPreparation.submit(vs,fs);
      this.compileNativeProgram=program;
      try{
      this.program=this.programPreparation.surface;
      this.shadow=program(H+`layout(location=0)in vec3 position;layout(location=2)in vec2 uv;out vec2 UV;uniform mat3 lightView;uniform vec3 lightLow;uniform vec3 lightSize;out vec3 P;void main(){vec3 q=(lightView*position-lightLow)/lightSize;gl_Position=vec4(q.xy*2.-1.,1.-q.z*2.,1.);P=position;UV=uv;}`,H+`in vec3 P;in vec2 UV;uniform sampler2D opacityMap;uniform vec2 opacityTile;uniform float alphaCutoff;uniform bool clipGeometry;uniform vec3 low;uniform vec3 high;void main(){if(clipGeometry&&(any(lessThan(P,low))||any(greaterThan(P,high))))discard;if(alphaCutoff>0.&&texture(opacityMap,UV*opacityTile).a<alphaCutoff)discard;}`);
      this.vao=keep('VertexArray',gl.createVertexArray());gl.bindVertexArray(this.vao);
      this.vertexBuffer=keep('Buffer',gl.createBuffer());gl.bindBuffer(gl.ARRAY_BUFFER,this.vertexBuffer);gl.bufferData(gl.ARRAY_BUFFER,vertices,gl.STATIC_DRAW);
      for(const [slot,size,offset]of[[0,3,0],[1,3,12],[2,2,24]]){gl.enableVertexAttribArray(slot);gl.vertexAttribPointer(slot,size,gl.FLOAT,false,32,offset);}
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,keep('Buffer',gl.createBuffer()));gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,indices,gl.STATIC_DRAW);
      this.depth=keep('Texture',gl.createTexture());gl.bindTexture(gl.TEXTURE_2D,this.depth);pixelTransfer(gl,'unpack',()=>gl.texImage2D(gl.TEXTURE_2D,0,gl.DEPTH_COMPONENT24,1024,1024,0,gl.DEPTH_COMPONENT,gl.UNSIGNED_INT,null));
      for(const p of[gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,p,gl.NEAREST);for(const p of[gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,p,gl.CLAMP_TO_EDGE);
      this.fbo=keep('Framebuffer',gl.createFramebuffer());gl.bindFramebuffer(gl.FRAMEBUFFER,this.fbo);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.TEXTURE_2D,this.depth,0);gl.drawBuffers([gl.NONE]);gl.readBuffer(gl.NONE);if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('Shadow map unavailable');gl.bindFramebuffer(gl.FRAMEBUFFER,null);
      const light=[.3,-.45,.84],len=Math.hypot(...light);this.lightView=window.HaloRenderer.basis({mode:'3d',azimuth:Math.atan2(-light[0],-light[1]),elevation:Math.asin(light[2]/len)});
      this.uniforms=new Map();this.nativeMaterialCache=new WeakMap();
      // A tiny byte framebuffer holds logarithmic luminance; no float extension or full-size readback.
      this.meterFbo=keep('Framebuffer',gl.createFramebuffer());gl.bindFramebuffer(gl.FRAMEBUFFER,this.meterFbo);
      const meterTexture=keep('Texture',gl.createTexture());gl.bindTexture(gl.TEXTURE_2D,meterTexture);pixelTransfer(gl,'unpack',()=>gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,64,64,0,gl.RGBA,gl.UNSIGNED_BYTE,null));gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,meterTexture,0);
      const meterDepth=keep('Renderbuffer',gl.createRenderbuffer());gl.bindRenderbuffer(gl.RENDERBUFFER,meterDepth);gl.renderbufferStorage(gl.RENDERBUFFER,gl.DEPTH_COMPONENT24,64,64);gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.RENDERBUFFER,meterDepth);
      if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('Exposure meter unavailable');gl.bindFramebuffer(gl.FRAMEBUFFER,null);
      this.meterPixels=new Uint8Array(64*64*4);this.exposureCache=new Map();this.autoExposure=1;
      if(scene.effects)this.effects=new MapEffects(this,program);
      }catch(error){this.dispose();throw error;}
    }
    machineGeometrySource(){const owner={};return {scene:this.scene,vertices:this.sourceVertices,indices:this.sourceIndices,tangents:this.tangentValues,vertexBuffer:this.vertexBuffer,tangentBuffer:this.tangentBuffer,partBounds:this.partBounds,partClusters:this.partClusters,gl:this.gl,registerShadowRanges:ranges=>this.registerMachineShadowRanges(owner,ranges),invalidate:()=>this.invalidateShadowGeometry(owner)};}
    // Loaded source indices and static vertices are immutable. The machine
    // owner declares every range it may upload, before its first update. An
    // unregistered writer must invalidate the entire static image; registered
    // owners invalidate only the composed image, including restore/disposal.
    invalidateShadowGeometry(owner=null){this.shadowKey=undefined;if(!this.machineShadowOwners?.has(owner)){this.staticShadowGeometryRevision=(this.staticShadowGeometryRevision||0)+1;this.staticMachineShadowPlan=null;}}
    registerMachineShadowRanges(owner,ranges){
      const count=this.sourceVertices.length/8,copy=ranges.map(({first,count:n})=>{if(!Number.isInteger(first)||!Number.isInteger(n)||first<0||n<1||first+n>count)throw Error('Invalid machine shadow vertex range');return {first,count:n};});
      (this.machineShadowOwners??=new Map()).set(owner,copy);this.machineShadowOwnershipRevision=(this.machineShadowOwnershipRevision||0)+1;this.staticMachineShadowPlan=null;this.shadowKey=undefined;
    }
    assertActive(){if(this.disposed||this.loadSignal?.aborted)throw Error('Local scene preparation cancelled');this.programPreparation.assertActive();}
    preparePrograms({nativeProjection=false}={}){
      this.assertActive();if(nativeProjection)this.nativeProjectionProgram=LocalScene.submitNativeDepth(this.programPreparation);
      return this.programPreparation.prepare([this.program,this.shadow,this.effects?.program,nativeProjection?this.nativeProjectionProgram:null]).then(()=>{this.assertActive();return this;});
    }
    async loadReflections(get){
      const meta=this.scene.reflections;if(!meta)return;
      if(meta.schema!=='mcc-single-cluster-reflections/v1'||meta.selection!=='authored-single-probe'||!Array.isArray(meta.cubes))throw Error('Invalid native reflection manifest');
      const gl=this.gl,extension=gl.getExtension('WEBGL_compressed_texture_s3tc_srgb');
      this.reflectionStatus={enabled:false,cubes:0,bytes:0,materialVariants:0};
      if(!extension){this.reflectionStatus.reason='Original sRGB BC3 cube sampling unavailable';return;}
      const cubes=new Map(),started=performance.now();
      for(const c of meta.cubes){
        if(!Number.isInteger(c.index)||c.index<0||cubes.has(c.index)||!/^reflection-cube-\d+\.bin$/.test(c.file)||c.format!=='BC3_SRGB'||!Number.isInteger(c.width)||c.width<1||c.width>4096||(c.width&(c.width-1))||c.height!==c.width||!Number.isInteger(c.mips)||c.mips<1||c.mips>Math.log2(c.width)+1)throw Error('Invalid reflection cube');
        const bytes=await get(c.file,true),digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
        if(bytes.byteLength!==c.bytes||digest!==c.sha256||c.subresources.length!==6*c.mips)throw Error('Reflection resource identity mismatch');
        const texture=this.keep('Texture',gl.createTexture());gl.activeTexture(gl.TEXTURE9);gl.bindTexture(gl.TEXTURE_CUBE_MAP,texture);let offset=0;
        for(let mip=0;mip<c.mips;mip++){
          const width=Math.max(1,c.width>>mip),length=Math.ceil(width/4)**2*16;
          for(let face=0;face<6;face++){
            const part=c.subresources[mip*6+face],expected=offset+[0,2,1,3,4,5][face]*length;
            if(part.face!==face||part.mip!==mip||part.offset!==expected||part.length!==length||expected+length>bytes.byteLength)throw Error('Invalid original cube mip layout');
            pixelTransfer(gl,'unpack',()=>gl.compressedTexImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X+face,mip,extension.COMPRESSED_SRGB_ALPHA_S3TC_DXT5_EXT,width,width,0,new Uint8Array(bytes,expected,length)));
          }offset+=6*length;
        }
        if(offset!==bytes.byteLength)throw Error('Unexpected cube resource tail');
        gl.texParameteri(gl.TEXTURE_CUBE_MAP,gl.TEXTURE_BASE_LEVEL,0);gl.texParameteri(gl.TEXTURE_CUBE_MAP,gl.TEXTURE_MAX_LEVEL,c.mips-1);gl.texParameteri(gl.TEXTURE_CUBE_MAP,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);gl.texParameteri(gl.TEXTURE_CUBE_MAP,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
        for(const axis of[gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T,gl.TEXTURE_WRAP_R])gl.texParameteri(gl.TEXTURE_CUBE_MAP,axis,gl.CLAMP_TO_EDGE);
        cubes.set(c.index,{cube0:texture,cube1:texture,blend:[1,1,1]});this.reflectionStatus.bytes+=bytes.byteLength;
      }
      this.reflectionMaterials=new Map();
      for(const part of this.scene.parts){
        if(part.reflectionCube==null)continue;const binding=cubes.get(part.reflectionCube);if(!binding)throw Error('Missing authored reflection cube');
        const material=this.scene.materials[part.material];if(!material)continue;
        let variants=this.reflectionMaterials.get(part.material);if(!variants)this.reflectionMaterials.set(part.material,variants=new Map());
        if(!variants.has(part.reflectionCube)){variants.set(part.reflectionCube,{...material,nativeEnvironmentBinding:binding});this.reflectionStatus.materialVariants++;}
      }
      Object.assign(this.reflectionStatus,{enabled:true,cubes:cubes.size,loadSubmitMs:performance.now()-started});
    }
    // environment_mapping per_pixel (rmsh): each material samples its own authored
    // environment_map cube. The native lighting query exports the scene materials'
    // cubes (query-object-bindings.json, query-object-cube-<id>.bin,
    // mcc-source-cube/v1) with the halo3.dll 1802A233C view. Fault-isolated: a
    // failure leaves those materials without the environment term and is reported.
    // HaloPrototype.perPixelEnvironment=false disables.
    async loadPerPixelEnvironments(get){
      const perPixel=(m,group,category)=>m.nativeParameters?.sourceGroup===group&&m.nativeParameters.categories?.some(c=>c.name===category&&c.value==='per_pixel');
      const wanted=new Set(this.scene.materials.filter(m=>perPixel(m,'rmsh','environment_mapping')).map(m=>m.nativeParameters.sourceTag));
      // Static terrain cubes travel with the terrain material (TerrainMaterials.cs environmentCube).
      const terrainCubes=new Map(this.scene.materials.filter(m=>perPixel(m,'rmtr','environment_map')).map(m=>[m.nativeParameters.sourceTag,m.terrain?.environmentCube?.resource??null]));
      for(const tag of terrainCubes.keys())wanted.add(tag);
      const status=this.perPixelEnvironmentStatus={materials:wanted.size,cubes:0,bytes:0,missing:[]};
      if(!wanted.size)return;
      if(window.HaloPrototype?.perPixelEnvironment===false){status.reason='disabled (HaloPrototype.perPixelEnvironment=false)';return;}
      try{
        const gl=this.gl,s3tc=gl.getExtension('WEBGL_compressed_texture_s3tc'),srgb=gl.getExtension('WEBGL_compressed_texture_s3tc_srgb');
        if(!s3tc)throw Error('S3TC cube sampling unavailable');
        const formats={BC1_UNORM:s3tc.COMPRESSED_RGBA_S3TC_DXT1_EXT,BC2_UNORM:s3tc.COMPRESSED_RGBA_S3TC_DXT3_EXT,BC3_UNORM:s3tc.COMPRESSED_RGBA_S3TC_DXT5_EXT,BC1_UNORM_SRGB:srgb?.COMPRESSED_SRGB_ALPHA_S3TC_DXT1_EXT,BC2_UNORM_SRGB:srgb?.COMPRESSED_SRGB_ALPHA_S3TC_DXT3_EXT,BC3_UNORM_SRGB:srgb?.COMPRESSED_SRGB_ALPHA_S3TC_DXT5_EXT};
        // Uncompressed X8R8G8B8 / A8R8G8B8 cubes (B,G,R,A bytes): [sRGB view, alpha ignored].
        const uncompressed={B8G8R8A8_UNORM:[false,false],B8G8R8A8_UNORM_SRGB:[true,false],B8G8R8X8_UNORM:[false,true],B8G8R8X8_UNORM_SRGB:[true,true]};
        const bindings=[...wanted].some(tag=>!terrainCubes.has(tag))&&this.scene.nativeLightingQuery?await get('query-object-bindings.json'):null;this.assertActive();
        const byTag=new Map((bindings?.materials||[]).map(m=>[m.tag,m])),cubes=new Map(),environments=new Map();
        for(const tag of wanted){
          const meta=terrainCubes.has(tag)?terrainCubes.get(tag):byTag.get(tag)?.textures?.find(t=>t?.name==='environment_map')?.resource,raw=uncompressed[meta?.view],format=raw?null:formats[meta?.view];
          if(!meta?.file||meta.unsupported){status.missing.push({tag,reason:meta?.unsupported||byTag.get(tag)?.environmentCubeUnsupported||(terrainCubes.has(tag)?'terrain cube not exported':this.scene.nativeLightingQuery?'no exported environment_map cube':'scene predates the native lighting query export')});continue;}
          if(meta.encoding!=='mcc-source-cube/v1'||!/^query-(object|terrain)-cube-\d+\.bin$/.test(meta.file)||!format&&!raw||!Number.isInteger(meta.width)||meta.width<1||meta.width>4096||meta.height!==meta.width||!Number.isInteger(meta.mips)||meta.mips<1||meta.mips>Math.log2(meta.width)+1||!Array.isArray(meta.subresources)||meta.subresources.length!==6*meta.mips){status.missing.push({tag,reason:'unsupported cube resource '+meta.file+' ('+meta.view+')'});continue;}
          let cube=cubes.get(meta.file);
          if(!cube){
            const bytes=await get(meta.file,true),digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');this.assertActive();
            if(bytes.byteLength!==meta.bytes||digest!==meta.sha256)throw Error('Per-pixel environment cube identity mismatch: '+meta.file);
            cube=this.keep('Texture',gl.createTexture());gl.activeTexture(gl.TEXTURE9);gl.bindTexture(gl.TEXTURE_CUBE_MAP,cube);
            for(const part of meta.subresources){const width=Math.max(1,meta.width>>part.mip);if(!Number.isInteger(part.face)||part.face<0||part.face>5||!Number.isInteger(part.mip)||part.mip<0||part.mip>=meta.mips||part.offset<0||part.offset+part.length>bytes.byteLength||raw&&part.length!==width*width*4)throw Error('Invalid per-pixel cube layout: '+meta.file);
              const target=gl.TEXTURE_CUBE_MAP_POSITIVE_X+part.face,source=new Uint8Array(bytes,part.offset,part.length);
              if(raw){const rgba=new Uint8Array(part.length);for(let i=0;i<rgba.length;i+=4){rgba[i]=source[i+2];rgba[i+1]=source[i+1];rgba[i+2]=source[i];rgba[i+3]=raw[1]?255:source[i+3];}pixelTransfer(gl,'unpack',()=>gl.texImage2D(target,part.mip,raw[0]?gl.SRGB8_ALPHA8:gl.RGBA8,width,width,0,gl.RGBA,gl.UNSIGNED_BYTE,rgba));}
              else pixelTransfer(gl,'unpack',()=>gl.compressedTexImage2D(target,part.mip,format,width,width,0,source));}
            gl.texParameteri(gl.TEXTURE_CUBE_MAP,gl.TEXTURE_BASE_LEVEL,0);gl.texParameteri(gl.TEXTURE_CUBE_MAP,gl.TEXTURE_MAX_LEVEL,meta.mips-1);gl.texParameteri(gl.TEXTURE_CUBE_MAP,gl.TEXTURE_MIN_FILTER,meta.mips>1?gl.LINEAR_MIPMAP_LINEAR:gl.LINEAR);gl.texParameteri(gl.TEXTURE_CUBE_MAP,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
            for(const axis of[gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T,gl.TEXTURE_WRAP_R])gl.texParameteri(gl.TEXTURE_CUBE_MAP,axis,gl.CLAMP_TO_EDGE);
            cubes.set(meta.file,cube);status.cubes++;status.bytes+=bytes.byteLength;
          }
          environments.set(tag,{cube0:cube,cube1:cube,blend:[1,1,1],perPixel:true});
        }
        this.perPixelEnvironments=environments;
      }catch(error){this.assertActive();status.reason=error.message;this.perPixelEnvironments=null;}
    }
    async loadExposureWeight(get){
      const meta=this.scene.exposureWeight;if(!meta)return;
      if(meta.schema!=='mcc-exposure-weight/v1'||meta.file!=='exposure-weight.bin'||meta.format!=='RGBA8_UNORM'||meta.channel!=='green'||!Number.isInteger(meta.width)||!Number.isInteger(meta.height)||meta.width<1||meta.height<1||meta.width>4096||meta.height>4096)throw Error('Invalid native exposure weight');
      const bytes=await get(meta.file,true),hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
      if(bytes.byteLength!==meta.width*meta.height*4||hash!==meta.sha256)throw Error('Native exposure weight identity mismatch');
      const gl=this.gl,texture=this.keep('Texture',gl.createTexture());gl.bindTexture(gl.TEXTURE_2D,texture);pixelTransfer(gl,'unpack',()=>gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,meta.width,meta.height,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(bytes)));
      for(const key of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,key,gl.LINEAR);
      for(const key of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,key,gl.CLAMP_TO_EDGE);
      this.exposureWeight={texture,width:meta.width,height:meta.height};
    }
    async loadCookLighting(get){
      const meta=this.scene.cookLighting;if(!meta)return;const gl=this.gl;if(meta.schema!=='mcc-cook-torrance-inputs/v1')throw Error('Invalid Cook lookup schema');this.cookLookups=new Map();
      for(const name of ['cc0236','dd0236']){const r=meta.resources.find(r=>r.name===name);if(!r||r.file!=='cook-'+name+'.bin'||r.width!==32||r.height!==32||r.format!=='ABGRFP16'||r.mips!==1||r.bytes!==8192)throw Error('Invalid Cook lookup layout');const bytes=await get(r.file,true),hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');if(bytes.byteLength!==8192||hash!==r.sha256)throw Error('Cook lookup identity mismatch');const t=this.keep('Texture',gl.createTexture());gl.bindTexture(gl.TEXTURE_2D,t);pixelTransfer(gl,'unpack',()=>gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA16F,32,32,0,gl.RGBA,gl.HALF_FLOAT,new Uint16Array(bytes)));gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);this.cookLookups.set(name,t);}
    }
    // Native decorator motion/fade inputs (decorators.json, DecoratorAssets.cs). Scenes extracted
    // before these streams existed keep the static decorator pose.
    async loadDecorators(get){this.decorators=globalThis.Halo3Decorators?await globalThis.Halo3Decorators.load(this.gl,this.scene,get):null;}
    // Weather emitters evaluate their native tag functions (rate, max count,
    // lifespan, velocity, radius, self-acceleration) with the shared evaluator.
    async loadWeatherFunctions(){
      const animated=this.scene.materials.some(m=>m.nativeParameters?.animations?.length);
      if((this.scene.effects?.weather?.some(w=>w.native)||animated)&&!globalThis.HaloNativeFunctions)await import('./slice/native-particle-functions.js');
      // Periodic render-method curves (op 3) read the halo3.dll periodic table.
      if(animated)await globalThis.HaloNativeFunctions.loadPeriodicTable(new URL('slice/assets/native-periodic-functions.json',SCRIPT_BASE).href);
      // Native lens flares (MapEffects.cs lensFlares): native function evaluator, the halo3.dll periodic
      // table (curve op 3) and the lens flare pass module.
      if(this.scene.effects?.lensFlares?.length){if(!globalThis.HaloNativeFunctions)await import('./slice/native-particle-functions.js');await globalThis.HaloNativeFunctions.loadPeriodicTable(new URL('slice/assets/native-periodic-functions.json',SCRIPT_BASE).href);if(!globalThis.Halo3LensFlares)await import('./slice/lens-flares.js');}
    }
    async loadTangents(get){
      const meta=this.scene.tangents;if(!meta)return;
      if(meta.schema!=='mcc-tangent-frame/v1'||meta.vertexStride!==6||meta.vertices!=='tangents.bin')throw Error('Invalid native tangent stream');
      const bytes=await get(meta.vertices,true);if(bytes.byteLength!==this.scene.vertexCount*24)throw Error('Invalid native tangent stream length');
      finiteStream(bytes,this.scene.vertexCount*24,'Nonfinite native tangent frame');const values=new Float32Array(bytes);
      this.tangentValues=values;this.tangentBuffer=this.keep('Buffer',this.gl.createBuffer());
      const gl=this.gl;gl.bindVertexArray(this.vao);gl.bindBuffer(gl.ARRAY_BUFFER,this.tangentBuffer);gl.bufferData(gl.ARRAY_BUFFER,values,gl.STATIC_DRAW);
      for(const[slot,offset]of[[9,0],[10,12]]){gl.enableVertexAttribArray(slot);gl.vertexAttribPointer(slot,3,gl.FLOAT,false,24,offset);}
    }
    async loadTextures(url){const gl=this.gl;
      this.authoredMipChains=new Map(this.scene.materials.flatMap(m=>[m.baseMap,m.baseMaskedMap,m.chameleonMaskMap,m.detailMap,m.detail2Map,m.detailOverlayMap,m.emissiveMap,m.emissiveDetailMap,m.cookMaterialMap,m.plasmaMaskMap,m.detail3Map,m.overlayMap,m.overlayDetailMap,m.overlayMultiplyMap,m.watercolorMap,m.foamMap,m.foamDetailMap,...(m.terrain?.maps||[]).map(t=>t.resource)]).filter(t=>t?.mipChain).map(t=>[t.url,t.mipChain]));
      // Native default albedo samples sRGB before filtering. Use one GPU image
      // for color-only files; retain raw views for shared normal/effect inputs.
      const supportedEmission=m=>m.nativeParameters?.categories?.some(c=>c.name==='self_illumination'&&(['simple','simple_with_alpha_mask','3_channel_self_illum','self_illum_times_diffuse','scope_blur'].includes(c.value)||c.value==='illum_detail'&&!!m.emissiveDetailMap));
      const nativeColorFiles=new Set(this.scene.materials.flatMap(m=>[...(m.nativeParameters?.categories?.some(c=>c.name==='albedo'&&['default','color_mask','two_detail','two_detail_overlay','three_detail_blend','detail_blend','chameleon','chameleon_albedo_masked'].includes(c.value))?[m.baseMap,m.baseMaskedMap,m.detailMap,m.detail2Map,m.detailOverlayMap,m.detail3Map]:[]),m.overlayMap,m.overlayDetailMap,m.overlayMultiplyMap,m.watercolorMap,m.foamMap,m.foamDetailMap,...(supportedEmission(m)?[m.emissiveMap,m.emissiveDetailMap]:[])].filter(t=>t&&t.gamma!==1).map(t=>t.url)));
      for(const m of this.scene.materials)for(const t of[m.noiseAMap,m.noiseBMap,m.colorMaskMap])if(t&&t.gamma!==1)nativeColorFiles.add(t.url);
      const rawFiles=new Set(this.scene.materials.flatMap(m=>[...(m.terrain?.maps||[]).map(t=>t.resource),m.normalMap,m.normalDetailMap,m.normalDetailMaskMap,m.heightMap,m.chameleonMaskMap,m.noiseAMap,m.noiseBMap,m.plasmaMaskMap,m.cookMaterialMap,m.specularMap,m.warpMap,m.globalShapeMap,...[m.baseMap,m.baseMaskedMap,m.detailMap,m.detail2Map,m.detailOverlayMap,m.emissiveMap,m.emissiveDetailMap,m.colorMaskMap].filter(t=>t?.gamma===1),...(supportedEmission(m)?[]:[m.emissiveMap])].filter(Boolean).map(t=>t.url)));for(const e of [...(this.scene.effects?.volumes||[]),...(this.scene.effects?.particles||[]),...(this.scene.effects?.weather||[])])rawFiles.add(e.texture);
      // Patchy fog bitmap (skya +0x04): PatchyFogPS stage 0 sets only address/filter state, no sRGB read.
      const patchyFogTexture=this.scene.atmosphere?.controls?.patchyFog?.texture?.url;if(patchyFogTexture)rawFiles.add(patchyFogTexture);
      this.primarySrgbFiles=new Set([...nativeColorFiles].filter(file=>!rawFiles.has(file)));
      const make=async(key,img)=>{const t=this.keep('Texture',gl.createTexture()),srgb=this.primarySrgbFiles.has(key);gl.bindTexture(gl.TEXTURE_2D,t);checkedTextureUpload(gl,key||'fallback',()=>{if(img)gl.texImage2D(gl.TEXTURE_2D,0,srgb?gl.SRGB8_ALPHA8:gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,img);else gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array([140,148,154,255]));});const authoredMips=await this.uploadAuthoredMips(url,key,t,srgb,img);this.assertActive();if(!authoredMips){gl.bindTexture(gl.TEXTURE_2D,t);checkedTextureUpload(gl,(key||'fallback')+' mipmap',()=>gl.generateMipmap(gl.TEXTURE_2D));}gl.bindTexture(gl.TEXTURE_2D,t);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);this.textures.set(key,t);if(srgb)this.textures.set('srgb:'+key,t);};await make('',null);
      const files=new Set(this.scene.materials.flatMap(m=>[...(m.terrain?.maps||[]).map(t=>t.resource),m.baseMap,m.baseMaskedMap,m.chameleonMaskMap,m.normalMap,m.normalDetailMap,m.normalDetailMaskMap,m.heightMap,m.emissiveMap,m.emissiveDetailMap,m.opacityMap,m.detailMap,m.detail2Map,m.detailOverlayMap,m.noiseAMap,m.noiseBMap,m.plasmaMaskMap,m.cookMaterialMap,m.specularMap,m.colorMaskMap,m.detail3Map,m.overlayMap,m.overlayDetailMap,m.overlayMultiplyMap,m.warpMap,m.watercolorMap,m.globalShapeMap,m.foamMap,m.foamDetailMap].filter(Boolean).map(t=>t.url)));
      for(const e of [...(this.scene.effects?.volumes||[]),...(this.scene.effects?.particles||[]),...(this.scene.effects?.weather||[]),...(this.scene.effects?.lensFlares||[]).flatMap(f=>f.reflections||[])])files.add(e.texture);
      if(patchyFogTexture)files.add(patchyFogTexture);
      const queue=[...files];for(const file of queue)if(!/^(texture-\d+|effect-\d+-\d+)\.png$/.test(file)&&!(/^query-surface-texture-\d+\.dds$/.test(file)&&this.scene.surfaceTextures?.[file]))throw Error('Invalid local texture path');
      const start=performance.now(),stats=this.textureTimings={count:queue.length,cacheHits:0,decodeWaitMs:0,uploadSubmitMs:0};
      let next=0;
      // Four decodes overlap disk/PNG work without retaining a whole map of
      // unuploaded images. Upload calls still run on the owning WebGL thread.
      const results=await Promise.allSettled(Array.from({length:Math.min(4,queue.length)},async()=>{
        while(next<queue.length){const file=queue[next++],began=performance.now();
          if(this.scene.surfaceTextures?.[file]){
            const {loadSurfaceDds}=await import('./surface-texture-prototype.js');
            const srgb=this.primarySrgbFiles.has(file),t=await loadSurfaceDds(this,url,file,srgb);
            this.textures.set(file,t);if(srgb)this.textures.set('srgb:'+file,t);
            stats.uploadSubmitMs+=performance.now()-began;continue;
          }
          const img=await decodedTexture(new URL(file,url).href,this.scene.textureIdentities?.[file],stats);stats.decodeWaitMs+=performance.now()-began;
          const upload=performance.now();await make(file,img);stats.uploadSubmitMs+=performance.now()-upload;
        }
      }));
      const failed=results.find(r=>r.status==='rejected');if(failed)throw failed.reason;
      stats.elapsedMs=performance.now()-start;stats.retainedDecodedBytes=decodedBytes;
      this.nativeMaterialTransferEnabled=true;
      // Only conflicting color views need an extra upload; no duplicate GPU
      // allocation is made for the ordinary base/detail color-only case.
      for(const file of nativeColorFiles)if(!this.textures.has('srgb:'+file))await this.uploadMaterialColorView(url,file,true);
    }
    async loadMaterialArrays(url){
      const gl=this.gl,target=gl.TEXTURE_2D_ARRAY;this.materialArrays=new Map();this.terrainArrays=new WeakMap();const libraries=new Map();
      // This context also serves the animated renderer. An earlier draw's
      // sticky GL error is not evidence that terrain upload itself failed.
      for(let i=0;i<8&&gl.getError()!==gl.NO_ERROR;i++){}
      const allocate=(width,height,layers)=>{const texture=this.keep('Texture',gl.createTexture());gl.bindTexture(target,texture);gl.texStorage3D(target,1+Math.floor(Math.log2(Math.max(width,height))),gl.RGBA8,width,height,layers);gl.texParameteri(target,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);gl.texParameteri(target,gl.TEXTURE_MAG_FILTER,gl.LINEAR);gl.texParameteri(target,gl.TEXTURE_WRAP_S,gl.REPEAT);gl.texParameteri(target,gl.TEXTURE_WRAP_T,gl.REPEAT);return texture;};
      const empty=allocate(1,1,1);pixelTransfer(gl,'unpack',()=>gl.texSubImage3D(target,0,0,0,0,1,1,1,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array([140,148,154,255])));this.materialArrays.set('',empty);
      for(const file of new Set(this.scene.materials.flatMap(m=>[m.plasmaMaskMap,m.cookMaterialMap].filter(Boolean).map(t=>t.url)))){
        const image=await decodedTexture(new URL(file,url).href,this.scene.textureIdentities?.[file],this.textureTimings),texture=allocate(image.width,image.height,1);
        pixelTransfer(gl,'unpack',()=>gl.texSubImage3D(target,0,0,0,0,image.width,image.height,1,gl.RGBA,gl.UNSIGNED_BYTE,image));gl.generateMipmap(target);
        await this.uploadArrayAuthoredMips(url,file,texture,image.width,image.height,0,image.width,image.height);this.assertActive();this.materialArrays.set(file,texture);
      }
      const read=this.keep('Framebuffer',gl.createFramebuffer()),anisotropy=gl.getExtension('EXT_texture_filter_anisotropic');let bytes=0;
      for(const material of this.scene.materials){
        const terrain=material.terrain;if(!terrain)continue;
        if(terrain.schema!=='mcc-terrain-material/v1'||material.nativeParameters?.sourceGroup!=='rmtr'||terrain.maps.length>17)throw Error('Invalid authored terrain descriptor');
        const files=[...new Set(terrain.maps.map(m=>m.resource.url))],images=[];
        for(const file of files)images.push(await decodedTexture(new URL(file,url).href,this.scene.textureIdentities?.[file],this.textureTimings));this.assertActive();
        const width=Math.max(...images.map(i=>i.width)),height=Math.max(...images.map(i=>i.height));
        const linearFiles=[...new Set(terrain.maps.filter(m=>m.resource.gamma!==1&&/^(base_map|detail_map)/.test(m.name)).map(m=>m.resource.url))];
        const linearLayers=new Map(linearFiles.map((file,i)=>[file,files.length+i]));
        // Native non-power-of-two bitmaps retain their dimensions at every mip.
        const libraryKey=files.join('|')+'|linear:'+linearFiles.join('|'),shared=libraries.get(libraryKey);
        if(shared){this.terrainArrays.set(material.terrain,{...shared,slots:new Map(terrain.maps.map((m,i)=>[m.name,i])),images:terrain.maps.map(m=>{const index=files.indexOf(m.resource.url),image=images[index];return[index,image.width,image.height,m.resource.gamma];})});continue;}
        const texture=allocate(width,height,files.length+linearFiles.length);bytes+=width*height*(files.length+linearFiles.length)*4*4/3;
        // Native samplers never exceed the throttle cap (nativeAnisotropyCap: 4x at the reference settings).
        if(anisotropy)gl.texParameterf(target,anisotropy.TEXTURE_MAX_ANISOTROPY_EXT,Math.min(8,this.nativeAnisotropyCap(),gl.getParameter(anisotropy.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
        const hardwareFiles=new Set(terrain.maps.filter(m=>m.addressU===0&&m.addressV===0).map(m=>m.resource.url));
        for(let layer=0;layer<files.length;layer++){
          const image=images[layer],maximum=Math.floor(Math.log2(Math.max(image.width,image.height))),sourceMaximum=Math.min(maximum,this.authoredMipChains.get(files[layer])?.levels.length??maximum);
          for(let level=0;level<=Math.floor(Math.log2(Math.max(width,height)));level++){
            const {sourceLevel,sw,sh,rw,rh,w,h,hardware}=LocalScene.terrainLevel(image.width,image.height,width,height,level,sourceMaximum,hardwareFiles.has(files[layer])),pixels=new Uint8Array(sw*sh*4);
            gl.bindFramebuffer(gl.FRAMEBUFFER,read);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,this.textures.get(files[layer]),sourceLevel);
            if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('Terrain source bitmap readback unavailable');
            pixelTransfer(gl,'pack',()=>gl.readPixels(0,0,sw,sh,gl.RGBA,gl.UNSIGNED_BYTE,pixels));gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.bindTexture(target,texture);
            const fit=data=>rw===sw&&rh===sh?data:LocalScene.averagePixels(data,sw,sh,rw,rh),color=fit(pixels);
            pixelTransfer(gl,'unpack',()=>gl.texSubImage3D(target,level,0,0,layer,hardware?w:rw,hardware?h:rh,1,gl.RGBA,gl.UNSIGNED_BYTE,hardware?LocalScene.repeatPixels(color,rw,rh,w,h):color));
            const linearLayer=linearLayers.get(files[layer]);
            if(linearLayer!==undefined){const decoded=fit(LocalScene.linearizePixels(pixels));pixelTransfer(gl,'unpack',()=>gl.texSubImage3D(target,level,0,0,linearLayer,hardware?w:rw,hardware?h:rh,1,gl.RGBA,gl.UNSIGNED_BYTE,hardware?LocalScene.repeatPixels(decoded,rw,rh,w,h):decoded));}
          }
          await this.uploadArrayAuthoredMips(url,files[layer],texture,width,height,layer,image.width,image.height,linearLayers.get(files[layer]));this.assertActive();
        }
        const slots=new Map(terrain.maps.map((m,i)=>[m.name,i]));
        libraries.set(libraryKey,{texture,width,height,linearLayers});this.terrainArrays.set(material.terrain,{texture,width,height,linearLayers,slots,images:terrain.maps.map(m=>{const index=files.indexOf(m.resource.url),image=images[index];return[index,image.width,image.height,m.resource.gamma];})});
      }
      this.terrainStatus={materials:this.scene.materials.filter(m=>m.terrain).length,arrayBytes:Math.round(bytes),authored:true};
      gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.activeTexture(gl.TEXTURE0);const error=gl.getError();if(error)throw Error('Terrain array upload failed ('+error+')');
    }
    static repeatPixels(source,sw,sh,width,height){
      if(sw===width&&sh===height)return source;
      const result=new Uint8Array(width*height*4);for(let y=0;y<height;y++){const row=source.subarray(y%sh*sw*4,(y%sh+1)*sw*4);for(let x=0;x<width;x+=sw)result.set(row,(y*width+x)*4);}return result;
    }
    // One terrain array level for one layer. The layer's region is its own size at that level (rw x rh);
    // tiled (hardware-addressed) layers repeat it across the level. Native samplers clamp at the
    // bitmap's last authored mip, so past the chain the region is filled from that mip (sourceLevel)
    // box-averaged down to the region: uploading the whole mip overflowed the level and left it zero.
    static terrainLevel(imageWidth,imageHeight,width,height,level,sourceMaximum,tiled){
      const sourceLevel=Math.min(level,sourceMaximum),sw=Math.max(1,imageWidth>>sourceLevel),sh=Math.max(1,imageHeight>>sourceLevel);
      const rw=Math.max(1,imageWidth>>level),rh=Math.max(1,imageHeight>>level),w=Math.max(1,width>>level),h=Math.max(1,height>>level);
      return {sourceLevel,sw,sh,rw,rh,w,h,hardware:!!tiled&&w%rw===0&&h%rh===0};
    }
    // Box average of whole source texels onto a grid no larger than the source.
    static averagePixels(source,sw,sh,width,height){
      const result=new Uint8Array(width*height*4);
      for(let y=0;y<height;y++){const y0=Math.floor(y*sh/height),y1=Math.max(y0+1,Math.floor((y+1)*sh/height));
        for(let x=0;x<width;x++){const x0=Math.floor(x*sw/width),x1=Math.max(x0+1,Math.floor((x+1)*sw/width)),count=(x1-x0)*(y1-y0);
          for(let c=0;c<4;c++){let sum=0;for(let sy=y0;sy<y1;sy++)for(let sx=x0;sx<x1;sx++)sum+=source[(sy*sw+sx)*4+c];result[(y*width+x)*4+c]=Math.round(sum/count);}}}
      return result;
    }
    static linearizePixels(source){
      const lut=LocalScene.linearColorLut??=Uint8Array.from({length:256},(_,i)=>Math.round((i<=10?i/255/12.92:((i/255+.055)/1.055)**2.4)*255));
      const result=source.slice();for(let i=0;i<result.length;i+=4){result[i]=lut[result[i]];result[i+1]=lut[result[i+1]];result[i+2]=lut[result[i+2]];}return result;
    }
    async uploadArrayAuthoredMips(url,file,texture,width,height,layer,sw,sh,linearLayer){
      const chain=this.authoredMipChains?.get(file);if(!chain)return;
      if(chain.schema!=='mcc-authored-mips/v1'||chain.format!=='BGRA8'||chain.baseWidth!==sw||chain.baseHeight!==sh||!/^mips-\d+\.bin$/.test(chain.file))throw Error('Invalid terrain mip chain');
      const response=await fetch(new URL(chain.file,url));if(!response.ok)throw Error('Missing terrain mip data');const raw=new Uint8Array(await response.arrayBuffer()),gl=this.gl;this.assertActive();gl.bindTexture(gl.TEXTURE_2D_ARRAY,texture);
      for(let index=0;index<chain.levels.length;index++){
        const level=chain.levels[index],bgra=raw.subarray(level.offset,level.offset+level.bytes);
        if(bgra.byteLength!==level.width*level.height*4||level.width!==Math.max(1,sw>>(index+1))||level.height!==Math.max(1,sh>>(index+1)))throw Error('Invalid terrain mip layout');
        const digest=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bgra))].map(v=>v.toString(16).padStart(2,'0')).join('');this.assertActive();if(digest!==level.sha256)throw Error('Terrain mip integrity mismatch');gl.bindTexture(gl.TEXTURE_2D_ARRAY,texture);
        const rgba=new Uint8Array(bgra.length);for(let i=0;i<bgra.length;i+=4){rgba[i]=bgra[i+2];rgba[i+1]=bgra[i+1];rgba[i+2]=bgra[i];rgba[i+3]=bgra[i+3];}
        const w=Math.max(1,width>>(index+1)),h=Math.max(1,height>>(index+1));checkedTextureUpload(gl,file+' terrain mip '+(index+1),()=>gl.texSubImage3D(gl.TEXTURE_2D_ARRAY,index+1,0,0,layer,w,h,1,gl.RGBA,gl.UNSIGNED_BYTE,LocalScene.repeatPixels(rgba,level.width,level.height,w,h)));
        if(linearLayer!==undefined){const decoded=LocalScene.linearizePixels(rgba);checkedTextureUpload(gl,file+' linear terrain mip '+(index+1),()=>gl.texSubImage3D(gl.TEXTURE_2D_ARRAY,index+1,0,0,linearLayer,w,h,1,gl.RGBA,gl.UNSIGNED_BYTE,LocalScene.repeatPixels(decoded,level.width,level.height,w,h)));}
      }
    }
    bindTerrain(program,material,gl){
      const packed=this.terrainArrays?.get(material.terrain),enabled=!!packed&&this.nativeTerrainEnabled!==false;
      gl.uniform1i(this.uniform(program,'nativeTerrain'),enabled?1:0);if(!enabled)return;gl.uniform1i(this.uniform(program,'terrainSampleCount'),17);
      const {args,options}=this.nativeMaterialCache.get(material),maps=material.terrain.maps,scalar=(name,fallback)=>args.get(name)?.[0]??fallback;
      const active=[0,1,2,3].map(i=>options.get('material_'+i)!=='off'&&options.has('material_'+i)?1:0),dynamic=options.get('blending');
      if(!['morph','dynamic_morph'].includes(dynamic)||active.every(a=>!a))throw Error('Unsupported authored terrain permutation');
      gl.activeTexture(gl.TEXTURE13);gl.bindTexture(gl.TEXTURE_2D_ARRAY,packed.texture);gl.uniform1i(this.uniform(program,'materialArray'),13);
      gl.uniform2f(this.uniform(program,'terrainArraySize'),packed.width,packed.height);
      gl.uniform4fv(this.uniform(program,'terrainActive'),active);gl.uniform1i(this.uniform(program,'terrainDynamic'),dynamic==='dynamic_morph'?1:0);gl.uniform1i(this.uniform(program,'terrainTransfer'),this.nativeMaterialTransferEnabled?1:0);
      gl.uniform4fv(this.uniform(program,'terrainDynamicMaterial'),args.get('dynamic_material')||[0,0,0,0]);gl.uniform2f(this.uniform(program,'terrainTransition'),scalar('transition_sharpness',1),scalar('transition_threshold',0));
      gl.uniform1f(this.uniform(program,'terrainTint'),scalar('global_albedo_tint',1));gl.uniform1f(this.uniform(program,'terrainMipBias'),0);gl.uniform1i(this.uniform(program,'terrainDetailBump'),active.reduce((a,b)=>a+b,0)<4?1:0);
      if(!packed.slots.has('blend_map')&&active.reduce((a,b)=>a+b,0)!==1)throw Error('Missing terrain blend map');gl.uniform1i(this.uniform(program,'terrainBlend'),packed.slots.get('blend_map')??-1);
      for(let i=0;i<maps.length;i++){
        const m=maps[i];if(m.addressU>5||m.addressV>5||m.filter>6)throw Error('Unsupported terrain sampler state');
        gl.uniform4fv(this.uniform(program,'terrainTransform['+i+']'),m.transform);gl.uniform4fv(this.uniform(program,'terrainImage['+i+']'),packed.images[i]);gl.uniform4fv(this.uniform(program,'terrainAddress['+i+']'),[m.addressU,m.addressV,m.filter,m.resource.gamma!==1&&packed.linearLayers.has(m.resource.url)?packed.linearLayers.get(m.resource.url)+1:0]);
      }
      for(let i=0;i<4;i++){
        const names=['base_map','detail_map','bump_map','detail_bump'].map(n=>n+'_m_'+i),indices=names.map(n=>packed.slots.get(n)??-1);
        // Diffuse detail is optional in authored self-illum terrain layers.
        // Base color and bump remain required; the shader uses neutral white
        // when the optional detail slot is absent.
        const variant=options.get('material_'+i);
        if(active[i]&&(indices[0]<0||indices[2]<0||(indices[1]<0&&variant!=='diffuse_plus_specular_plus_self_illum')))throw Error('Missing authored terrain layer');
        const spec=variant?.startsWith('diffuse_plus_specular');
        gl.uniform4iv(this.uniform(program,'terrainLayers['+i+']'),indices);
        gl.uniform4fv(this.uniform(program,'terrainLighting['+i+']'),[spec?scalar('diffuse_coefficient_m_'+i,1):1,scalar('specular_coefficient_m_'+i,0),scalar('specular_power_m_'+i,1),scalar('fresnel_curve_steepness_m_'+i,5)]);
        gl.uniform4fv(this.uniform(program,'terrainSpecular['+i+']'),[scalar('analytical_specular_contribution_m_'+i,0),scalar('area_specular_contribution_m_'+i,0),scalar('environment_specular_contribution_m_'+i,0),spec?1:0]);
        gl.uniform4fv(this.uniform(program,'terrainSpecTint['+i+']'),[...(args.get('specular_tint_m_'+i)||[1,1,1]).slice(0,3),scalar('albedo_specular_tint_blend_m_'+i,0)]);
      }
    }

    async uploadAuthoredMips(url,file,texture,srgb,image){
      const chain=this.authoredMipChains?.get(file);if(!chain)return false;
      if(chain.schema!=='mcc-authored-mips/v1'||chain.format!=='BGRA8'||!/^mips-\d+\.bin$/.test(chain.file)||!Array.isArray(chain.levels)||chain.levels.length<1||chain.levels.length>12||!this.scene.textureIdentities?.[file]||!image||chain.baseWidth!==image.width||chain.baseHeight!==image.height)throw Error('Invalid authored mip manifest');
      const response=await fetch(new URL(chain.file,url));if(!response.ok)throw Error('Missing authored mip data');const raw=new Uint8Array(await response.arrayBuffer());
      const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',raw)),b=>b.toString(16).padStart(2,'0')).join('');this.assertActive();if(hash!==chain.sha256)throw Error('Authored mip hash mismatch');
      const gl=this.gl,internal=srgb?gl.SRGB8_ALPHA8:gl.RGBA;let offset=0,width=chain.baseWidth,height=chain.baseHeight;
      for(let i=0;i<chain.levels.length;i++){
        const level=chain.levels[i];if(!Number.isInteger(level.width)||!Number.isInteger(level.height)||!Number.isInteger(level.offset)||!Number.isInteger(level.bytes)||level.width<1||level.height<1||level.width>2048||level.height>2048||level.offset!==offset||level.bytes!==level.width*level.height*4||level.width!==Math.max(1,width>>1)||level.height!==Math.max(1,height>>1))throw Error('Invalid authored mip level');
        const source=raw.subarray(offset,offset+level.bytes);if(source.length!==level.bytes)throw Error('Truncated authored mip level');const levelHash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',source)),b=>b.toString(16).padStart(2,'0')).join('');this.assertActive();if(levelHash!==level.sha256)throw Error('Authored mip level hash mismatch');
        const rgba=new Uint8Array(source);for(let p=0;p<rgba.length;p+=4){const blue=rgba[p];rgba[p]=rgba[p+2];rgba[p+2]=blue;}
        gl.bindTexture(gl.TEXTURE_2D,texture);checkedTextureUpload(gl,file+' mip '+(i+1),()=>gl.texImage2D(gl.TEXTURE_2D,i+1,internal,level.width,level.height,0,gl.RGBA,gl.UNSIGNED_BYTE,rgba));
        offset+=level.bytes;width=level.width;height=level.height;
      }
      if(offset!==raw.length)throw Error('Extra authored mip bytes');gl.bindTexture(gl.TEXTURE_2D,texture);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAX_LEVEL,chain.levels.length);return true;
    }
    async uploadMaterialColorView(url,file,srgb){
      if(this.scene.surfaceTextures?.[file]){
        const key=(srgb?'srgb:':'legacy:')+file;if(this.textures.has(key))return;
        const {loadSurfaceDds}=await import('./surface-texture-prototype.js');
        this.textures.set(key,await loadSurfaceDds(this,url,file,srgb));return;
      }
      if(!/^texture-\d+\.png$/.test(file))throw Error('Invalid native texture path');const key=(srgb?'srgb:':'legacy:')+file;if(this.textures.has(key))return;
      const gl=this.gl,img=await decodedTexture(new URL(file,url).href,this.scene.textureIdentities?.[file],{cacheHits:0});const texture=this.keep('Texture',gl.createTexture());gl.bindTexture(gl.TEXTURE_2D,texture);checkedTextureUpload(gl,key,()=>gl.texImage2D(gl.TEXTURE_2D,0,srgb?gl.SRGB8_ALPHA8:gl.RGBA8,gl.RGBA,gl.UNSIGNED_BYTE,img));const authoredMips=await this.uploadAuthoredMips(url,file,texture,srgb,img);this.assertActive();if(!authoredMips){gl.bindTexture(gl.TEXTURE_2D,texture);checkedTextureUpload(gl,key+' mipmap',()=>gl.generateMipmap(gl.TEXTURE_2D));}gl.bindTexture(gl.TEXTURE_2D,texture);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);this.textures.set(key,texture);
    }
    async prepareLegacyMaterialTransfer(url){for(const file of this.primarySrgbFiles||[])await this.uploadMaterialColorView(url,file,false);}
    async prepareNativeMaterialTransfer(url){
      // Opt-in diagnostics only. Keep normal/opacity textures and shared cache
      // identities untouched; native color views need decode BEFORE filtering.
      const gl=this.gl,files=new Set(this.scene.materials.flatMap(m=>[m.baseMap,m.baseMaskedMap,m.detailMap,m.detail2Map,m.detailOverlayMap].filter(t=>t&&t.gamma!==1).map(t=>t.url)));
      for(const file of files)await this.uploadMaterialColorView(url,file,true);
      this.nativeMaterialTransferEnabled=true;
      this.nativeDeferredQuantizationEnabled=true;
    }
    environmentFallback(){
      if(this.blackEnvironment)return this.blackEnvironment;
      const gl=this.gl,t=this.keep('Texture',gl.createTexture());gl.activeTexture(gl.TEXTURE9);gl.bindTexture(gl.TEXTURE_CUBE_MAP,t);
      for(let face=0;face<6;face++)pixelTransfer(gl,'unpack',()=>gl.texImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X+face,0,gl.RGBA8,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(4)));
      gl.texParameteri(gl.TEXTURE_CUBE_MAP,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_CUBE_MAP,gl.TEXTURE_MAG_FILTER,gl.LINEAR);return this.blackEnvironment=t;
    }
    loadSingleProbes(){
      this.singleProbes=new Map();
      const selected=new Set(this.scene.parts.map(p=>p.singleProbe??-1).filter(i=>i>=0));
      if(!selected.size)return;
      const data=this.scene.lightingSpatial?.lightmaps.find(m=>m.bsp===this.scene.lighting.singleProbeBsp);
      if(!data||!globalThis.Halo3Probes||!globalThis.Halo3ActorLighting)throw Error('Authored single-probe data and native decoder required');
      for(const index of selected){
        if(!Number.isInteger(index)||!data.singleProbes[index])throw Error('Invalid authored single-probe binding');
        const probe=globalThis.Halo3Probes.decodeFixedProbe(data.singleProbes[index],[0,0,0]);
        const packet=globalThis.Halo3ActorLighting.packet(probe,{minimumLighting:0,debugMode:0});
        if(![...packet.lighting,...packet.dominant].every(Number.isFinite))throw Error('Nonfinite authored single-probe lighting');
        this.singleProbes.set(index,{...packet,probe});
      }
    }
    bindSingleProbe(program,index){
      const packet=this.singleProbes?.get(index),enabled=!!packet&&this.nativeSingleProbesEnabled!==false;
      this.gl.uniform1i(this.uniform(program,'singleProbeEnabled'),enabled?1:0);
      if(enabled){this.gl.uniform4fv(this.uniform(program,'singleProbeLighting[0]'),packet.lighting);this.gl.uniform3fv(this.uniform(program,'singleProbeDirection'),packet.probe.direction);this.gl.uniform3fv(this.uniform(program,'singleProbeIntensity'),packet.probe.intensity);}
    }
    async loadLighting(url,get){
      const l=this.scene.lighting;if(!l||l.schema!=='mcc-baked-diffuse/v1'||l.vertexStride!==18)throw Error('Prepared map has no baked lighting; prepare it again');
      if(!Array.isArray(l.ranges)||l.ranges.length!==5||l.ranges.some(n=>!Number.isFinite(n)||n<0))throw Error('Invalid lighting ranges');
      const data=await get(l.vertices,true);finiteStream(data,this.scene.vertexCount*72,'Lighting vertex stream does not match geometry');
      const decoded=await Promise.all(l.atlases.map(async atlas=>{
        const sets=await Promise.all(['coefficients','intensity'].map(async (kind,a)=>{
          const set=atlas[kind];if(set.files.length!==(a===0?8:2)||set.width<1||set.height<1||set.width>4096||set.height>4096)throw Error('Invalid baked atlas dimensions');
          const images=[];for(const file of set.files){if(!/^lighting-[0-9]+-(coeff|intensity)-[0-9]+\.png$/.test(file))throw Error('Invalid lighting image path');const record=this.preparedSource||sourceRecord(url,this.scene.sourceMapHash),img=await decodedAtlas(record,new URL(file,url).href,set.width,set.height);images.push(img);}return {set,images};
        }));return {index:atlas.index,sets};
      }));
      const gl=this.gl;this.lightArrays=new Map();
      const upload=(unit,width,height,images)=>{const texture=this.keep('Texture',gl.createTexture());gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D_ARRAY,texture);pixelTransfer(gl,'unpack',()=>{gl.texImage3D(gl.TEXTURE_2D_ARRAY,0,gl.RGBA8,width,height,Math.max(1,images.length),0,gl.RGBA,gl.UNSIGNED_BYTE,null);for(let layer=0;layer<images.length;layer++)gl.texSubImage3D(gl.TEXTURE_2D_ARRAY,0,0,0,layer,width,height,1,gl.RGBA,gl.UNSIGNED_BYTE,images[layer]);});for(const p of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D_ARRAY,p,gl.CLAMP_TO_EDGE);for(const p of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D_ARRAY,p,gl.LINEAR);return texture;};
      this.lightArrays.set(-1,[upload(5,1,1,[]),upload(6,1,1,[])]);
      for(const atlas of decoded)this.lightArrays.set(atlas.index,atlas.sets.map(({set,images},a)=>upload(5+a,set.width,set.height,images)));
      for(const part of this.scene.parts)if(part.lightAtlas>=0&&!this.lightArrays.has(part.lightAtlas))throw Error('Missing lighting atlas binding');
      gl.bindVertexArray(this.vao);gl.bindBuffer(gl.ARRAY_BUFFER,this.keep('Buffer',gl.createBuffer()));gl.bufferData(gl.ARRAY_BUFFER,data,gl.STATIC_DRAW);for(let i=0;i<6;i++){gl.enableVertexAttribArray(3+i);gl.vertexAttribPointer(3+i,3,gl.FLOAT,false,72,i*12);}gl.activeTexture(gl.TEXTURE0);
      const error=gl.getError();if(error)throw Error('Baked lighting GPU upload failed ('+error+')');this.bakedEnabled=true;
    }
    static meterExposure(pixels){
      const logs=[];for(let i=0;i<pixels.length;i+=4)if(pixels[i+3]>0)logs.push(pixels[i]/255*24-12);
      if(logs.length<16)return 1;logs.sort((a,b)=>a-b);
      // Trim extreme dark/bright tails so small lamps and unlit undersides cannot dominate adaptation.
      const middle=logs.slice(Math.floor(logs.length*.1),Math.ceil(logs.length*.9));
      const mean=middle.reduce((a,b)=>a+b,0)/middle.length,highlight=2**logs[Math.floor(logs.length*.95)];
      return Math.max(.25,Math.min(32,.18/(2**mean),1.25/highlight));
    }
    static adaptExposure(current,target,seconds){
      // Adapt in stops, with a time constant and speed limit. Never jump after a stalled/hidden frame.
      const dt=Math.max(0,Math.min(.05,seconds)),ev=Math.log2(current),delta=Math.log2(target)-ev;
      if(Math.abs(delta)<.001)return target;
      const step=delta*(1-Math.exp(-dt/1.1)),limit=1.5*dt;
      return 2**(ev+Math.max(-limit,Math.min(limit,step)));
    }
    static meterDue(pending,lastTime,now){return !pending&&(!lastTime||now-lastTime>250);}
    targetExposure(value){
      value=this.limitExposureTarget(value);
      if(this.exposureTarget===undefined){this.autoExposure=value;this.exposureTarget=value;}
      else if(Math.abs(Math.log2(value/this.exposureTarget))>.05)this.exposureTarget=value;
    }
    // Bound the legacy meter by the actual inherited camera tag, rather than
    // allowing its generic percentile target to escape the map's native EVs.
    // This is not the still-unfinished native temporal exposure driver.
    static exposurePolicy(authored,spatial,location){
      if(authored?.schema!=='mcc-camera-fx-audit/v1'||!Array.isArray(authored.bsps))return null;
      let palette=null,clusterTag=null;
      const resolve=ref=>{if(!ref?.valid)return null;const tag=authored.tags.find(t=>t.id===ref.id);if(!tag)throw Error('Native exposure tag missing');return tag;};
      if(authored.bsps.some(b=>b.palette.length)){
        const bsp=spatial?.bsps.find(b=>b.index===location?.bsp),cluster=bsp?.clusters[location?.cluster];
        if(!cluster)return null;
        const entries=authored.bsps.find(b=>b.tag===bsp.tag)?.palette;if(!entries)return null;
        const index=cluster.cameraFx;if(!Number.isInteger(index))return null;
        if(index!==-1&&index!==255){palette=entries[index];if(!palette)throw Error('Native exposure palette index invalid');clusterTag=resolve(palette.reference);}
      }
      const view={fields:{exposure:{flags:7,strength:0}},exposureRange:[-6,6]};let tag=view;
      for(const next of [clusterTag,resolve(authored.scenarioDefault),resolve(authored.globalDefault)]){if(!(tag.fields.exposure.flags&1))break;if(next)tag=next;}
      let {flags,strength}=tag.fields.exposure,[minimum,maximum]=tag.exposureRange;
      if(palette&&tag!==view){if(palette.Flags&1){strength=palette.Exposure;flags&=~4;}if(palette.Flags&2)flags|=4;if(palette.Flags&4){minimum=palette.Min;maximum=palette.Max;}}
      if(![minimum,maximum,strength].every(Number.isFinite)||minimum>maximum)throw Error('Native exposure range invalid');
      const f=Math.fround,factor=ev=>f(f(Math.pow(2,f(ev)))/f(1.4938015937805176));
      return {tag:tag.tag??'native-view-default',automatic:!!(flags&4),minimum:factor(minimum),maximum:factor(maximum),fixed:factor(Math.max(minimum,Math.min(maximum,strength))),stops:[minimum,maximum],scope:'Authored native exposure envelope with default script/display factors; legacy meter/adaptation still approximate'};
    }
    limitExposureTarget(value){const p=this.nativeExposurePolicy;return !p?value:p.automatic?Math.max(p.minimum,Math.min(p.maximum,value)):p.fixed;}
    enqueueMeterReadback(key){
      if(this.meterPending)return false;
      const gl=this.gl,previous=gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING);
      this.meterPack??=this.keep('Buffer',gl.createBuffer());
      try{
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER,this.meterPack);gl.bufferData(gl.PIXEL_PACK_BUFFER,this.meterPixels.byteLength,gl.STREAM_READ);
        gl.readPixels(0,0,64,64,gl.RGBA,gl.UNSIGNED_BYTE,0);
        const sync=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);if(!sync)throw Error('Exposure meter fence unavailable');
        this.meterPending={key,sync};gl.flush();return true;
      }finally{gl.bindBuffer(gl.PIXEL_PACK_BUFFER,previous);}
    }
    pollMeterReadback(){
      const pending=this.meterPending;if(!pending)return null;
      const gl=this.gl,status=gl.clientWaitSync(pending.sync,0,0);
      if(status===gl.TIMEOUT_EXPIRED)return null;
      if(status===gl.WAIT_FAILED){gl.deleteSync(pending.sync);this.meterPending=null;throw Error('Exposure meter readback failed');}
      const previous=gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING);
      try{gl.bindBuffer(gl.PIXEL_PACK_BUFFER,this.meterPack);gl.getBufferSubData(gl.PIXEL_PACK_BUFFER,0,this.meterPixels);}
      finally{gl.bindBuffer(gl.PIXEL_PACK_BUFFER,previous);gl.deleteSync(pending.sync);this.meterPending=null;}
      return {key:pending.key,target:LocalScene.meterExposure(this.meterPixels)};
    }
    collectMeterReadback(){
      // Read the completed older meter before submitting this frame's passes.
      // getBufferSubData is synchronous even after its fence has signalled;
      // doing it after new draws can flush and wait on unrelated current work.
      this.completedMeterReadback??=this.pollMeterReadback();
    }
    // P-11: depth-only sun-shadow submission (reruns whenever a machine moves).
    // CULL_FACE and the TEXTURE7 opacity binding/uniforms are the only state
    // this loop changes, so repeated identical enable/disable, activeTexture,
    // bindTexture and uniform writes are skipped: every drawElements sees the
    // same GL state as the former per-part bindOpacity.
    // draw() already ran assertActive/requireReady(this.shadow) this frame.
    // P-15: DEPTH_FUNC is not client-cached by Chromium's WebGL; getParameter is
    // a synchronous GPU-process round trip behind the frame's queued commands.
    // Same contract as native-object-lighting.js trackedDepthFunction: WebGL can
    // change it only via depthFunc() on this context, so record valid calls after
    // one initial query; context loss/restore or an invalid enum re-queries.
    trackedDepthFunction(){
      const gl=this.gl,trackers=LocalScene.depthFunctionTrackers??=new WeakMap();let t=trackers.get(gl);
      if(!t){const original=gl.depthFunc;if(typeof original!=='function')return gl.getParameter(gl.DEPTH_FUNC);
        t={value:null};trackers.set(gl,t);const valid=new Set([0x0200,0x0201,0x0202,0x0203,0x0204,0x0205,0x0206,0x0207]);
        gl.depthFunc=function(func){const result=original.call(this===undefined||this===globalThis?gl:this,func);t.value=valid.has(func)&&!gl.isContextLost?.()?func:null;return result;};
        const invalidate=()=>{t.value=null;};gl.canvas?.addEventListener?.('webglcontextlost',invalidate);gl.canvas?.addEventListener?.('webglcontextrestored',invalidate);}
      if(t.value===null||gl.isContextLost?.())t.value=gl.getParameter(gl.DEPTH_FUNC);
      return t.value;
    }
    // P-16: the sun-shadow target is depth-only (no color buffers, LESS,
    // writes on, one polygon offset, alpha-test discard per fragment), so its
    // result is the per-texel minimum over all submitted fragments and does not
    // depend on submission order. Parts are therefore grouped by the state they
    // need (cull, opacity texture, tiling, cutoff; stable within a group) and
    // each group is one WEBGL_multi_draw call (= the same draws in sequence; the
    // program does not read gl_DrawID). TEXTURE7 is left bound to the texture the
    // source order would have left; shadow-program uniforms are rewritten through
    // the deduplicating material proxy before any shadow draw reads them.
    shadowState(material){const t=material.opacityMap||material.baseMap;return {url:t?.url||'',texture:this.textures.get(t?.url||''),tile:t?.tiling||[1,1],cutoff:material.alphaMode==='clip'?(Number.isFinite(material.alphaCutoff)?material.alphaCutoff:.5):0};}
    shadowCasterParts(parts){
      if(!this.decorators)return parts;
      const cache=this.shadowCasterLists??=new WeakMap(),previous=cache.get(parts);
      if(previous&&previous.source.length===parts.length&&parts.every((part,i)=>part===previous.source[i]&&!!part.decoratorBlock===previous.excluded[i]))return previous.parts;
      const filtered=parts.filter(part=>!part.decoratorBlock);
      cache.set(parts,{source:parts.slice(),excluded:parts.map(part=>!!part.decoratorBlock),parts:filtered});return filtered;
    }
    shadowInputsMatch(inputs,parts,materials){
      if(!inputs||inputs.length!==parts.length)return false;
      for(let i=0;i<parts.length;i++){
        const part=parts[i],saved=inputs[i],material=materials[part.material],texture=material?.opacityMap||material?.baseMap,tile=texture?.tiling;
        if(saved.part!==part||saved.start!==part.start||saved.count!==part.count||saved.index!==part.material||saved.twoSided!==!!part.twoSided||saved.material!==material||saved.alpha!==material?.alphaMode||!Object.is(saved.cutoff,material?.alphaCutoff)||saved.url!==(texture?.url||''))return false;
        if(saved.tile.length!==(tile?.length??2))return false;
        for(let k=0;k<saved.tile.length;k++)if(!Object.is(saved.tile[k],tile?tile[k]:1))return false;
      }return true;
    }
    shadowSubmission(shadowParts){
      const cache=this.shadowSubmissions??=new WeakMap(),materials=this.scene.materials,cached=cache.get(shadowParts);
      if(cached&&cached.materials===materials&&this.shadowInputsMatch(cached.inputs,shadowParts,materials))return cached;
      const rows=[],inputs=[],textureIds=new Map(),tileIds=new Map();let last=null;
      for(let i=0;i<shadowParts.length;i++){const part=shadowParts[i],material=materials[part.material]||{},texture=material.opacityMap||material.baseMap;
        inputs.push({part,start:part.start,count:part.count,index:part.material,twoSided:!!part.twoSided,material:materials[part.material],alpha:material.alphaMode,cutoff:material.alphaCutoff,url:texture?.url||'',tile:Array.from(texture?.tiling||[1,1])});
        if(material.alphaMode==='additive'||material.alphaMode==='blend')continue;
        const state=this.shadowState(material),tileKey=state.tile.join(',');if(!textureIds.has(state.url))textureIds.set(state.url,textureIds.size);if(!tileIds.has(tileKey))tileIds.set(tileKey,tileIds.size);
        rows.push({part,material,state,cull:!part.twoSided,key:[part.twoSided?1:0,textureIds.get(state.url),tileIds.get(tileKey),state.cutoff],index:i});last=state;}
      rows.sort((a,b)=>{for(let k=0;k<4;k++)if(a.key[k]!==b.key[k])return a.key[k]<b.key[k]?-1:1;return a.index-b.index;});
      const groups=[];for(const row of rows){const g=groups.at(-1);if(g&&g.cull===row.cull&&g.state.url===row.state.url&&g.state.cutoff===row.state.cutoff&&g.state.tile.length===row.state.tile.length&&g.state.tile.every((v,i)=>v===row.state.tile[i]))g.parts.push(row.part);else groups.push({cull:row.cull,state:row.state,parts:[row.part]});}
      for(const g of groups){g.counts=Int32Array.from(g.parts,p=>p.count);g.offsets=Int32Array.from(g.parts,p=>p.start*4);}
      const entry={materials,inputs,length:shadowParts.length,groups,finalUrl:last?last.url:null,anyDraw:!!last,draws:rows.length};cache.set(shadowParts,entry);return entry;
    }
    staticMachineShadowPartition(parts,key){
      const materials=this.scene.materials,indices=this.sourceIndices,vertices=this.sourceVertices,revision=this.staticShadowGeometryRevision||0,ownership=this.machineShadowOwnershipRevision||0;
      let plan=this.staticMachineShadowPlan;
      if(plan&&plan.key===key&&plan.scene===this.scene&&plan.indices===indices&&plan.vertices===vertices&&plan.vertexBuffer===this.vertexBuffer&&plan.vao===this.vao&&plan.program===this.shadow&&plan.revision===revision&&plan.ownership===ownership&&plan.materials===materials&&this.shadowInputsMatch(plan.inputs,parts,materials)&&plan.textures.every(([url,texture])=>this.textures.get(url)===texture))return plan;
      // Classify by the actual index references, not scenario labels: an
      // otherwise-static part can alias a vertex uploaded by a machine. The
      // mask exists only during rebuild; retained state is bounded by parts.
      const moving=new Uint8Array(vertices.length/8);
      for(const ranges of this.machineShadowOwners.values())for(const {first,count}of ranges){if(first+count>moving.length)throw Error('Machine shadow source changed');moving.fill(1,first,first+count);}
      const stationary=[],dynamic=[];
      for(const part of parts){
        if(!Number.isInteger(part.start)||!Number.isInteger(part.count)||part.start<0||part.count<0||part.start+part.count>indices.length)throw Error('Invalid shadow part index range');
        let touched=false;for(let i=part.start;i<part.start+part.count;i++){const vertex=indices[i];if(vertex>=moving.length)throw Error('Invalid shadow vertex index');if(moving[vertex]){touched=true;break;}}
        (touched?dynamic:stationary).push(part);
      }
      const submission=this.shadowSubmission(parts),textures=new Map();for(const input of submission.inputs)textures.set(input.url,this.textures.get(input.url));
      plan={key,scene:this.scene,indices,vertices,vertexBuffer:this.vertexBuffer,vao:this.vao,program:this.shadow,revision,ownership,materials,inputs:submission.inputs,textures:[...textures],stationary,dynamic,valid:false};
      this.staticMachineShadowPlan=plan;return plan;
    }
    staticMachineShadowTarget(){
      if(this.staticMachineShadowBuffer)return this.staticMachineShadowBuffer;
      const gl=this.gl,read=gl.getParameter(gl.READ_FRAMEBUFFER_BINDING),draw=gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING),renderbuffer=gl.getParameter(gl.RENDERBUFFER_BINDING);
      try{
        const depth=this.keep('Renderbuffer',gl.createRenderbuffer()),framebuffer=this.keep('Framebuffer',gl.createFramebuffer());
        gl.bindRenderbuffer(gl.RENDERBUFFER,depth);gl.renderbufferStorage(gl.RENDERBUFFER,gl.DEPTH_COMPONENT24,1024,1024);
        gl.bindFramebuffer(gl.FRAMEBUFFER,framebuffer);gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.RENDERBUFFER,depth);gl.drawBuffers([gl.NONE]);gl.readBuffer(gl.NONE);
        if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('Static machine shadow map unavailable');
        return this.staticMachineShadowBuffer={framebuffer,depth};
      }finally{gl.bindRenderbuffer(gl.RENDERBUFFER,renderbuffer);gl.bindFramebuffer(gl.READ_FRAMEBUFFER,read);gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,draw);}
    }
    restoreShadowSubmissionState(shadowParts,planParts,multi){
      const gl=this.gl,ugl=this.materialUniformGL();let state,cull,finalUrl;
      if(multi){const submission=this.shadowSubmission(planParts),last=submission.groups.at(-1);if(!last)return;state=last.state;cull=last.cull;finalUrl=submission.finalUrl;
        if(planParts!==shadowParts)for(let i=shadowParts.length-1;i>=0;i--){const m=this.scene.materials[shadowParts[i].material]||{};if(m.alphaMode!=='additive'&&m.alphaMode!=='blend'){finalUrl=(m.opacityMap||m.baseMap)?.url||'';break;}}
      }else{for(let i=shadowParts.length-1;i>=0;i--){const part=shadowParts[i],m=this.scene.materials[part.material]||{};if(m.alphaMode!=='additive'&&m.alphaMode!=='blend'){state=this.shadowState(m);cull=!part.twoSided;finalUrl=state.url;break;}}if(!state)return;}
      cull?gl.enable(gl.CULL_FACE):gl.disable(gl.CULL_FACE);ugl.activeTexture(gl.TEXTURE7);ugl.bindTexture(gl.TEXTURE_2D,this.textures.get(finalUrl));
      ugl.uniform1i(this.uniform(this.shadow,'opacityMap'),7);ugl.uniform2fv(this.uniform(this.shadow,'opacityTile'),state.tile);ugl.uniform1f(this.uniform(this.shadow,'alphaCutoff'),state.cutoff);
    }
    drawStaticMachineShadows(shadowParts,planParts,key){
      if(window.HaloPrototype?.staticMachineShadows!==true||!this.machineShadowOwners?.size)return false;
      const gl=this.gl;
      // The original pass inherits these states. Restrict composition to the
      // depth-minimum case; integrations with partial clears or other tests keep
      // the original draw path. Polygon offset, cull/front-face and clear value
      // are explicitly established by draw() before entering this method.
      if(!gl.isEnabled(gl.DEPTH_TEST)||!gl.getParameter(gl.DEPTH_WRITEMASK)||gl.isEnabled(gl.SCISSOR_TEST)||gl.isEnabled(gl.STENCIL_TEST)||gl.isEnabled(gl.RASTERIZER_DISCARD)||gl.isEnabled(gl.SAMPLE_COVERAGE)||gl.isEnabled(gl.SAMPLE_ALPHA_TO_COVERAGE))return false;
      const range=gl.getParameter(gl.DEPTH_RANGE),multi=this.multiDraw??=gl.getExtension('WEBGL_multi_draw')||false,parts=multi?planParts:shadowParts;
      const plan=this.staticMachineShadowPartition(parts,JSON.stringify([key,Array.from(this.lightView),Array.from(this.lightLow),Array.from(this.lightSize),Array.from(range)]));
      if(!plan.stationary.length)return false;
      const target=this.staticMachineShadowTarget(),read=gl.getParameter(gl.READ_FRAMEBUFFER_BINDING),draw=gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING);
      try{
        if(!plan.valid){gl.bindFramebuffer(gl.FRAMEBUFFER,target.framebuffer);gl.clear(gl.DEPTH_BUFFER_BIT);this.drawShadowParts(plan.stationary,plan.stationary);plan.valid=true;}
        // Identical single-sample DEPTH_COMPONENT24 images copy exactly. Start
        // from static depth on EVERY machine update so old machine positions
        // disappear, then take the minimum with current dynamic geometry.
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER,target.framebuffer);gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,this.fbo);
        gl.blitFramebuffer(0,0,1024,1024,0,0,1024,1024,gl.DEPTH_BUFFER_BIT,gl.NEAREST);
        this.drawShadowParts(plan.dynamic,plan.dynamic);this.restoreShadowSubmissionState(shadowParts,planParts,multi);
        const stats=this.staticMachineShadowStats??={builds:0,compositions:0};if(plan!==this.staticMachineShadowLastBuild){stats.builds++;this.staticMachineShadowLastBuild=plan;}stats.compositions++;stats.staticParts=plan.stationary.length;stats.dynamicParts=plan.dynamic.length;
        return true;
      }finally{gl.bindFramebuffer(gl.READ_FRAMEBUFFER,read);gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,draw);}
    }
    drawShadowParts(shadowParts,planParts=shadowParts){
      const gl=this.gl,ugl=this.materialUniformGL(),p=this.shadow,mapLocation=this.uniform(p,'opacityMap'),tileLocation=this.uniform(p,'opacityTile'),cutoffLocation=this.uniform(p,'alphaCutoff');
      const multi=this.multiDraw??=gl.getExtension('WEBGL_multi_draw')||false;
      if(!multi){
        // Source-order path (no extension): identical per-part state changes, redundant calls skipped.
        let lastCull=null,lastMaterial=null,bound=false,lastTexture=null;
        for(const part of shadowParts){
          const material=this.scene.materials[part.material]||{};if(material.alphaMode==='additive'||material.alphaMode==='blend')continue;
          const cull=!part.twoSided;if(cull!==lastCull){cull?gl.enable(gl.CULL_FACE):gl.disable(gl.CULL_FACE);lastCull=cull;}
          if(material!==lastMaterial){const s=this.shadowState(material);
            if(!bound){ugl.activeTexture(gl.TEXTURE7);ugl.bindTexture(gl.TEXTURE_2D,s.texture);bound=true;lastTexture=s.texture;}
            else if(s.texture!==lastTexture){ugl.bindTexture(gl.TEXTURE_2D,s.texture);lastTexture=s.texture;}
            ugl.uniform1i(mapLocation,7);ugl.uniform2fv(tileLocation,s.tile);ugl.uniform1f(cutoffLocation,s.cutoff);lastMaterial=material;}
          gl.drawElements(gl.TRIANGLES,part.count,gl.UNSIGNED_INT,part.start*4);
        }
        return;
      }
      // Camera grouping changes order as machines move, but never membership.
      // Reuse the depth-only plan from its stable source list while preserving
      // the exact final texture binding of the caller's original order.
      const submission=this.shadowSubmission(planParts);if(!submission.anyDraw)return;
      // Textures are resolved per frame by URL (uploads may replace them).
      let lastCull=null,lastTexture=null,first=true;
      for(const g of submission.groups){const texture=this.textures.get(g.state.url);
        if(g.cull!==lastCull){g.cull?gl.enable(gl.CULL_FACE):gl.disable(gl.CULL_FACE);lastCull=g.cull;}
        if(first){ugl.activeTexture(gl.TEXTURE7);ugl.bindTexture(gl.TEXTURE_2D,texture);lastTexture=texture;first=false;}
        else if(texture!==lastTexture){ugl.bindTexture(gl.TEXTURE_2D,texture);lastTexture=texture;}
        ugl.uniform1i(mapLocation,7);ugl.uniform2fv(tileLocation,g.state.tile);ugl.uniform1f(cutoffLocation,g.state.cutoff);
        if(g.parts.length===1)gl.drawElements(gl.TRIANGLES,g.counts[0],gl.UNSIGNED_INT,g.offsets[0]);else multi.multiDrawElementsWEBGL(gl.TRIANGLES,g.counts,0,gl.UNSIGNED_INT,g.offsets,0,g.parts.length);
      }
      let finalUrl=submission.finalUrl;
      if(planParts!==shadowParts)for(let i=shadowParts.length-1;i>=0;i--){const material=this.scene.materials[shadowParts[i].material]||{};if(material.alphaMode!=='additive'&&material.alphaMode!=='blend'){finalUrl=(material.opacityMap||material.baseMap)?.url||'';break;}}
      const finalTexture=this.textures.get(finalUrl);if(lastTexture!==finalTexture)ugl.bindTexture(gl.TEXTURE_2D,finalTexture);
    }
    bindOpacity(program,material,commandGL){
      const gl=commandGL||this.materialUniformGL(),t=material.opacityMap||material.baseMap;gl.activeTexture(gl.TEXTURE7);gl.bindTexture(gl.TEXTURE_2D,this.textures.get(t?.url||''));gl.uniform1i(this.uniform(program,'opacityMap'),7);gl.uniform2fv(this.uniform(program,'opacityTile'),t?.tiling||[1,1]);gl.uniform1f(this.uniform(program,'alphaCutoff'),material.alphaMode==='clip'?(Number.isFinite(material.alphaCutoff)?material.alphaCutoff:.5):0);
    }
    materialConfigKey(){return [this.nativeColorMaskEnabled,this.nativeCookEnabled,this.nativeNormalDetailEnabled,this.nativeAlbedoEnabled,this.nativeMaterialLightingEnabled,this.nativeMaterialTransferEnabled,this.nativeDeferredQuantizationEnabled,this.diagnosticOutput,this.nativeTangentFrameEnabled,this.stableNormalFrameEnabled,this.nativeEmissionEnabled,this.nativeDetailEmissionEnabled,this.nativeReflectionsEnabled,this.nativeTerrainEnabled].join('|');}
    surfaceMaterialConstants(){
      // This experiment specializes only material booleans which agree across
      // EVERY authored material, including sky/reflection variants. The existing
      // evaluator owns all decisions; recording it must not touch the GL state.
      // Live environment/animation sources retain the original uniform shader.
      if(this.nativeEnvironmentBindings?.size||this.nativeMaterialTransforms?.size||this.scene.parts.some(p=>p.sky&&this.scene.materials[p.material]?.nativeParameters?.animations?.length))return null;
      const names=new Set([...this.nativeShaderSources.fs.matchAll(/\buniform\s+bool\s+(\w+)\s*;/g)].map(m=>m[1])),constants=new Map(),materials=new Set(this.scene.materials);
      for(const variants of this.reflectionMaterials?.values()||[])for(const material of variants.values())materials.add(material);
      for(const part of this.scene.parts)if(part.sky)materials.add(this.skyMaterials?.get(part.material)||{...this.scene.materials[part.material],nativeSky:true});
      if(this.scene.parts.some(p=>p.material<0))materials.add({});
      const evaluator=Object.create(this);evaluator.uniform=(_program,name)=>name;evaluator.environmentFallback=()=>null;
      let first=true;
      for(const material of materials){
        const values=new Map(),noop=()=>{},record=new Proxy(this.gl,{get(target,name){if(name==='uniform1i')return (uniform,value)=>{if(names.has(uniform)&&(value===0||value===1))values.set(uniform,value===1);};return typeof target[name]==='function'?noop:target[name];}});
        // Unused/unsupported authored materials must not make an otherwise
        // drawable scene fail merely because preparation visited them.
        try{evaluator.evaluateSurfaceMaterial(null,material,record);}catch{return null;}
        if(first){for(const [name,value]of values)constants.set(name,value);first=false;}
        else for(const [name,value]of constants)if(!values.has(name)||values.get(name)!==value)constants.delete(name);
      }
      return constants;
    }
    prepareSurfaceSpecialization(key=this.materialConfigKey()){
      // Opt-in until packaged pixel comparisons and pass timing establish an
      // improvement. Original shader sources also remain the actor/depth source.
      if(this.nativeEnvironmentBindings?.size||this.nativeMaterialTransforms?.size||this.scene.parts.some(p=>p.sky&&this.scene.materials[p.material]?.nativeParameters?.animations?.length)){this.surfaceSpecializationStatus={state:'dynamic-source',key};return this.program;}
      this.surfaceSpecializations??=new Map();const cached=this.surfaceSpecializations.get(key);if(cached){this.surfaceSpecializationStatus=cached.status;return cached.program;}
      if(this.surfaceSpecializations.size>=8){this.surfaceSpecializationStatus={state:'variant-budget',key};return this.program;}
      const constants=this.surfaceMaterialConstants();if(!constants?.size){this.surfaceSpecializationStatus={state:'no-invariants',key};return this.program;}
      const {vs,fs}=this.nativeShaderSources,fragment=fs.replace(/\buniform\s+bool\s+(\w+)\s*;/g,(declaration,name)=>constants.has(name)?'const bool '+name+'='+(constants.get(name)?'true':'false')+';':declaration);
      let program;try{program=this.compileNativeProgram(vs,LocalScene.materialBlockSource(fragment));}catch(error){const status={state:'unsupported',key,reason:error.message};this.surfaceSpecializations.set(key,{program:this.program,status});this.surfaceSpecializationStatus=status;return this.program;}
      const status={state:'experimental',key,constants:Object.fromEntries(constants),scope:'Map-wide authored material invariants; original equations, samplers, ordering and dynamic frame uniforms retained.'};
      const entry={program,status};this.surfaceSpecializations.set(key,entry);this.surfaceSpecializationStatus=status;
      if(this.programPreparation){status.state='preparing';entry.promise=this.programPreparation.prepare([program]).then(()=>{status.state=this.disposed?'cancelled':'experimental';if(!this.disposed)this.refresh?.();},error=>{entry.program=this.program;Object.assign(status,{state:this.disposed?'cancelled':'unsupported',reason:error.message});if(!this.disposed)this.refresh?.();});}
      return program;
    }
    preparedSurfaceProgram(key=this.materialConfigKey()){
      if(this.nativeEnvironmentBindings?.size||this.nativeMaterialTransforms?.size||this.scene.parts.some(p=>p.sky&&this.scene.materials[p.material]?.nativeParameters?.animations?.length)){this.surfaceSpecializationStatus={state:'dynamic-source',key};return this.program;}
      const entry=this.surfaceSpecializations?.get(key);if(!entry){this.surfaceSpecializationStatus={state:'unprepared',key};return this.program;}
      this.surfaceSpecializationStatus=entry.status;return entry.status.state==='experimental'?this.programPreparation.requireReady(entry.program):this.program;
    }
    // Native anisotropy cap. halo3.dll 1800D88A0..D88D9 scales the map's runtime throttle
    // "anisotropy level" (scene.performanceThrottle, throttle +0x38) by the MCC filtering byte
    // (0 -> 0.5, 2 -> 3.0, otherwise 1.0) and clamps it to [0.5, 3.0]; the sampler cache 1802ACD98
    // then caps every anisotropic sampler's filter index at 4 (level == 1), 5 (> 1) or 3 (< 1),
    // which the filter table 0x180802310 maps to max anisotropy 4, 8 or 1. The MCC byte is the
    // user's own Halo 3 TextureFilteringQuality (host HaloMccVideoSettings, read from MCC's
    // GameUserSettings.ini; the ini value is taken as the host byte). HaloPrototype.mccFilteringQuality
    // overrides it; with no MCC settings the highest setting (byte 2: x3 -> 8x) is assumed.
    nativeAnisotropyCap(){
      const mcc=globalThis.window?.HaloMccVideoSettings??globalThis.window?.parent?.HaloMccVideoSettings;
      const requested=globalThis.window?.HaloPrototype?.mccFilteringQuality??mcc?.textureFilteringQuality,quality=[0,1,2].includes(requested)?requested:2,f=Math.fround;
      if(this.nativeAnisotropyStatus?.scene===this.scene&&this.nativeAnisotropyStatus.filteringQuality===quality)return this.nativeAnisotropyStatus.cap;
      const t=this.scene?.performanceThrottle,level=t?.schema==='mcc-performance-throttle/v1'&&!t.unresolved?t.anisotropyLevel:undefined;
      if(!Number.isFinite(level)){this.nativeAnisotropyStatus={scene:this.scene,cap:16,filteringQuality:quality,reason:'scene predates the performance throttle anisotropy export'};return 16;}
      const scaled=f(Math.min(Math.max(f(f(level)*(quality===0?f(.5):quality===2?f(3):f(1))),f(.5)),f(3)));
      const cap=scaled===f(1)?4:scaled>f(1)?8:1;
      this.nativeAnisotropyStatus={scene:this.scene,cap,level,scaled,filteringQuality:quality,source:'halo3.dll 1800D88BB/1802ACD98, filter table 0x180802310'};
      return cap;
    }
    bindNativeSamplers(material){
      // D3D sampler state belongs to a material slot, not a shared bitmap.
      // Only a captured/otherwise resolved binding is allowed to override the
      // texture's default WebGL state; different Halo 3 draws use different modes.
      const gl=this.gl,bindings=material.nativeSamplerBindings;
      if(bindings===undefined||bindings===null||(Array.isArray(bindings)&&bindings.length===0)){if(this.boundNativeSamplerUnits?.size){for(const unit of this.boundNativeSamplerUnits)gl.bindSampler(unit,null);this.boundNativeSamplerUnits.clear();}return;}
      // The validated unit/sampler plan is fixed per bindings array and
      // anisotropy cap; every bind still issues the same bindSampler calls.
      const cap=this.nativeAnisotropyCap();this.nativeSamplerPlans??=new WeakMap();
      let plan=this.nativeSamplerPlans.get(bindings);
      if(plan?.cap!==cap||plan.samplerCache!==this.nativeSamplerCache){plan=this.nativeSamplerPlan(bindings,cap);this.nativeSamplerPlans.set(bindings,plan);}
      const {units,samplers,next}=plan;for(let i=0;i<units.length;i++)gl.bindSampler(units[i],samplers[i]);
      const bound=this.boundNativeSamplerUnits??=new Set();
      for(const unit of bound)if(!next.has(unit))gl.bindSampler(unit,null);
      bound.clear();for(const unit of units)bound.add(unit);
    }
    nativeSamplerPlan(bindings,cap){
      const gl=this.gl,next=new Set();
      if(!Array.isArray(bindings))throw Error('Resolved native sampler bindings required');
      for(const b of bindings){if(!Number.isInteger(b?.unit)||b.unit<0||b.unit>15||next.has(b.unit)||!['linear','linear-mip-point','point','anisotropic'].includes(b.filter)||!['repeat','clamp','mirror'].includes(b.addressU)||!['repeat','clamp','mirror'].includes(b.addressV)||!Number.isFinite(b.mipBias)||b.mipBias!==0||!Number.isInteger(b.anisotropy)||b.anisotropy<1||b.anisotropy>16)throw Error('Unsupported native material sampler state');next.add(b.unit);}
      const anisotropy=b=>Math.min(b.anisotropy,cap);
      const aniso=bindings.some(b=>b.filter==='anisotropic')?gl.getExtension('EXT_texture_filter_anisotropic'):null;
      if(bindings.some(b=>b.filter==='anisotropic'&&(!aniso||gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)<anisotropy(b))))throw Error('Native anisotropic sampler unavailable');
      this.nativeSamplerCache??=new Map();const samplers=[];
      for(const b of bindings){
        const key=JSON.stringify([b.filter,b.addressU,b.addressV,anisotropy(b)]);let sampler=this.nativeSamplerCache.get(key);
        if(!sampler){
          sampler=this.keep('Sampler',gl.createSampler());
          gl.samplerParameteri(sampler,gl.TEXTURE_MIN_FILTER,b.filter==='point'?gl.NEAREST_MIPMAP_NEAREST:b.filter==='linear-mip-point'?gl.LINEAR_MIPMAP_NEAREST:gl.LINEAR_MIPMAP_LINEAR);
          gl.samplerParameteri(sampler,gl.TEXTURE_MAG_FILTER,b.filter==='point'?gl.NEAREST:gl.LINEAR);
          for(const [axis,address]of[['S',b.addressU],['T',b.addressV]])gl.samplerParameteri(sampler,gl['TEXTURE_WRAP_'+axis],address==='clamp'?gl.CLAMP_TO_EDGE:address==='mirror'?gl.MIRRORED_REPEAT:gl.REPEAT);
          if(b.filter==='anisotropic')gl.samplerParameterf(sampler,aniso.TEXTURE_MAX_ANISOTROPY_EXT,anisotropy(b));
          this.nativeSamplerCache.set(key,sampler);
        }
        samplers.push(sampler);
      }
      return {cap,samplerCache:this.nativeSamplerCache,units:bindings.map(b=>b.unit),samplers,next};
    }
    // Render-method animated parameters (halo3.dll render_method_submit:
    // routing 0x1802894B0, input 0x1802892FC, curve 0x18024FA50, scalar
    // 0x1802500E4, colour 0x1802506E0). Structure, sky, instanced geometry and
    // object parameters whose input and range names are empty take game time:
    // x = game_time_get()*seconds_per_tick / time period (0x1800F3378), wrapped
    // by fmodf(x,1) unless the curve is periodic, with range input 0. Game time
    // advances only with film ticks, so playback pause/seek holds/moves it.
    // Named inputs read the rendered object's functions, which the scene does
    // not carry; they keep the extracted link-time constant (the curve at input
    // 0). Frame index selects bitmap frames and is not routed to a constant.
    nativeMaterialAnimations(material){
      const n=material?.nativeParameters;if(!n?.animations?.length)return null;
      this.nativeMaterialAnimationCache??=new WeakMap();
      if(this.nativeMaterialAnimationCache.has(n))return this.nativeMaterialAnimationCache.get(n);
      const routes=new Map();let dynamic=false;
      for(const animation of n.animations)for(const f of animation.functions||[]){
        if(!Number.isInteger(f.type)||f.type<0||f.type>8)throw Error('Unsupported render method animation type '+f.type);
        if(f.input||f.range||f.type===7)continue;
        const bytes=Uint8Array.from(atob(f.data),c=>c.charCodeAt(0));
        if(bytes.length<32||!Number.isFinite(f.period))throw Error('Invalid render method animation '+animation.name);
        if(!routes.has(animation.name))routes.set(animation.name,[]);
        routes.get(animation.name).push({type:f.type,period:f.period,bytes});
        if(bytes[0]!==1)dynamic=true;
      }
      if(routes.size&&!globalThis.HaloNativeFunctions?.renderMethodAnimation)throw Error('Native function evaluator unavailable');
      const result=routes.size?{routes,dynamic}:null;
      this.nativeMaterialAnimationCache.set(n,result);return result;
    }
    bindNativeMaterial(program,material,key=this.materialConfigKey()){
      this.bindNativeSamplers(material);
      if(this.frameAtmosphere){
        const parameters=material.nativeParameters,flags=parameters?.renderFlags||0,index=parameters?.customFogSettingIndex;
        let vectors=this.frameAtmosphere;
        if(flags&1)vectors=this.disabledAtmosphere;
        else if((flags&2)&&index>=0){
          this.materialAtmospheres??=new Map();
          const key=index+':'+(this.nativeCameraLocation?.bsp??-1);
          if(!this.materialAtmospheres.has(key)){const setting=this.scene.atmosphere?.settings[index];this.materialAtmospheres.set(key,setting&&(!(setting.flags&1)||(setting.flags&2)||this.nativeRealSun?.resolved)?LocalScene.atmosphereBlendConstants([setting],[1],this.nativeRealSun):this.disabledAtmosphere);}
          vectors=this.materialAtmospheres.get(key);
        }
        if(this.boundAtmosphere!==vectors){this.gl.uniform4fv(this.uniform(program,'atmosphere[0]'),vectors);this.boundAtmosphere=vectors;}
      }
      // Authored material setup is deterministic. Record its GL commands once
      // for static bindings; dynamic spatial/animated bindings use the evaluator.
      const sourceTag=material.nativeParameters?.sourceTag;
      if(this.nativeEnvironmentBindings?.has(sourceTag)||this.nativeMaterialTransforms?.has(sourceTag)){
        this.evaluateSurfaceMaterial(program,material);
        const layout=this.materialBlockLayout(program);
        if(layout){this.directMaterialBuffers??=new WeakMap();this.directMaterialBuffers.set(layout,this.bindMaterialBlock(layout,this.directMaterialBlocks?.get(layout)??LocalScene.materialBlockData(layout.size),this.directMaterialBuffers.get(layout)));}
        // The evaluator binds textures directly; invalidate the command replay's
        // texture snapshot before a subsequent static material can reuse it.
        this.materialTextureState?.fill(false);this.previousMaterialCommands=null;return;
      }
      // Render-method animations read only game time (nativeMaterialAnimations), so
      // an animated material's commands are fixed per frame time: record them once
      // per time and replay them for every later bind in that frame.
      if(this.nativeMaterialAnimations(material)?.dynamic)key+='|t:'+this.nativeMaterialTime;
      this.materialCommands??=new WeakMap();let programs=this.materialCommands.get(material);if(!programs){programs=new Map();this.materialCommands.set(material,programs);}let entry=programs.get(program);
      if(!entry||entry.key!==key||entry.program!==program){const gl=this.materialUniformGL(),commands=[],emissionLocation=this.uniform(program,'emissionScale'),blockLayout=this.materialBlockLayout(program),blockData=blockLayout&&LocalScene.materialBlockData(blockLayout.size),boundary=()=>{};let emission;const record=new Proxy(gl,{get(target,name){const value=target[name];return typeof value==='function'?(...args)=>{if(name==='uniform2f'&&args[0]===emissionLocation){emission=args[1];return;}if(args[0]?.materialBlock){if(args[0].materialBlock!==blockLayout)throw Error('Native material block location from another program');LocalScene.writeMaterialBlock(blockData,args[0],name,args);if(commands[commands.length-1]?.[3]==='activeTexture')commands.push([boundary,[],null,'materialBlock',0]);return;}if(name==='bindTexture'&&commands[commands.length-1]?.[3]==='activeTexture'){const previous=commands[commands.length-1];previous[0]=null;previous[1]=[previous[1][0],...args];previous[3]='texture';previous[4]=previous[1][0]-gl.TEXTURE0+(args[0]===gl.TEXTURE_CUBE_MAP?32:args[0]===gl.TEXTURE_2D_ARRAY?64:0);return;}const copied=args.map(v=>Array.isArray(v)||ArrayBuffer.isView(v)?Array.from(v):v),uniform=/^uniform[1-4][fi]v?$/.test(name),next=uniform?(copied.length===2&&typeof copied[1]!=='number'?copied[1]:copied.slice(1)):null;if(uniform&&name.endsWith('fv'))copied[1]=new Float32Array(copied[1]);commands.push([value,copied,next,name,copied.length]);}:value;}});this.evaluateSurfaceMaterial(program,material,record);const block=blockLayout?this.bindMaterialBlock(blockLayout,blockData,entry?.block):undefined;entry={key,program,commands,emission,block,blockBinding:blockLayout?.binding};programs.set(program,entry);}
      const previousEntry=this.previousMaterialCommands,known=previousEntry?.program===program;
      let commands=entry.commands;
      if(known){
        entry.transitions??=new WeakMap();commands=entry.transitions.get(previousEntry);
        if(!commands){
          previousEntry.uniformValues??=new Map(previousEntry.commands.filter(c=>c[2]).map(c=>[c[1][0],c[2]]));
          commands=entry.commands.filter(c=>{const next=c[2];if(!next)return true;const old=previousEntry.uniformValues.get(c[1][0]);return !old||old.length!==next.length||next.some((v,i)=>v!==old[i]);});
          entry.transitions.set(previousEntry,commands);
        }
      }
      // Commands and transitions already own their immutable argument arrays.
      // Decode arity/texture slots once, then avoid nested iterator unpacking
      // and spread calls for the common uniform operations on every replay.
      // Look up live GL methods so instrumentation/context wrappers still run.
      const gl=this.gl;
      for(let index=0;index<commands.length;index++){
        const command=commands[index],args=command[1],next=command[2],name=command[3];
        if(command[0]===null){const slot=command[4],state=this.materialTextureState;if(state&&state[slot]===args[2])continue;gl.activeTexture(args[0]);gl.bindTexture(args[1],args[2]);if(state)state[slot]=args[2];continue;}
        if(next){
          if(args[0]===null)continue;
          if(!known){const previous=this.materialUniformValues.get(args[0]);let same=previous?.length===next.length;if(same)for(let i=0;i<next.length;i++)if(previous[i]!==next[i]){same=false;break;}if(same)continue;}
          switch(command[4]){case 2:gl[name](args[0],args[1]);break;case 3:gl[name](args[0],args[1],args[2]);break;case 4:gl[name](args[0],args[1],args[2],args[3]);break;case 5:gl[name](args[0],args[1],args[2],args[3],args[4]);break;default:gl[name](...args);}
          this.materialUniformValues.set(args[0],next);
        }else{const fn=command[0];fn(...args);}
      }
      // Recorded block members: one buffer bind replaces their uniform calls.
      if(entry.block&&this.boundMaterialBlock!==entry.block){gl.bindBufferBase(gl.UNIFORM_BUFFER,entry.blockBinding,entry.block);this.boundMaterialBlock=entry.block;}
      // Exposure changes each frame; keep it separate from immutable material
      // commands and retain one command list per geometry/color program. The
      // recorded intensity carries any render-method animation of that frame time.
      this.materialUniformGL().uniform2f(this.uniform(program,'emissionScale'),entry.emission??this.nativeMaterialCache.get(material).args.get('self_illum_intensity')?.[0]??1,this.nativeEmissiveExposure??1);
      this.previousMaterialCommands=entry;
    }
    evaluateSurfaceMaterial(p,m,commandGL){
      const gl=commandGL||this.materialUniformGL();
        const baseSrgb=this.nativeMaterialTransferEnabled&&m.baseMap?.gamma!==1&&this.textures.has('srgb:'+m.baseMap?.url);
        const emissiveSrgb=this.nativeMaterialTransferEnabled&&m.emissiveMap?.gamma!==1&&this.textures.has('srgb:'+m.emissiveMap?.url);
        for(const [slot,name,tile]of[[0,'baseMap','baseTile'],[1,'normalMap','normalTile'],[2,'emissiveMap','emissiveTile']]){const t=m[name],srgb=slot===0?baseSrgb:slot===2?emissiveSrgb:false,legacy=slot!==1&&!this.nativeMaterialTransferEnabled&&this.textures.has('legacy:'+t?.url);gl.activeTexture(gl.TEXTURE0+slot);gl.bindTexture(gl.TEXTURE_2D,this.textures.get(srgb?'srgb:'+t.url:legacy?'legacy:'+t.url:t?.url||''));gl.uniform1i(this.uniform(p,name),slot);gl.uniform2fv(this.uniform(p,tile),t?.tiling||[1,1]);}
        // The sky's static_per_vertex_color entry point applies no diffuse coefficient.
        this.bindOpacity(p,m,gl);this.evaluateNativeMaterial(p,m,gl);this.bindTerrain(p,m,gl);gl.uniform1f(this.uniform(p,'diffuseCoefficient'),m.nativeSky?1:m.nativeParameters?.diffuseCoefficient??1);gl.uniform1f(this.uniform(p,'baseGamma'),baseSrgb?1:m.baseMap?.gamma||2.2);gl.uniform1f(this.uniform(p,'emissiveGamma'),emissiveSrgb?1:m.emissiveMap?.gamma||2.2);gl.uniform1i(this.uniform(p,'hasNormal'),m.normalMap?1:0);gl.uniform1i(this.uniform(p,'hasEmissive'),m.emissiveMap?1:0);
    }
    evaluateNativeMaterial(program,material,commandGL){
      const gl=commandGL||this.materialUniformGL();let cached=this.nativeMaterialCache.get(material);if(!cached){const n=material.nativeParameters;cached={args:new Map((n?.arguments||[]).map(a=>[a.name,a.value])),options:new Map((n?.categories||[]).map(c=>[c.name,c.value]))};this.nativeMaterialCache.set(material,cached);}const {args,options}=cached,animations=this.nativeMaterialAnimations(material);
      // Animated parameters replace their routed components of the link-time
      // constant every frame (see nativeMaterialAnimations).
      const vector=(name,fallback)=>{const source=args.get(name)||fallback,routes=animations?.routes.get(name);if(!routes)return source;const F=globalThis.HaloNativeFunctions,time=Number.isFinite(this.nativeMaterialTime)?this.nativeMaterialTime:0,out=Array.from(source);for(const r of routes)F.routeRenderMethodAnimation(out,r.type,F.renderMethodAnimation(r.bytes,r.type,r.period,time));return out;};
      const scalar=(name,fallback)=>animations?.routes.has(name)?vector(name,[fallback,fallback,fallback,fallback])[0]:args.get(name)?.[0]??fallback;
      const skyParallax=material.nativeSky&&options.get('parallax')==='simple'&&['default','two_detail'].includes(options.get('albedo'))&&
        ['blend','additive'].includes(material.alphaMode)&&!material.normalMap&&!!material.heightMap&&args.has('height_map')&&args.has('height_scale');
      gl.uniform1i(this.uniform(program,'nativeSkyParallax'),skyParallax?1:0);
      // World parallax (parallax_fx simple / interpolated); its height map is bound
      // last, on the unit LocalScene.parallaxHeightUnit leaves free for this material.
      // An opaque sky takes its albedo from the albedo pass, which runs calc_parallax_ps.
      const parallaxOption=options.get('parallax'),parallaxUnit=(!material.nativeSky||material.alphaMode==='opaque')&&['simple','interpolated'].includes(parallaxOption)&&!!material.heightMap&&args.has('height_map')&&args.has('height_scale')&&window.HaloPrototype?.worldParallax!==false?LocalScene.parallaxHeightUnit(material,options):-1;
      gl.uniform1i(this.uniform(program,'parallaxMode'),parallaxUnit>=0?(parallaxOption==='interpolated'?2:1):0);gl.uniform1i(this.uniform(program,'parallaxHeightUnit'),parallaxUnit);
      gl.uniform4fv(this.uniform(program,'heightTransform'),vector('height_map',[1,1,0,0]));
      gl.uniform1f(this.uniform(program,'heightScale'),scalar('height_scale',0));
      if(skyParallax){gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,this.textures.get(material.heightMap.url));}
      const flags=new Map((material.nativeParameters?.booleans||[]).map(b=>[b.name,b.value]));
      const normalDetail=material.normalDetailMap,normalMask=material.normalDetailMaskMap;
      // The masked-detail permutation needs one more sample. Reuse opacity's
      // slot for opaque surfaces, or emissive's slot when the material has no
      // emissive map; both samplers already exist in the 16-unit program.
      const opacityMaskAvailable=material.alphaMode!=='clip'&&!(options.get('specular_mask')==='specular_mask_from_texture'&&material.specularMap);
      const emissiveMaskAvailable=!material.emissiveMap;
      const maskedNormal=this.nativeNormalDetailEnabled!==false&&options.get('bump_mapping')==='detail_masked'&&!!normalDetail&&!!normalMask&&(opacityMaskAvailable||emissiveMaskAvailable);
      const hasNormalDetail=this.nativeNormalDetailEnabled!==false&&!!normalDetail&&(options.get('bump_mapping')==='detail'||maskedNormal);
      gl.uniform1i(this.uniform(program,'nativeNormalDetail'),hasNormalDetail?1:0);gl.uniform1i(this.uniform(program,'nativeNormalDetailMasked'),maskedNormal?1:0);gl.uniform1i(this.uniform(program,'normalDetailMaskFromEmissive'),maskedNormal&&!opacityMaskAvailable?1:0);gl.uniform1i(this.uniform(program,'invertNormalDetailMask'),flags.get('invert_mask')?1:0);
      gl.uniform4fv(this.uniform(program,'normalDetailTransform'),vector('bump_detail_map',[1,1,0,0]));gl.uniform4fv(this.uniform(program,'normalDetailMaskTransform'),vector('bump_detail_mask_map',[1,1,0,0]));gl.uniform2fv(this.uniform(program,'normalOffset'),vector('bump_map',[1,1,0,0]).slice(2,4));gl.uniform1f(this.uniform(program,'normalDetailCoefficient'),scalar('bump_detail_coefficient',1));gl.activeTexture(gl.TEXTURE14);gl.bindTexture(gl.TEXTURE_2D,this.textures.get(normalDetail?.url||''));gl.uniform1i(this.uniform(program,'normalDetailMap'),14);
      if(maskedNormal){gl.activeTexture(gl.TEXTURE0+(opacityMaskAvailable?7:2));gl.bindTexture(gl.TEXTURE_2D,this.textures.get(normalMask.url));}
      // Overlay owns noiseA; admit only permutations that do not use it for
      // plasma, texture specular masks, or Cook lookup tables.
      // The sky's static_per_vertex_color reads no material model or specular mask, so
      // neither claims noiseA there. Three-detail blend shares it for detail_map3.
      const noiseAFree=!!material.nativeSky||['diffuse_only','foliage','two_lobe_phong','single_lobe_phong','none'].includes(options.get('material_model'))&&['no_specular_mask','specular_mask_from_diffuse'].includes(options.get('specular_mask'));
      const overlay=options.get('albedo')==='two_detail_overlay'&&!!material.detailOverlayMap&&noiseAFree;
      const threeDetail=options.get('albedo')==='three_detail_blend'&&!!material.detail3Map&&noiseAFree;
      const detail=material.detailMap,detail2=material.detail2Map,detailMode=overlay?4:threeDetail?5:options.get('albedo')==='two_detail'?1:options.get('albedo')==='detail_blend'?2:options.get('albedo')==='two_detail_black_point'?3:0;
      const multiDetail=this.nativeAlbedoEnabled!==false&&detailMode>0&&!!detail&&!!detail2&&options.get('self_illumination')!=='plasma';
      const colorMask=this.nativeAlbedoEnabled!==false&&this.nativeColorMaskEnabled!==false&&options.get('albedo')==='color_mask'&&options.get('self_illumination')!=='plasma'&&!!material.colorMaskMap&&!!detail&&['color_mask_map','albedo_color','albedo_color2','albedo_color3','neutral_gray'].every(name=>args.has(name))&&vector('neutral_gray',[0,0,0]).slice(0,3).every(v=>v>0);
      // Waterfall's installed G-buffer permutations evaluate the chameleon
      // ramp at zero for positive fresnel power. With both authored offsets
      // above zero, the shader extrapolates between color0 and color1;
      // it does not use color0 by itself (DXBC 0x16c1bf24/0x16d2a0d8).
      const offset1=scalar('chameleon_color_offset1',NaN),offset2=scalar('chameleon_color_offset2',NaN);
      const chameleonColor=args.has('chameleon_color0')&&args.has('chameleon_color1')&&scalar('chameleon_fresnel_power',0)>0&&Number.isFinite(offset1)&&Number.isFinite(offset2)&&offset1>0&&offset2>offset1;
      const chameleon=this.nativeAlbedoEnabled!==false&&options.get('albedo')==='chameleon'&&!!detail&&chameleonColor;
      const chameleonMasked=this.nativeAlbedoEnabled!==false&&options.get('albedo')==='chameleon_albedo_masked'&&!!material.baseMaskedMap&&!!material.chameleonMaskMap&&chameleonColor&&['base_masked_map','albedo_masked_color','chameleon_mask_map'].every(name=>args.has(name));
      const albedo=this.nativeAlbedoEnabled!==false&&(!!detail&&(options.get('albedo')==='default'||colorMask||multiDetail)||chameleon||chameleonMasked);
      gl.uniform1i(this.uniform(program,'nativeChameleon'),chameleon?1:0);gl.uniform1i(this.uniform(program,'nativeChameleonMasked'),chameleonMasked?1:0);
      const color0=vector('chameleon_color0',[1,1,1]),color1=vector('chameleon_color1',[1,1,1]),ramp=-offset1/(offset2-offset1);
      gl.uniform3fv(this.uniform(program,'chameleonColor0'),chameleonColor?color0.slice(0,3).map((value,i)=>value+(color1[i]-value)*ramp):[1,1,1]);
      gl.uniform4fv(this.uniform(program,'baseMaskedTransform'),vector('base_masked_map',[1,1,0,0]));gl.uniform4fv(this.uniform(program,'chameleonMaskTransform'),vector('chameleon_mask_map',[1,1,0,0]));gl.uniform4fv(this.uniform(program,'albedoMaskedColor'),vector('albedo_masked_color',[1,1,1,1]));
      gl.uniform1i(this.uniform(program,'detailAlbedoMode'),multiDetail?detailMode:0);gl.uniform4fv(this.uniform(program,'detail2Transform'),vector('detail_map2',[1,1,0,0]));
      const detail2Srgb=this.nativeMaterialTransferEnabled&&detail2?.gamma!==1&&this.textures.has('srgb:'+detail2?.url);
      gl.uniform1f(this.uniform(program,'detail2Gamma'),detail2Srgb?1:detail2?.gamma||2.2);
      const detailOverlay=threeDetail?material.detail3Map:material.detailOverlayMap,overlaySrgb=this.nativeMaterialTransferEnabled&&detailOverlay?.gamma!==1&&this.textures.has('srgb:'+detailOverlay?.url);
      gl.uniform4fv(this.uniform(program,'detailOverlayTransform'),vector(threeDetail?'detail_map3':'detail_map_overlay',[1,1,0,0]));gl.uniform1f(this.uniform(program,'detailOverlayGamma'),overlaySrgb?1:detailOverlay?.gamma||2.2);
      gl.uniform1i(this.uniform(program,'nativeColorMask'),colorMask?1:0);gl.uniform4fv(this.uniform(program,'colorMaskTransform'),vector('color_mask_map',[1,1,0,0]));gl.uniform4fv(this.uniform(program,'albedoTint2'),vector('albedo_color2',[1,1,1,1]));gl.uniform4fv(this.uniform(program,'albedoTint3'),vector('albedo_color3',[1,1,1,1]));gl.uniform3fv(this.uniform(program,'neutralGray'),vector('neutral_gray',[1,1,1]).slice(0,3));
      // Native default albedo and named specular-mask permutations.
      const names=['normal_specular_power','glancing_specular_power','fresnel_curve_steepness','albedo_specular_tint_blend','specular_coefficient','analytical_specular_contribution','area_specular_contribution','analytical_anti_shadow_control','normal_specular_tint','glancing_specular_tint'];
      const phong=!material.nativeSky&&this.nativeMaterialLightingEnabled!==false&&options.get('self_illumination')!=='plasma'&&albedo&&options.get('material_model')==='two_lobe_phong'&&(['specular_mask_from_diffuse','no_specular_mask'].includes(options.get('specular_mask'))||(options.get('specular_mask')==='specular_mask_from_texture'&&material.specularMap))&&names.every(name=>args.has(name));
      const singlePhong=!material.nativeSky&&this.nativeMaterialLightingEnabled!==false&&options.get('self_illumination')!=='plasma'&&albedo&&options.get('material_model')==='single_lobe_phong'&&(['no_specular_mask','specular_mask_from_diffuse'].includes(options.get('specular_mask'))||(options.get('specular_mask')==='specular_mask_from_texture'&&material.specularMap))&&['roughness','specular_tint','specular_coefficient','analytical_specular_contribution','area_specular_contribution'].every(name=>args.has(name));
      gl.uniform1i(this.uniform(program,'nativeSinglePhong'),singlePhong?1:0);gl.uniform1i(this.uniform(program,'phongOrder3'),flags.get('order3_area_specular')?1:0);gl.uniform1f(this.uniform(program,'phongRoughness'),scalar('roughness',1));gl.uniform3fv(this.uniform(program,'phongSingleTint'),vector('specular_tint',[0,0,0]).slice(0,3));
      const glass=!material.nativeSky&&this.nativeMaterialLightingEnabled!==false&&albedo&&options.get('material_model')==='glass'&&material.alphaMode==='pre_multiplied'&&options.get('self_illumination')==='off'&&['roughness','fresnel_coefficient','fresnel_curve_steepness','fresnel_curve_bias','specular_coefficient','analytical_specular_contribution','area_specular_contribution'].every(name=>args.has(name));
      gl.uniform1i(this.uniform(program,'nativeGlass'),glass?1:0);gl.uniform1i(this.uniform(program,'premultipliedMaterial'),material.alphaMode==='pre_multiplied'?1:0);gl.uniform4f(this.uniform(program,'glassParameters'),scalar('roughness',0),scalar('fresnel_coefficient',0),scalar('fresnel_curve_steepness',1),scalar('fresnel_curve_bias',0));gl.uniform3f(this.uniform(program,'glassScale'),scalar('specular_coefficient',0),scalar('analytical_specular_contribution',0),scalar('area_specular_contribution',0));
      gl.uniform1i(this.uniform(program,'nativePhong'),phong?1:0);gl.uniform1i(this.uniform(program,'nativeAlbedo'),albedo?1:0);
      gl.uniform1i(this.uniform(program,'nativeFoliage'),material.nativeParameters?.sourceGroup==='rmfl'&&window.HaloPrototype?.nativeFoliage!==false?1:0);
      gl.uniform1i(this.uniform(program,'noDynamicLights'),flags.get('no_dynamic_lights')?1:0);
      gl.uniform4fv(this.uniform(program,'albedoTint'),vector('albedo_color',[1,1,1,1]));gl.uniform4fv(this.uniform(program,'detailTransform'),vector('detail_map',[1,1,0,0]));gl.uniform2fv(this.uniform(program,'baseOffset'),albedo?vector('base_map',[1,1,0,0]).slice(2,4):[0,0]);
      const colorDetail=chameleonMasked?material.baseMaskedMap:detail;
      const detailSrgb=this.nativeMaterialTransferEnabled&&detail?.gamma!==1&&this.textures.has('srgb:'+detail?.url);
      const colorDetailSrgb=this.nativeMaterialTransferEnabled&&colorDetail?.gamma!==1&&this.textures.has('srgb:'+colorDetail?.url);
      const colorDetailLegacy=!this.nativeMaterialTransferEnabled&&this.textures.has('legacy:'+colorDetail?.url);
      gl.uniform1f(this.uniform(program,'detailGamma'),detailSrgb?1:detail?.gamma||2.2);gl.uniform1f(this.uniform(program,'baseMaskedGamma'),colorDetailSrgb?1:colorDetail?.gamma||2.2);
      gl.activeTexture(gl.TEXTURE8);gl.bindTexture(gl.TEXTURE_2D,this.textures.get(colorDetailSrgb?'srgb:'+colorDetail.url:colorDetailLegacy?'legacy:'+colorDetail.url:colorDetail?.url||''));gl.uniform1i(this.uniform(program,'detailMap'),8);
      gl.uniform1i(this.uniform(program,'nativeGbuffer'),this.nativeDeferredQuantizationEnabled&&!['blend','pre_multiplied'].includes(material.alphaMode)&&(!material.nativeSky||material.alphaMode==='opaque')?1:0);gl.uniform1i(this.uniform(program,'diagnosticOutput'),this.diagnosticOutput||0);
      gl.uniform1i(this.uniform(program,'nativeTangentFrame'),this.nativeTangentFrameEnabled!==false?1:0);gl.uniform1i(this.uniform(program,'stableNormalFrame'),this.stableNormalFrameEnabled!==false?1:0);
      // Cube selection/blend must come from validated spatial bindings. No
      // global guessed environment is applied to other materials or maps.
      // per_pixel reads its own authored cube with implicit LOD (no roughness scale).
      const perPixelEnv=options.get('environment_mapping')==='per_pixel'||material.terrain&&options.get('environment_map')==='per_pixel'?this.perPixelEnvironments?.get(material.nativeParameters?.sourceTag):null;
      const env=perPixelEnv||material.nativeEnvironmentBinding||this.nativeEnvironmentBindings?.get(material.nativeParameters?.sourceTag),terrainEnv=material.terrain&&(options.get('environment_map')==='dynamic'||!!perPixelEnv),hasEnv=this.nativeReflectionsEnabled!==false&&env&&(terrainEnv?(perPixelEnv?['env_tint_color']:['env_tint_color','env_roughness_scale']).every(name=>args.has(name)):(phong||singlePhong||glass||['cook_torrance','cook_torrance_rim_fresnel'].includes(options.get('material_model')))&&!!(perPixelEnv?(glass?['env_tint_color']:['environment_map_specular_contribution','env_tint_color']):options.get('environment_mapping')==='dynamic'?(glass?['env_tint_color','env_roughness_scale']:['environment_map_specular_contribution','env_tint_color','env_roughness_scale']):null)?.every(name=>args.has(name)));
      gl.uniform1i(this.uniform(program,'nativeEnvironment'),hasEnv?1:0);gl.uniform1i(this.uniform(program,'environmentPerPixel'),hasEnv&&perPixelEnv?1:0);
      for(let i=0;i<2;i++){gl.activeTexture(gl.TEXTURE9+i);gl.bindTexture(gl.TEXTURE_CUBE_MAP,hasEnv?env['cube'+i]:this.environmentFallback());gl.uniform1i(this.uniform(program,'environment'+i),9+i);}
      gl.uniform3fv(this.uniform(program,'environmentBlend'),hasEnv?env.blend:[0,0,0]);gl.uniform3fv(this.uniform(program,'environmentTint'),vector('env_tint_color',[0,0,0]).slice(0,3));gl.uniform2f(this.uniform(program,'environmentScale'),scalar('environment_map_specular_contribution',0),scalar('env_roughness_scale',1));
      const halogram=material.nativeParameters?.sourceGroup==='rmhg';
      // H3EK self_illumination_fx.hlsl_include calc_self_illumination_times_diffuse_ps:
      // albedo_part*mix_illum_color*self_illum_intensity*sample. The same pixel function
      // serves rmsh (shader_options\illum_times_diffuse) and rmhg; Waterfall's ice/snow
      // shaders author intensity 0, so they emit nothing natively.
      const timesDiffuse=options.get('self_illumination')==='self_illum_times_diffuse'&&!!material.emissiveMap&&scalar('primary_change_color_blend',0)===0&&['self_illum_map','self_illum_color','self_illum_intensity'].every(name=>args.has(name));
      gl.uniform1i(this.uniform(program,'nativeTimesDiffuse'),timesDiffuse?1:0);
      const multilayer=halogram&&options.get('self_illumination')==='multilayer_additive'&&!!material.emissiveMap;
      gl.uniform1i(this.uniform(program,'nativeMultilayer'),multilayer?1:0);gl.uniform4f(this.uniform(program,'halogramLayers'),scalar('layer_depth',0),scalar('layer_contrast',1),Math.min(16,scalar('layers_of_4',1)),scalar('texcoord_aspect_ratio',1));gl.uniform1f(this.uniform(program,'halogramDepthDarken'),scalar('depth_darken',1));
      gl.uniform1i(this.uniform(program,'nativeHalogram'),halogram?1:0);
      gl.uniform1i(this.uniform(program,'halogramEdgeFade'),halogram&&options.get('edge_fade')==='simple'?1:0);
      gl.uniform3fv(this.uniform(program,'edgeFadeCenter'),vector('edge_fade_center_tint',[1,1,1]).slice(0,3));gl.uniform3fv(this.uniform(program,'edgeFadeEdge'),vector('edge_fade_edge_tint',[1,1,1]).slice(0,3));gl.uniform1f(this.uniform(program,'edgeFadePower'),scalar('edge_fade_power',1));
      // Halo 3's common.fx multiplies the soft Fresnel and soft-Z terms; the
      // authored Fresnel remains active when both switches are set.
      gl.uniform1f(this.uniform(program,'halogramSoftFresnelPower'),material.nativeSky&&halogram&&options.get('soft_fade')==='on'&&options.get('self_illumination')==='from_diffuse'&&flags.get('use_soft_fresnel')?scalar('soft_fresnel_power',0):0);
      // shader.render_method_definition option 1 simple -> calc_self_illumination_simple_ps (self_illumination_fx.hlsl_include:16-25:
      // (map*self_illum_color).rgb*self_illum_intensity, no alpha); option 8 simple_with_alpha_mask (same illum_simple rmop) ->
      // calc_self_illumination_simple_with_alpha_mask_ps (27-36: rgb *= (map*color).a*intensity). Halogram has no option 8.
      const emission=this.nativeEmissionEnabled!==false&&['simple','simple_with_alpha_mask'].includes(options.get('self_illumination'))&&['self_illum_color','self_illum_intensity','self_illum_map'].every(name=>args.has(name));
      gl.uniform1i(this.uniform(program,'emissionAlphaMask'),emission&&options.get('self_illumination')==='simple_with_alpha_mask'?1:0);
      const emissionDetail=material.emissiveDetailMap,detailEmission=this.nativeEmissionEnabled!==false&&this.nativeDetailEmissionEnabled!==false&&options.get('self_illumination')==='illum_detail'&&!!emissionDetail&&['self_illum_color','self_illum_intensity','self_illum_map','self_illum_detail_map'].every(name=>args.has(name));
      gl.uniform1i(this.uniform(program,'authoredDetailEmission'),detailEmission?1:0);gl.uniform4fv(this.uniform(program,'emissionDetailTransform'),vector('self_illum_detail_map',[1,1,0,0]));
      const emissionDetailSrgb=this.nativeMaterialTransferEnabled&&emissionDetail?.gamma!==1&&this.textures.has('srgb:'+emissionDetail?.url);gl.uniform1f(this.uniform(program,'emissiveDetailGamma'),emissionDetailSrgb?1:emissionDetail?.gamma||2.2);gl.activeTexture(gl.TEXTURE15);gl.bindTexture(gl.TEXTURE_2D,this.textures.get(emissionDetailSrgb?'srgb:'+emissionDetail.url:emissionDetail?.url||''));gl.uniform1i(this.uniform(program,'emissiveDetailMap'),15);
      gl.uniform1i(this.uniform(program,'authoredEmission'),emission?1:0);gl.uniform4fv(this.uniform(program,'emissionTint'),vector('self_illum_color',[1,1,1,1]));gl.uniform4fv(this.uniform(program,'emissionTransform'),vector('self_illum_map',[1,1,0,0]));
      // shader/halogram.render_method_definition self_illumination: option 2 3_channel_self_illum ->
      // calc_self_illumination_three_channel_ps (needs self_illum_map, channel_a/b/c, self_illum_intensity);
      // halogram option 9 scope_blur -> calc_self_illumination_scope_blur_ps (self_illum_map, self_illum_color,
      // self_illum_heat_color, self_illum_intensity). Channels take their render-method animations (vector()).
      const illumChannels=['channel_a','channel_b','channel_c'].map(name=>args.has(name)?vector(name,args.get(name)):undefined);
      const threeChannel=this.nativeEmissionEnabled!==false&&options.get('self_illumination')==='3_channel_self_illum'&&!!material.emissiveMap&&['self_illum_map','self_illum_intensity'].every(name=>args.has(name))&&illumChannels.every(value=>value?.length===4);
      gl.uniform1i(this.uniform(program,'nativeThreeChannel'),threeChannel?1:0);gl.uniform4fv(this.uniform(program,'illumChannelA'),threeChannel?illumChannels[0]:[0,0,0,0]);gl.uniform4fv(this.uniform(program,'illumChannelB'),threeChannel?illumChannels[1]:[0,0,0,0]);gl.uniform4fv(this.uniform(program,'illumChannelC'),threeChannel?illumChannels[2]:[0,0,0,0]);
      const scopeBlur=this.nativeEmissionEnabled!==false&&halogram&&options.get('self_illumination')==='scope_blur'&&!!material.emissiveMap&&['self_illum_map','self_illum_color','self_illum_heat_color','self_illum_intensity'].every(name=>args.has(name));
      gl.uniform1i(this.uniform(program,'nativeScopeBlur'),scopeBlur?1:0);gl.uniform3fv(this.uniform(program,'illumHeatColor'),scopeBlur?vector('self_illum_heat_color',[0,0,0]).slice(0,3):[0,0,0]);
      // Material intensity/color are authored. Native exposure compensation is
      // a separate frame input; unit compensation is the current pipeline's
      // fallback, not a recovered MCC adaptation implementation.
      gl.uniform2f(this.uniform(program,'emissionScale'),scalar('self_illum_intensity',1),this.nativeEmissiveExposure??1);gl.uniform1i(this.uniform(program,'skyFromDiffuse'),options.get('self_illumination')==='from_diffuse'&&(material.nativeSky||this.nativeEmissionEnabled!==false&&['self_illum_color','self_illum_intensity'].every(name=>args.has(name)))?1:0);gl.uniform1i(this.uniform(program,'alphaBlendMaterial'),material.alphaMode==='blend'?1:0);
      const plasma=this.nativeEmissionEnabled!==false&&options.get('self_illumination')==='plasma'&&material.noiseAMap&&material.noiseBMap&&material.plasmaMaskMap;
      gl.uniform1i(this.uniform(program,'nativePlasma'),plasma?1:0);gl.uniform1i(this.uniform(program,'materialUnlit'),halogram||options.get('material_model')==='none'?1:0);gl.uniform1i(this.uniform(program,'constantAlbedo'),options.get('albedo')==='constant_color'?1:0);gl.uniform1i(this.uniform(program,'additiveMaterial'),material.alphaMode==='additive'?1:0);
      for(const [slot,name]of[[11,'noiseAMap'],[12,'noiseBMap'],[13,'plasmaMaskMap']]){const t=name==='noiseAMap'&&multiDetail&&(overlay||threeDetail)?detailOverlay:name==='noiseBMap'&&multiDetail?detail2:name==='noiseBMap'&&colorMask?material.colorMaskMap:material[name],srgb=name==='noiseAMap'&&multiDetail&&(overlay||threeDetail)?overlaySrgb:name==='noiseBMap'&&multiDetail?detail2Srgb:name!=='plasmaMaskMap'&&t?.gamma!==1&&this.textures.has('srgb:'+t?.url),legacy=multiDetail&&!this.nativeMaterialTransferEnabled&&this.textures.has('legacy:'+t?.url);gl.activeTexture(gl.TEXTURE0+slot);gl.bindTexture(name==='plasmaMaskMap'?gl.TEXTURE_2D_ARRAY:gl.TEXTURE_2D,name==='plasmaMaskMap'?this.materialArrays.get(t?.url||''):this.textures.get(srgb?'srgb:'+t.url:legacy?'legacy:'+t.url:t?.url||''));gl.uniform1i(this.uniform(program,name==='plasmaMaskMap'?'materialArray':name),slot);}
      const cookModel=options.get('material_model');
      const cook=!material.nativeSky&&this.nativeMaterialLightingEnabled!==false&&this.nativeCookEnabled!==false&&!plasma&&albedo&&['cook_torrance','cook_torrance_rim_fresnel'].includes(cookModel)&&flags.has('use_material_texture')&&(!flags.get('use_material_texture')||!!material.cookMaterialMap)&&['fresnel_color','roughness','specular_coefficient','specular_tint','albedo_blend','analytical_specular_contribution','analytical_anti_shadow_control'].every(name=>args.has(name))&&(['no_specular_mask','specular_mask_from_diffuse'].includes(options.get('specular_mask'))||(options.get('specular_mask')==='specular_mask_from_texture'&&material.specularMap));
      gl.uniform1i(this.uniform(program,'nativeCook'),cook?1:0);gl.uniform1i(this.uniform(program,'cookEnvFresnel'),flags.get('use_fresnel_color_environment')?1:0);gl.uniform3fv(this.uniform(program,'cookEnvironmentFresnel'),vector('fresnel_color_environment',[0,0,0]).slice(0,3));gl.uniform1i(this.uniform(program,'cookRim'),cookModel==='cook_torrance_rim_fresnel'?1:0);gl.uniform1i(this.uniform(program,'cookUseTexture'),flags.get('use_material_texture')?1:0);gl.uniform1i(this.uniform(program,'cookTintAlbedo'),flags.get('albedo_blend_with_specular_tint')?1:0);
      gl.uniform4f(this.uniform(program,'cookParameters'),scalar('specular_coefficient',0),scalar('albedo_blend',0),scalar('environment_map_specular_contribution',0),scalar('roughness',1));gl.uniform2f(this.uniform(program,'cookAnalyticScale'),scalar('analytical_specular_contribution',0),scalar('analytical_anti_shadow_control',0));
      gl.uniform3fv(this.uniform(program,'cookFresnel'),vector('fresnel_color',[0,0,0]).slice(0,3));gl.uniform3fv(this.uniform(program,'cookTint'),vector('specular_tint',[0,0,0]).slice(0,3));gl.uniform4fv(this.uniform(program,'cookMaterialTransform'),vector('material_texture',[1,1,0,0]));
      // Cook material texture and plasma mask are mutually exclusive shader permutations.
      if(cook){gl.activeTexture(gl.TEXTURE0+13);gl.bindTexture(gl.TEXTURE_2D_ARRAY,this.materialArrays.get(material.cookMaterialMap?.url||''));}
      // Reuse samplers only where their original permutation cannot sample them.
      // This retains the WebGL2 minimum 16-unit budget without dropping Cook area.
      const textureMask=!material.nativeSky&&options.get('specular_mask')==='specular_mask_from_texture'&&!!material.specularMap;
      const maskSlot=!cook?11:material.alphaMode!=='clip'?7:!detailEmission?15:11;
      // Cook area owns unit 12. Two-detail materials can retain both source
      // inputs by using the unused detail-emission sampler for their detail 2.
      const detail2AreaSlotAvailable=!detailEmission&&(!textureMask||maskSlot!==15);
      const cookArea=cook&&(!multiDetail||detail2AreaSlotAvailable)&&this.cookLookups?.size===2&&(!textureMask||maskSlot!==11);
      if(!plasma&&textureMask){gl.activeTexture(gl.TEXTURE0+maskSlot);gl.bindTexture(gl.TEXTURE_2D,this.textures.get(material.specularMap.url));}
      gl.uniform4fv(this.uniform(program,'specularTransform'),vector('specular_mask_texture',[1,1,0,0]));gl.uniform1i(this.uniform(program,'specularMaskMode'),options.get('specular_mask')==='no_specular_mask'?0:!plasma&&textureMask?(maskSlot===7?3:maskSlot===15?4:2):1);
      gl.uniform1i(this.uniform(program,'cookAreaEnabled'),cookArea?1:0);
      if(cookArea){for(const [unit,name]of [[11,'cc0236'],[12,'dd0236']]){gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D,this.cookLookups.get(name));}}
      if(cookArea&&multiDetail){const legacy=!this.nativeMaterialTransferEnabled&&this.textures.has('legacy:'+detail2.url);gl.activeTexture(gl.TEXTURE0+15);gl.bindTexture(gl.TEXTURE_2D,this.textures.get(detail2Srgb?'srgb:'+detail2.url:legacy?'legacy:'+detail2.url:detail2.url));}
      // Masked chameleon never uses detail emission or the two-detail path.
      // Unit 15 is therefore available even when Cook area owns units 11/12.
      if(chameleonMasked){gl.activeTexture(gl.TEXTURE15);gl.bindTexture(gl.TEXTURE_2D,this.textures.get(material.chameleonMaskMap.url));}
      gl.uniform4f(this.uniform(program,'cookAreaParameters'),scalar('area_specular_contribution',0),scalar('fresnel_power',1),scalar('rim_fresnel_coefficient',0),scalar('rim_fresnel_power',1));gl.uniform3fv(this.uniform(program,'cookRimColor'),vector('rim_fresnel_color',[0,0,0]).slice(0,3));gl.uniform1f(this.uniform(program,'cookRimAlbedoBlend'),scalar('rim_fresnel_albedo_blend',0));
      const animated=this.nativeMaterialTransforms?.get(material.nativeParameters?.sourceTag);
      for(const [uniform,name]of[['noiseATransform','noise_map_a'],['noiseBTransform','noise_map_b'],['plasmaMaskTransform','alpha_mask_map']])gl.uniform4fv(this.uniform(program,uniform),animated?.[name]||vector(name,[1,1,0,0]));
      for(const [uniform,name]of[['plasmaMedium','color_medium'],['plasmaWide','color_wide'],['plasmaSharp','color_sharp']])gl.uniform4fv(this.uniform(program,uniform),vector(name,[0,0,0,0]));gl.uniform3f(this.uniform(program,'plasmaThinness'),scalar('thinness_medium',16),scalar('thinness_wide',4),scalar('thinness_sharp',32));
      gl.uniform4f(this.uniform(program,'phongPower'),scalar(names[0],1),scalar(names[1],1),scalar(names[2],1),scalar(names[3],0));gl.uniform4f(this.uniform(program,'phongScale'),scalar(names[4],0),scalar(names[5],0),scalar(names[6],0),scalar(names[7],0));
      gl.uniform3fv(this.uniform(program,'phongNormalTint'),vector('normal_specular_tint',[0,0,0]).slice(0,3));gl.uniform3fv(this.uniform(program,'phongGlancingTint'),vector('glancing_specular_tint',[0,0,0]).slice(0,3));
      if(parallaxUnit>=0){gl.activeTexture(gl.TEXTURE0+parallaxUnit);gl.bindTexture(gl.TEXTURE_2D,this.textures.get(material.heightMap.url));}
      // Halogram overlay and warp (entry_points APPLY_OVERLAYS / calc_parallax_ps). The
      // sky's static_per_vertex_color calls neither. HaloPrototype.halogramOverlays=false disables.
      const surfaceHalogram=halogram&&!material.nativeSky&&window.HaloPrototype?.halogramOverlays!==false,overlayMode=LocalScene.halogramOverlayMode(material,options,surfaceHalogram);
      gl.uniform1i(this.uniform(program,'overlayMode'),overlayMode);
      const overlayTint=vector('overlay_tint',[1,1,1,1]),overlayIntensity=scalar('overlay_intensity',1);gl.uniform3f(this.uniform(program,'overlayTint'),overlayTint[0]*overlayIntensity,overlayTint[1]*overlayIntensity,overlayTint[2]*overlayIntensity);
      gl.uniform4fv(this.uniform(program,'overlayTransform'),vector('overlay_map',[1,1,0,0]));gl.uniform4fv(this.uniform(program,'overlayDetailTransform'),vector('overlay_detail_map',[1,1,0,0]));gl.uniform4fv(this.uniform(program,'overlayMultiplyTransform'),vector('overlay_multiply_map',[1,1,0,0]));
      const srgbMap=t=>this.nativeMaterialTransferEnabled&&t?.gamma!==1&&this.textures.has('srgb:'+t?.url),overlayMaps=[[14,material.overlayMap],[7,material.overlayDetailMap],[11,material.overlayMultiplyMap]];
      gl.uniform3f(this.uniform(program,'overlayGammas'),...overlayMaps.map(([,t])=>srgbMap(t)?1:t?.gamma||2.2));
      if(overlayMode>0)for(const [unit,t]of overlayMaps)if(t){gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D,this.textures.get(srgbMap(t)?'srgb:'+t.url:t.url));}
      const warp=surfaceHalogram&&options.get('warp')==='from_texture'&&!!material.warpMap&&['warp_map','warp_amount_x','warp_amount_y'].every(name=>args.has(name));
      if(warp){gl.uniform1i(this.uniform(program,'parallaxMode'),3);gl.uniform4fv(this.uniform(program,'heightTransform'),vector('warp_map',[1,1,0,0]));gl.uniform2f(this.uniform(program,'warpAmount'),scalar('warp_amount_x',0),scalar('warp_amount_y',0));gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,this.textures.get(material.warpMap.url));}
    }
    // overlays_fx option for a surface halogram: 1 additive, 2 additive_detail, 3 multiply,
    // 4 multiply_and_additive_detail; 0 when its maps are missing or overlay_multiply_map
    // would share noiseA with plasma or a two_detail_overlay albedo.
    static halogramOverlayMode(material,options,surface=true){
      const mode={additive:1,additive_detail:2,multiply:3,multiply_and_additive_detail:4}[options.get('overlay')]??0;
      if(!surface||!mode||!material.overlayMap)return 0;
      if((mode===2||mode===4)&&!material.overlayDetailMap)return 0;
      if(mode===4&&(!material.overlayMultiplyMap||options.get('self_illumination')==='plasma'||options.get('albedo')==='two_detail_overlay'))return 0;
      return mode;
    }
    // The 2D sampler unit a world parallax height map can use without displacing
    // a sampler its material's permutation reads (units as bound above: 15 detail
    // emission / Cook-area detail 2 / masked chameleon / Cook clip specular mask,
    // 14 bump detail, 7 alpha test / masked bump / Cook specular mask, 2 emission).
    static parallaxHeightUnit(material,options){
      const illumination=options.get('self_illumination'),albedo=options.get('albedo'),bump=options.get('bump_mapping'),textureMask=options.get('specular_mask')==='specular_mask_from_texture';
      const cook=['cook_torrance','cook_torrance_rim_fresnel'].includes(options.get('material_model')),multiDetail=['two_detail','detail_blend','two_detail_black_point','two_detail_overlay'].includes(albedo);
      if(illumination!=='illum_detail'&&albedo!=='chameleon_albedo_masked'&&!(cook&&multiDetail)&&!(cook&&textureMask&&material.alphaMode==='clip'))return 15;
      if(bump!=='detail'&&bump!=='detail_masked')return 14;
      if(material.alphaMode!=='clip'&&bump!=='detail_masked'&&!(cook&&textureMask))return 7;
      if(!material.emissiveMap&&(!illumination||illumination==='off')&&bump!=='detail_masked')return 2;
      return -1;
    }
    uniform(p,n){if(this.programPreparation)this.assertActive();this.programPreparation?.requireReady(p);let locations=this.uniforms.get(p);if(!locations){locations=new Map();this.uniforms.set(p,locations);}if(!locations.has(n))locations.set(n,this.materialBlockLayout(p)?.members.get(n)??this.gl.getUniformLocation(p,n));return locations.get(n);}
    // std140 offsets of the program's NativeMaterialBlock (materialBlockSource),
    // read back from the linked program. Members resolve to block locations
    // ({materialBlock, word, kind, count}) instead of WebGL uniform locations.
    // One layout per linked program, shared by every scene and derived draw
    // object (first-use warm draws) that caches that program's locations.
    static materialBlockLayouts=new WeakMap();
    materialBlockLayout(program){
      const layouts=LocalScene.materialBlockLayouts;if(layouts.has(program))return layouts.get(program);
      const gl=this.gl,index=typeof gl.getUniformBlockIndex==='function'?gl.getUniformBlockIndex(program,'NativeMaterialBlock'):undefined;let layout=null;
      if(index!==undefined&&index!==gl.INVALID_INDEX){
        const indices=Array.from(gl.getActiveUniformBlockParameter(program,index,gl.UNIFORM_BLOCK_ACTIVE_UNIFORM_INDICES)),offsets=gl.getActiveUniforms(program,indices,gl.UNIFORM_OFFSET),types=gl.getActiveUniforms(program,indices,gl.UNIFORM_TYPE);
        const kinds=new Map([[gl.FLOAT,['f',1]],[gl.FLOAT_VEC2,['f',2]],[gl.FLOAT_VEC3,['f',3]],[gl.FLOAT_VEC4,['f',4]],[gl.INT,['i',1]],[gl.INT_VEC2,['i',2]],[gl.INT_VEC3,['i',3]],[gl.INT_VEC4,['i',4]],[gl.BOOL,['b',1]],[gl.BOOL_VEC2,['b',2]],[gl.BOOL_VEC3,['b',3]],[gl.BOOL_VEC4,['b',4]]]);
        layout={size:gl.getActiveUniformBlockParameter(program,index,gl.UNIFORM_BLOCK_DATA_SIZE),binding:this.materialBlockBinding??=gl.getParameter(gl.MAX_UNIFORM_BUFFER_BINDINGS)-1,members:new Map()};
        for(let i=0;i<indices.length;i++){const name=gl.getActiveUniform(program,indices[i]).name,kind=kinds.get(types[i]);if(!kind||offsets[i]%4)throw Error('Unsupported native material block member '+name);layout.members.set(name,{materialBlock:layout,word:offsets[i]/4,kind:kind[0],count:kind[1]});}
        gl.uniformBlockBinding(program,index,layout.binding);
      }
      layouts.set(program,layout);return layout;
    }
    static materialBlockData(size){const buffer=new ArrayBuffer(size);return {buffer,f32:new Float32Array(buffer),i32:new Int32Array(buffer)};}
    // Writes one uniform* call into block data with WebGL's checks for a
    // non-array uniform: a call whose arity, base type or value count does not
    // match is an INVALID_OPERATION no-op there, so it leaves the member unchanged.
    static writeMaterialBlock(data,member,name,args){
      const count=name.charCodeAt(7)-48,integer=name[8]==='i',vector=name.length===10;
      if(count!==member.count||member.kind==='f'&&integer||member.kind==='i'&&!integer)return false;
      const source=vector?args[1]:args,start=vector?args[2]??0:1;
      if(vector&&(args[3]||source.length-start)!==count)return false;
      const target=member.kind==='f'?data.f32:data.i32;
      for(let i=0;i<count;i++){const value=source[start+i];target[member.word+i]=member.kind==='b'?(value?1:0):value;}
      return true;
    }
    // Uploads block data to a buffer (created once per owner) and binds it.
    bindMaterialBlock(layout,data,buffer){
      const gl=this.gl;buffer??=this.keep('Buffer',gl.createBuffer());
      if(data){gl.bindBuffer(gl.UNIFORM_BUFFER,buffer);gl.bufferData(gl.UNIFORM_BUFFER,data.buffer,gl.DYNAMIC_DRAW);gl.bindBuffer(gl.UNIFORM_BUFFER,null);}
      if(this.boundMaterialBlock!==buffer){gl.bindBufferBase(gl.UNIFORM_BUFFER,layout.binding,buffer);this.boundMaterialBlock=buffer;}
      return buffer;
    }
    materialUniformGL(){
      if(this.materialGL)return this.materialGL;
      const values=this.materialUniformValues=new Map(),methods=new Map(),buffers=new Map(),gl=this.gl,scene=this;
      // The live evaluator route writes block members into one data block per
      // program; bindNativeMaterial uploads it after evaluation.
      const blockWrite=(location,name,args)=>{const layout=location.materialBlock;scene.directMaterialBlocks??=new WeakMap();let data=scene.directMaterialBlocks.get(layout);if(!data){data=LocalScene.materialBlockData(layout.size);scene.directMaterialBlocks.set(layout,data);}LocalScene.writeMaterialBlock(data,location,name,args);};
      // Only material-owned uniforms use this cache. Camera, meter, lighting,
      // opacity and other renderers continue to submit their own state normally.
      this.materialGL=new Proxy(gl,{get(target,name){const value=target[name];if(typeof value!=='function')return value;if(methods.has(name))return methods.get(name);let fn;
        if(/^uniform[1-4][fi]v?$/.test(name)){
          const count=Number(name[7]);
          if(name.endsWith('v'))fn=(location,input)=>{if(location===null)return;if(location.materialBlock){blockWrite(location,name,[location,input]);return;}const previous=values.get(location);let same=previous?.length===input.length;if(same)for(let i=0;i<input.length;i++)if(previous[i]!==input[i]){same=false;break;}if(same)return;gl[name](location,input);let buffer=buffers.get(location);if(!buffer||buffer.length!==input.length){buffer=new Array(input.length);buffers.set(location,buffer);}for(let i=0;i<input.length;i++)buffer[i]=input[i];values.set(location,buffer);};
          else fn=(location,a,b,c,d)=>{if(location===null)return;if(location.materialBlock){blockWrite(location,name,[location,a,b,c,d]);return;}const previous=values.get(location);if(previous?.length===count&&previous[0]===a&&(count<2||previous[1]===b)&&(count<3||previous[2]===c)&&(count<4||previous[3]===d))return;switch(count){case 1:gl[name](location,a);break;case 2:gl[name](location,a,b);break;case 3:gl[name](location,a,b,c);break;case 4:gl[name](location,a,b,c,d);break;}let buffer=buffers.get(location);if(!buffer||buffer.length!==count){buffer=new Array(count);buffers.set(location,buffer);}buffer[0]=a;if(count>1)buffer[1]=b;if(count>2)buffer[2]=c;if(count>3)buffer[3]=d;values.set(location,buffer);};
        }
        else fn=value.bind(gl);methods.set(name,fn);return fn;}});
      return this.materialGL;
    }
    // Native RGB -> xyY -> RGB operation order, halo3.dll RVA 0x1c4b6c.
    // The chromaticity round trip and float32 intermediates are observable.
    static atmosphereSunColor(color,intensity){
      const f=Math.fround,mul=(a,b)=>f(f(a)*f(b)),add=(a,b)=>f(a+b),sub=(a,b)=>f(a-b),[r,g,b]=color.map(f);
      const x=add(add(mul(r,.412424),mul(g,.357579)),mul(b,.180464)),y=add(add(mul(g,.715158),mul(r,.212656)),mul(b,.0721856)),z=add(add(mul(g,.119193),mul(r,.0193324)),mul(b,.950444));
      const sum=add(z,add(y,x)),cx=sum===0?0:f(x/sum),cy=sum===0?0:f(y/sum),Y=cy===0?0:f(intensity),scale=cy===0?0:f(Y/cy),X=mul(scale,cx),Z=mul(sub(sub(1,cx),cy),scale);
      return [sub(sub(mul(X,3.240479),mul(Y,1.537150)),mul(Z,.498535)),add(sub(mul(Y,1.875991),mul(X,.969256)),mul(Z,.041556)),add(sub(mul(X,.055648),mul(Y,.204043)),mul(Z,1.057311))];
    }
    // Converts one authored setting. Selecting/blending camera clusters remains
    // the caller's responsibility; this does not resolve a frame by itself.
    static atmosphereConstants(setting){
      if(!(setting.flags&1))return [0,0,0,0,0,0,0,-1,...new Array(20).fill(0)];
      if(!(setting.flags&2))throw Error('Atmosphere requires resolved real-sun input');
      const f=Math.fround,sun=LocalScene.atmosphereSunColor(setting.sunColor,setting.sunIntensity);
      if(!(setting.mieHeight>0)||!(setting.rayleighHeight>0))throw Error('Unsupported atmosphere height');
      const pitch=f(f(f(setting.sunPitch)/180)*f(Math.PI)),heading=f(f(f(setting.sunHeading)/180)*f(Math.PI)),g=f(setting.sunPhase);
      const out=[f(f(Math.cos(heading))*f(Math.sin(pitch))),f(f(Math.sin(heading))*f(Math.sin(pitch))),f(Math.cos(pitch)),setting.distanceBias,
        ...sun.map((v,i)=>f(v/f(f(setting.betaM[i])+f(setting.betaP[i])))),setting.maxThickness,
        ...setting.betaM.map(v=>f(f(v)*f(Math.LOG2E))),f(1+g),...setting.betaP.map(v=>f(f(v)*f(Math.LOG2E))),setting.seaLevel,
        ...setting.betaMTheta,setting.mieHeight,...setting.betaPTheta.map(v=>f(f(v)*f(1-f(g*g)))),setting.rayleighHeight,2*g,2*g,2*g,2*g];
      if(!out.every(Number.isFinite))throw Error('Nonfinite atmosphere constants');return out.map(f);
    }

    static atmosphereBlendConstants(settings,weights,realSun){
      const f=Math.fround,mul=(a,b)=>f(f(a)*f(b)),add=(a,b)=>f(f(a)+f(b));
      const a={sun:[0,0,0],direction:[0,0,0],betaM:[0,0,0],betaP:[0,0,0],betaMTheta:[0,0,0],betaPTheta:[0,0,0],distanceBias:0,maxThickness:0,sunPhase:0,seaLevel:0,mieHeight:0,rayleighHeight:0};let enabled=false;
      if(weights.length!==settings.length||!weights.every(v=>Number.isFinite(v)&&v>=0))throw Error('Resolved atmosphere weights required');
      settings.forEach((s,i)=>{const w=f(weights[i]);if(!(s.flags&1))return;if(w>0)enabled=true;if(!w)return;
        if(!(s.flags&2)&&(!realSun?.resolved||realSun.color?.length!==3||realSun.direction?.length!==3||![...realSun.color,...realSun.direction].every(Number.isFinite)))throw Error('Atmosphere requires resolved real-sun input');
        const sun=s.flags&2?LocalScene.atmosphereSunColor(s.sunColor,s.sunIntensity):realSun.color,pitch=mul(f(f(s.sunPitch)/180),Math.PI),heading=mul(f(f(s.sunHeading)/180),Math.PI),direction=s.flags&2?[mul(Math.cos(heading),Math.sin(pitch)),mul(Math.sin(heading),Math.sin(pitch)),f(Math.cos(pitch))]:realSun.direction;
        for(const key of ['sun','direction','betaM','betaP','betaMTheta','betaPTheta']){const v=key==='sun'?sun:key==='direction'?direction:s[key];for(let k=0;k<3;k++)a[key][k]=add(a[key][k],mul(v[k],w));}
        for(const key of ['distanceBias','maxThickness','sunPhase','seaLevel','mieHeight','rayleighHeight'])a[key]=add(a[key],mul(s[key],w));
      });
      if(!enabled)return [0,0,0,0,0,0,0,-1,...new Array(20).fill(0)];
      const norm=f(Math.sqrt(add(add(mul(a.direction[0],a.direction[0]),mul(a.direction[1],a.direction[1])),mul(a.direction[2],a.direction[2])))),direction=norm<f(.0001)?[0,0,-1]:a.direction.map(v=>mul(v,f(1/norm))),den=a.betaM.map((v,i)=>add(v,a.betaP[i])),sun=den.every(v=>v>f(.0001))?a.sun.map((v,i)=>f(v/den[i])):[0,0,0],g=a.sunPhase,phase=f(1-mul(g,g));
      return [...direction,a.distanceBias,...sun,Math.max(f(.1),a.maxThickness),...a.betaM.map(v=>mul(v,Math.LOG2E)),add(1,g),...a.betaP.map(v=>mul(v,Math.LOG2E)),a.seaLevel,...a.betaMTheta,a.mieHeight,...a.betaPTheta.map(v=>mul(v,phase)),a.rayleighHeight,...new Array(4).fill(add(g,g))];
    }
    static visiblePart(box,camera,basis,width,height){
      return LocalScene.visibleBounds(box,LocalScene.frustumPlanes(camera,basis,width,height));
    }
    static frustumPlanes(camera,basis,width,height){
      if(camera.nativeViewProjection){const m=camera.nativeViewProjection;if(m.length!==16||!Array.from(m).every(Number.isFinite))throw Error('Invalid native view-projection matrix');const rows=[0,1,2,3].map(r=>[0,1,2,3].map(c=>m[c*4+r])),plane=(axis,sign)=>rows[3].map((v,i)=>v+sign*rows[axis][i]);return[plane(0,1),plane(0,-1),plane(1,1),plane(1,-1),rows[2],plane(2,-1)];}
      const distance=camera.safeDistance||camera.distance||1,tan=Math.tan((camera.fov||1)/2),aspect=width/height;
      const source=camera.perspective?[[0,0,-1,distance-(camera.near??.1)],[0,0,1,(camera.far??250)-distance],[1,0,-tan*aspect,distance*tan*aspect],[-1,0,-tan*aspect,distance*tan*aspect],[0,1,-tan,distance*tan],[0,-1,-tan,distance*tan]]:[[1,0,0,width/(2*camera.scale)],[-1,0,0,width/(2*camera.scale)],[0,1,0,height/(2*camera.scale)],[0,-1,0,height/(2*camera.scale)]];
      return source.map(([x,y,z,offset])=>{const n=[0,1,2].map(a=>x*basis[a*3]+y*basis[a*3+1]+z*basis[a*3+2]);return [...n,offset-n[0]*camera.center[0]-n[1]*camera.center[1]-n[2]*camera.center[2]];});
    }
    static visibleBounds(box,planes){
      if(!box||!box.center.every(Number.isFinite))return true;
      for(const p of planes)if(p[3]+p[0]*box.center[0]+p[1]*box.center[1]+p[2]*box.center[2]+Math.abs(p[0])*box.radius[0]+Math.abs(p[1])*box.radius[1]+Math.abs(p[2])*box.radius[2]<-1e-5)return false;
      return true;
    }
    static sourceBoundsClusters(scene,bounds){
      const result=new Map(),spatial=scene.lightingSpatial,bsp=spatial?.bsps?.[0];
      if(spatial?.sourceMapHash!==scene.sourceMapHash||spatial?.bsps?.length!==1||!bsp||![24,32].includes(bsp.childBits))return result;
      const leafMask=bsp.childBits===24?0x7fffff:0x7fffffff;
      for(const part of scene.parts){
        if(part.sky||part.scenarioObject)continue;
        const box=bounds.get(part);if(!box||![...box.center,...box.radius].every(Number.isFinite))continue;
        const ids=new Set(),stack=[0];let visits=0,invalid=false;
        while(stack.length){
          if(++visits>10000){invalid=true;break;}
          const node=bsp.nodes[stack.pop()],plane=bsp.planes[node?.[0]];if(!plane){invalid=true;break;}
          const distance=plane[0]*box.center[0]+plane[1]*box.center[1]+plane[2]*box.center[2]-plane[3],radius=Math.abs(plane[0])*box.radius[0]+Math.abs(plane[1])*box.radius[1]+Math.abs(plane[2])*box.radius[2]+.05;
          const add=child=>{if(child===-1)return;if(child<0){const cluster=bsp.leaves[child&leafMask];if(!Number.isInteger(cluster)||cluster<0||cluster>=bsp.clusters.length)invalid=true;else ids.add(cluster);}else stack.push(child);};
          if(distance<=radius)add(node[1]);if(distance>=-radius)add(node[2]);if(invalid)break;
        }
        if(!invalid&&ids.size&&(!Number.isInteger(part.sourceCluster)||ids.has(part.sourceCluster)))result.set(part,ids);
      }
      return result;
    }
    static visibleSourceClusters(scene,location,camera,basis,planes){
      const spatial=scene.lightingSpatial,bsp=spatial?.bsps?.[0];
      if(!camera.perspective||spatial?.bsps?.length!==1||!bsp||location?.outside||location?.bsp!==bsp.index||!Number.isInteger(location.cluster)||location.cluster<0||location.cluster>=bsp.clusters.length||bsp.clusters.some(c=>c.seams))return null;
       const distance=camera.safeDistance||camera.distance||1,eye=camera.center.map((v,i)=>v+basis[i*3+2]*distance),visible=new Set([location.cluster]);let visits=0,invalid=false;
       // A portal path owns its clipping planes until that recursive branch
       // returns. Reuse the path, frustum and edge-plane slots between sibling
       // branches instead of allocating arrays and Sets for every portal.
       const frustum=planes.slice(),path=new Set([location.cluster]),edgePlanes=[];
       const walk=cluster=>{
        if(++visits>20000){invalid=true;return;}
        for(const index of bsp.clusters[cluster].portals){
          const portal=bsp.portals[index],next=portal?.back===cluster?portal.front:portal?.front===cluster?portal.back:-1;
          if(!portal||next<0||next>=bsp.clusters.length||!Array.isArray(portal.vertices)||portal.vertices.length<3){invalid=true;return;}
           if(path.has(next))continue;
           let clippedOut=false;
           for(const plane of frustum){let accepted=false;
             for(const vertex of portal.vertices)if(plane[3]+plane[0]*vertex[0]+plane[1]*vertex[1]+plane[2]*vertex[2]>=-1e-4){accepted=true;break;}
             if(!accepted){clippedOut=true;break;}
           }
           if(clippedOut)continue;
          visible.add(next);
           const savedLength=frustum.length;
          for(let i=0;i<portal.vertices.length;i++){
              const vertex=portal.vertices[i],other=portal.vertices[(i+1)%portal.vertices.length];
              // Decoded portals use ordinary arrays. Preserve TypedArray.map's
              // component rounding if an alternate source supplies typed rows.
              const a=Array.isArray(vertex)?null:vertex.map((value,axis)=>value-eye[axis]),b=Array.isArray(other)?null:other.map((value,axis)=>value-eye[axis]);
              const ax=a?a[0]:vertex[0]-eye[0],ay=a?a[1]:vertex[1]-eye[1],az=a?a[2]:vertex[2]-eye[2],bx=b?b[0]:other[0]-eye[0],by=b?b[1]:other[1]-eye[1],bz=b?b[2]:other[2]-eye[2];
             let nx=ay*bz-az*by,ny=az*bx-ax*bz,nz=ax*by-ay*bx,constant=-(((0+nx*eye[0])+ny*eye[1])+nz*eye[2]);
             if(((constant+nx*portal.center[0])+ny*portal.center[1])+nz*portal.center[2]<0){nx=-nx;ny=-ny;nz=-nz;constant=-constant;}
             if(Math.hypot(nx,ny,nz)>1e-6){const slot=frustum.length,plane=edgePlanes[slot]??(edgePlanes[slot]=[0,0,0,0]);plane[0]=nx;plane[1]=ny;plane[2]=nz;plane[3]=constant;frustum.push(plane);}
          }
           path.add(next);walk(next);path.delete(next);frustum.length=savedLength;if(invalid)return;
        }
      };
       walk(location.cluster);if(invalid)return null;
      // Include immediately adjacent authored clusters at portal boundaries.
      for(const cluster of [...visible])for(const index of bsp.clusters[cluster].portals){const portal=bsp.portals[index];visible.add(portal.back===cluster?portal.front:portal.back);}
      return visible;
    }
    static surfaceRuns(parts,cache){
      const runs=cache?(cache.runs??=[]):[],pool=cache?(cache.pool??=[]):[];runs.length=0;for(const part of parts){const last=runs[runs.length-1];if(last&&last.start+last.count===part.start&&last.material===part.material&&last.lightAtlas===part.lightAtlas&&last.reflectionCube===part.reflectionCube&&last.singleProbe===part.singleProbe&&last.twoSided===!!part.twoSided)last.count+=part.count;else {const run=pool[runs.length]??={};run.start=part.start;run.count=part.count;run.material=part.material;run.lightAtlas=part.lightAtlas;run.reflectionCube=part.reflectionCube;run.singleProbe=part.singleProbe;run.twoSided=!!part.twoSided;runs.push(run);}}return runs;
    }
    static submissionRuns(parts,cache){
      if(cache){const runs=cache.runs??=[],pool=cache.pool??=[];runs.length=0;for(const part of parts){let run=runs[runs.length-1];if(!run||run.material!==part.material||run.lightAtlas!==part.lightAtlas||run.reflectionCube!==part.reflectionCube||run.singleProbe!==part.singleProbe||run.twoSided!==part.twoSided){run=pool[runs.length]??={counts:new Int32Array(8),offsets:new Int32Array(8)};run.material=part.material;run.lightAtlas=part.lightAtlas;run.reflectionCube=part.reflectionCube;run.singleProbe=part.singleProbe;run.twoSided=part.twoSided;run.size=0;runs.push(run);}if(run.size===run.counts.length){const counts=new Int32Array(run.size*2),offsets=new Int32Array(run.size*2);counts.set(run.counts);offsets.set(run.offsets);run.counts=counts;run.offsets=offsets;}run.counts[run.size]=part.count;run.offsets[run.size++]=part.start*4;}return runs;}
      const runs=[];for(const part of parts){let run=runs[runs.length-1];if(!run||run.material!==part.material||run.lightAtlas!==part.lightAtlas||run.reflectionCube!==part.reflectionCube||run.singleProbe!==part.singleProbe||run.twoSided!==part.twoSided){run={material:part.material,lightAtlas:part.lightAtlas,reflectionCube:part.reflectionCube,singleProbe:part.singleProbe,twoSided:part.twoSided,counts:[],offsets:[]};runs.push(run);}run.counts.push(part.count);run.offsets.push(part.start*4);}
      for(const run of runs){run.counts=new Int32Array(run.counts);run.offsets=new Int32Array(run.offsets);}return runs;
    }
    nativeDepthProgram(){
      // Selecting a draw route must never submit or synchronously link it.
      this.assertActive();
      return this.programPreparation.requireReady(this.nativeProjectionProgram);
    }
    // Diagnostics: authored materials selecting option values without a renderer
    // path (LocalScene.materialCoverage), computed once per scene.
    materialCoverageReport(){
      if(this.coverageReportScene===this.scene)return this.coverageReport;
      const sky=new Set(this.scene.parts.filter(p=>p.sky).map(p=>p.material)),rows=[];
      this.scene.materials.forEach((m,i)=>{const issues=LocalScene.materialCoverage(m,{sky:sky.has(i)});if(issues.length)rows.push({index:i,name:m.name,sourceTag:m.nativeParameters?.sourceTag??null,group:m.nativeParameters?.sourceGroup??null,sky:sky.has(i),issues});});
      this.coverageReportScene=this.scene;return this.coverageReport={schema:'mcc-world-material-coverage/v1',materials:this.scene.materials.length,unsupported:rows.length,perPixelEnvironment:this.perPixelEnvironmentStatus??null,rows};
    }
    // Parts this pass presents before replaced placements are removed: no sky
    // (drawn separately), no invisible light quads, and multiplayer goal markers
    // only in the game types that use them (flag bases 1-2, hill markers 7).
    presentedPart(p,gameType=window.HALO_REPLAY?.combat?.mode){return !p.sky&&this.scene.materials[p.material]?.name!=='z_invis_lightquad'&&(!/\\mp_flag_base\\/.test(p.model||'')||[1,2].includes(gameType))&&(!/\\mp_(circle|area_emitter)\\/.test(p.model||'')||gameType===7);}
    sourceDrawParts(options){
      const replaced=options.environment?.replaced||[],gameType=window.HALO_REPLAY?.combat?.mode,excludedKey=JSON.stringify([replaced,gameType]);
      if(this.drawPartsSource!==this.scene.parts||this.drawPartsExcludedKey!==excludedKey){const excluded=new Set(replaced);this.drawParts=this.scene.parts.filter(p=>this.presentedPart(p,gameType)&&(!p.scenarioPlacement||!excluded.has(p.scenarioPlacement.kind+':'+p.scenarioPlacement.index)));this.skyParts=this.scene.parts.filter(p=>p.sky&&(window.HaloPrototype?.skyCoverage===false||LocalScene.skyMaterialDrawable(this.scene.materials[p.material])));this.skyParts=[...this.skyParts.filter(p=>['opaque','clip'].includes(this.scene.materials[p.material]?.alphaMode)),...this.skyParts.filter(p=>!['opaque','clip'].includes(this.scene.materials[p.material]?.alphaMode)).reverse()];this.skyMaterials=new Map(this.skyParts.map(p=>[p.material,{...this.scene.materials[p.material],nativeSky:true}]));this.skyRadius=Math.max(0,...this.skyParts.map(p=>{const b=this.partBounds.get(p);return Math.hypot(...b.center.map((c,i)=>Math.abs(c)+b.radius[i]));}));this.drawPartsSource=this.scene.parts;this.drawPartsExcludedKey=excludedKey;}
      return {replaced,gameType};
    }
    nativeFirstUseView(parts){
      // A limited submission cannot certify the original map's shadow, sky,
      // exclusion or complete draw lists. Mutable submission state stays here.
      return Object.assign(Object.create(this),{scene:{...this.scene,parts},drawPartsSource:null,drawPartsExcludedKey:null,drawParts:null,skyParts:null,skyMaterials:null,skyRadius:0,shadowKey:undefined,lightLow:null,lightSize:null,surfaceRunCache:{},submissionRunCache:{},materialCommands:new WeakMap(),materialGL:null,materialUniformValues:new Map(),materialTextureState:new Array(96).fill(false),previousMaterialCommands:null,boundAtmosphere:null,frameAtmosphere:null,materialAtmospheres:new Map(),nativeMaterialCache:new WeakMap(),nativeSamplerCache:this.nativeSamplerCache??=new Map(),boundNativeSamplerUnits:new Set(),nativeCameraLocation:this.nativeCameraLocation?structuredClone(this.nativeCameraLocation):undefined,exposurePolicyKey:undefined,effects:null,multiDraw:false,autoExposureEnabled:false});
    }
    static unbindTextures(gl,textures){
      // Explicit unbinding before deletion keeps Chromium's cached unit
      // bindings equal to GL's: its deleteTexture can skip 3D/array-only units.
      if(!textures.size)return;const active=gl.getParameter(gl.ACTIVE_TEXTURE),targets=[[gl.TEXTURE_2D,gl.TEXTURE_BINDING_2D],[gl.TEXTURE_3D,gl.TEXTURE_BINDING_3D],[gl.TEXTURE_CUBE_MAP,gl.TEXTURE_BINDING_CUBE_MAP],[gl.TEXTURE_2D_ARRAY,gl.TEXTURE_BINDING_2D_ARRAY]];
      for(let unit=0,count=gl.getParameter(gl.MAX_COMBINED_TEXTURE_IMAGE_UNITS);unit<count;unit++){gl.activeTexture(gl.TEXTURE0+unit);for(const[target,binding]of targets)if(textures.has(gl.getParameter(binding)))gl.bindTexture(target,null);}
      gl.activeTexture(active);
    }
    static captureNativeFirstUseState(gl){
      // All queries precede submission. Never query driver state with newly
      // submitted first-use work outstanding.
      const get=name=>gl.getParameter(gl[name]),state={read:get('READ_FRAMEBUFFER_BINDING'),draw:get('DRAW_FRAMEBUFFER_BINDING'),viewport:get('VIEWPORT'),scissor:get('SCISSOR_BOX'),program:get('CURRENT_PROGRAM'),vao:get('VERTEX_ARRAY_BINDING'),active:get('ACTIVE_TEXTURE'),depthWrite:get('DEPTH_WRITEMASK'),depthFunction:get('DEPTH_FUNC'),depthClear:get('DEPTH_CLEAR_VALUE'),depthRange:get('DEPTH_RANGE'),clear:get('COLOR_CLEAR_VALUE'),colorMask:get('COLOR_WRITEMASK'),stencilClear:get('STENCIL_CLEAR_VALUE'),stencilFrontMask:get('STENCIL_WRITEMASK'),stencilBackMask:get('STENCIL_BACK_WRITEMASK'),cull:get('CULL_FACE_MODE'),front:get('FRONT_FACE'),src:get('BLEND_SRC_RGB'),dst:get('BLEND_DST_RGB'),srcA:get('BLEND_SRC_ALPHA'),dstA:get('BLEND_DST_ALPHA'),eq:get('BLEND_EQUATION_RGB'),eqA:get('BLEND_EQUATION_ALPHA'),offset:get('POLYGON_OFFSET_FACTOR'),units:get('POLYGON_OFFSET_UNITS'),enabled:[gl.DEPTH_TEST,gl.STENCIL_TEST,gl.CULL_FACE,gl.BLEND,gl.SCISSOR_TEST,gl.POLYGON_OFFSET_FILL].map(cap=>[cap,gl.isEnabled(cap)]),textures:[]};
      const count=Math.min(32,get('MAX_COMBINED_TEXTURE_IMAGE_UNITS'));
      // Chromium can keep reporting a deleted 3D/array texture on a high unit
      // after its max-unit recompute (L-5). GL already unbound it; restore null.
      const live=name=>{const texture=get(name);return texture&&!gl.isTexture(texture)?null:texture;};
      for(let unit=0;unit<count;unit++){gl.activeTexture(gl.TEXTURE0+unit);state.textures.push([unit,live('TEXTURE_BINDING_2D'),live('TEXTURE_BINDING_3D'),live('TEXTURE_BINDING_CUBE_MAP'),live('TEXTURE_BINDING_2D_ARRAY'),get('SAMPLER_BINDING')]);}gl.activeTexture(state.active);
      return ()=>{gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,state.draw);gl.bindFramebuffer(gl.READ_FRAMEBUFFER,state.read);gl.viewport(...state.viewport);gl.scissor(...state.scissor);gl.depthMask(state.depthWrite);gl.depthFunc(state.depthFunction);gl.clearDepth(state.depthClear);gl.depthRange(...state.depthRange);gl.clearColor(...state.clear);gl.colorMask(...state.colorMask);gl.clearStencil(state.stencilClear);gl.stencilMaskSeparate(gl.FRONT,state.stencilFrontMask);gl.stencilMaskSeparate(gl.BACK,state.stencilBackMask);gl.cullFace(state.cull);gl.frontFace(state.front);gl.blendFuncSeparate(state.src,state.dst,state.srcA,state.dstA);gl.blendEquationSeparate(state.eq,state.eqA);gl.polygonOffset(state.offset,state.units);for(const[cap,enabled]of state.enabled)enabled?gl.enable(cap):gl.disable(cap);for(const[unit,two,three,cube,array,sampler]of state.textures){gl.activeTexture(gl.TEXTURE0+unit);for(const[target,texture]of[[gl.TEXTURE_2D,two],[gl.TEXTURE_3D,three],[gl.TEXTURE_CUBE_MAP,cube],[gl.TEXTURE_2D_ARRAY,array]])gl.bindTexture(target,texture);gl.bindSampler(unit,sampler);}gl.useProgram(state.program);gl.bindVertexArray(state.vao);gl.activeTexture(state.active);};
    }
    async prepareNativeSurfaceFirstUse(camera,bounds,options,profile,post,output,{signal,onProgress,rasterState}={}){
      const gl=this.gl,manager=this.programPreparation,startedAt=performance.now(),stats={state:'preparing',startedAt,sourceMapHash:this.scene.sourceMapHash,programRoute:camera.nativeViewProjection?'native-projection':'authored-surface',parts:0,configurations:0,stages:[]};
      const contextValid=()=>this.programPreparation===manager&&post.gl===gl&&!manager.contextInvalidated&&!post.contextInvalidated&&!gl.isContextLost();
      const check=()=>{this.assertActive();if(signal?.aborted)throw Error('Native first-use preparation cancelled');if(this.programPreparation!==manager||post.gl!==gl||post.disposed||post.contextInvalidated||gl.isContextLost())throw Error('Native first-use context invalidated');};
      check();if(!Number.isFinite(profile?.exposure)||!Number.isFinite(profile?.alternateExposure)||!(profile?.bloom?.hdrScale>0))throw Error('Resolved native first-use radiance required');
      const view=this.nativeFirstUseView(this.scene.parts);view.diagnosticOutput=0;
      const program=camera.nativeViewProjection?view.nativeDepthProgram():view.nativeMaterialShaderSpecializationEnabled===true?view.preparedSurfaceProgram():view.program;manager.requireReady(program);
      view.sourceDrawParts(options);const basis=window.HaloRenderer.basis(camera),planes=LocalScene.frustumPlanes(camera,basis,this.parent.canvas.clientWidth,this.parent.canvas.clientHeight),visible=view.drawParts.filter(part=>LocalScene.visibleBounds(this.partBounds.get(part),planes)),stages=new Map();
      const add=(part,configuration)=>{if(part.count>0&&!stages.has(configuration))stages.set(configuration,part);};
      if(this.skyEnabled!==false)for(const part of view.skyParts){const alpha=this.scene.materials[part.material]?.alphaMode;add(part,'sky:'+(alpha==='opaque'?'opaque':alpha==='additive'?'additive':'blend'));}
      for(const part of visible){const alpha=this.scene.materials[part.material]?.alphaMode;add(part,'world:'+(['blend','pre_multiplied','additive'].includes(alpha)?alpha:'opaque'));}
      this.nativeFirstUsePrograms??=new WeakMap();let ready=this.nativeFirstUsePrograms.get(program);if(!ready)this.nativeFirstUsePrograms.set(program,ready=new Set());
      const depthFunction=options.nativeGeometry?.depthFunction??rasterState?.depthFunction??gl.getParameter(gl.DEPTH_FUNC),depthClear=options.nativeGeometry?.depthClear??rasterState?.depthClear??gl.getParameter(gl.DEPTH_CLEAR_VALUE),depthRange=rasterState?.depthRange??Array.from(gl.getParameter(gl.DEPTH_RANGE));
      Object.assign(stats,{depthFunction,depthClear,depthRange});const configurationKey=JSON.stringify([view.materialConfigKey(),output.internal,gl.SRGB8_ALPHA8,gl.DEPTH32F_STENCIL8,depthFunction,depthRange,'dual-radiance-mrt']);
      const pending=[...stages].filter(([configuration])=>!ready.has(configurationKey+'|'+configuration));stats.configurations=stages.size;stats.cachedConfigurations=stages.size-pending.length;
      try{
        // Allocation/completeness queries happen before any surface submission.
        const targetsStartedAt=performance.now(),buffers=post.prepareFirstFrameTargets(output.width,output.height);stats.targetPreparationMs=performance.now()-targetsStartedAt;onProgress?.(stats);
        for(const[configuration,part]of pending){
          check();const stage={configuration,sourcePart:this.scene.parts.indexOf(part),material:part.material,sourceTag:this.scene.materials[part.material]?.nativeParameters?.sourceTag??null,model:part.model??null,start:part.start,sourceCount:part.count,submittedCount:Math.min(part.count,3),submitMs:0,fenceWaitMs:0,polls:0,pollMaxMs:0,state:'submit'};stats.stages.push(stage);onProgress?.(stats);
          const captureAt=performance.now(),restore=LocalScene.captureNativeFirstUseState(gl),warm=this.nativeFirstUseView([part]);stage.stateCaptureMs=performance.now()-captureAt;let sync,submissionError;
          const submitAt=performance.now();
          try{
            Object.assign(warm,{exposure:profile.exposure,nativeEmissiveExposure:profile.alternateExposure,nativeSceneOutput:true,nativeHdrScale:profile.bloom.hdrScale,diagnosticOutput:0});
            gl.bindFramebuffer(gl.FRAMEBUFFER,buffers.ldr.framebuffer);gl.viewport(0,0,output.width,output.height);gl.drawBuffers([gl.COLOR_ATTACHMENT0,gl.COLOR_ATTACHMENT1]);gl.enable(gl.SCISSOR_TEST);gl.scissor(Math.floor(output.width/2),Math.floor(output.height/2),1,1);gl.enable(gl.DEPTH_TEST);gl.disable(gl.STENCIL_TEST);gl.disable(gl.POLYGON_OFFSET_FILL);gl.depthFunc(depthFunction);gl.depthMask(true);gl.depthRange(...depthRange);gl.colorMask(true,true,true,true);gl.clearDepth(depthClear);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);for(let unit=0;unit<32;unit++)gl.bindSampler(unit,null);
            warm.draw(camera,bounds,{...options,managedState:true,renderTarget:buffers.ldr,meterCollected:true,[nativeFirstUsePass]:true});
            sync=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);if(!sync)throw Error('Native first-use fence unavailable');gl.flush();stats.parts++;stage.submitMs=performance.now()-submitAt;
          }catch(error){submissionError=error;
          }finally{
            // Uniform contents changed on the shared actual program. Restoring
            // CPU "already bound" values would incorrectly skip the full draw.
            this.materialUniformValues?.clear();this.previousMaterialCommands=null;this.materialTextureState?.fill(false);this.boundAtmosphere=null;this.boundMaterialBlock=null;this.boundNativeSamplerUnits?.clear();
            if(contextValid())restore();
          }
          if(submissionError){if(sync&&contextValid())gl.deleteSync(sync);throw submissionError;}
          stage.state='fence';const fenceAt=performance.now();onProgress?.(stats);
          try{await new Promise((resolve,reject)=>{const poll=()=>{try{check();const began=performance.now(),result=gl.clientWaitSync(sync,0,0);stage.polls++;stage.pollMaxMs=Math.max(stage.pollMaxMs,performance.now()-began);stage.fenceWaitMs=performance.now()-fenceAt;onProgress?.(stats);if(result===gl.WAIT_FAILED)throw Error('Native first-use fence failed');if(result===gl.TIMEOUT_EXPIRED){setTimeout(poll,5);return;}if(result!==gl.ALREADY_SIGNALED&&result!==gl.CONDITION_SATISFIED)throw Error('Native first-use fence status unsupported');resolve();}catch(error){reject(error);}};setTimeout(poll,0);});check();ready.add(configurationKey+'|'+configuration);stage.state='ready';}
          finally{if(sync&&contextValid())gl.deleteSync(sync);}
        }
        check();Object.assign(stats,{state:'ready',elapsedMs:performance.now()-startedAt});onProgress?.(stats);return stats;
      }catch(error){Object.assign(stats,{state:signal?.aborted?'cancelled':'error',reason:error.message,elapsedMs:performance.now()-startedAt});onProgress?.(stats);throw error;}
    }
    draw(camera,bounds,options){
      this.assertActive();
      this.nativeMaterialTime=Number.isFinite(options.effectTime)?options.effectTime:performance.now()/1000;
      this.programPreparation.requireReady(this.program);this.programPreparation.requireReady(this.shadow);if(this.effects)this.programPreparation.requireReady(this.effects.program);if(camera.nativeViewProjection)this.nativeDepthProgram();
      if(!options.meterCollected)this.collectMeterReadback();
      let atmosphere=options.atmosphere;
      if(atmosphere&&(!atmosphere.resolvedFrameState||atmosphere.constants?.length!==28||!Array.from(atmosphere.constants).every(Number.isFinite)))throw Error('Resolved atmosphere vectors required');
      (this.materialTextureState??=new Array(96)).fill(false);
      const gl=this.gl,canvas=this.parent.canvas,clip=options.clipGeometry!==false,{replaced,gameType}=this.sourceDrawParts(options);
      const sourceParts=options.nativeGeometryParts??this.drawParts,key=JSON.stringify([bounds,clip,replaced,gameType]),cameraBasis=window.HaloRenderer.basis(camera);
      // Blended patchy fog state (halo3-patchy-fog.js blend, tag_test 1405F4550) for this frame's
      // camera; only produced together with resolved atmosphere constants (PatchyFogPS 3F0005..3F000B).
      this.patchyFogBlend=null;
      if(this.scene.lightingSpatial&&window.Halo3Spatial){
        const spatial=this.scene.lightingSpatial;
        if(spatial.sourceMapHash!==this.scene.sourceMapHash)throw Error('Spatial lighting map hash mismatch');
        const activeMask=options.activeBspMask??(spatial.bsps.length===1?1<<spatial.bsps[0].index:null);
        if(activeMask!==null){const distance=camera.safeDistance||camera.distance||1,eye=camera.center.map((v,i)=>v+cameraBasis[i*3+2]*distance);this.nativeCameraLocation=window.Halo3Spatial.locate(spatial,eye,activeMask,this.nativeCameraLocation);
          this.nativeRealSun=this.scene.atmosphere?.realSuns?.find(s=>s.bsp===this.nativeCameraLocation.bsp);
          if(!atmosphere&&Number.isInteger(options.nativeGameMode)&&this.scene.atmosphere?.controls&&this.nativeCameraLocation.bsp>=0){
            try{
            const {weights,effectWeights}=window.Halo3Spatial.atmosphereBlend(spatial,this.scene.atmosphere,eye,this.nativeCameraLocation,options.nativeGameMode),selected=weights.flatMap((weight,index)=>weight?[{weight,index}]:[]);
            const settings=this.scene.atmosphere.settings,contributing=selected.map(s=>settings[s.index]).filter(s=>s.flags&1);
            if(contributing.every(s=>s.flags&2)||this.nativeRealSun?.resolved){
              atmosphere={resolvedFrameState:true,constants:LocalScene.atmosphereBlendConstants(settings,weights,this.nativeRealSun)};
              this.patchyFogBlend=globalThis.Halo3PatchyFog?globalThis.Halo3PatchyFog.blend(settings,weights):null;
              this.nativeAtmosphereStatus={resolved:true,settings:selected.map(s=>settings[s.index].name),weights,effectWeights,patchyFog:!contributing.some(s=>s.flags&4)?'absent':!this.scene.atmosphere.controls.patchyFog?'extractor-fields-missing':this.patchyFogBlend?'native-pass':'module-missing'};
            }else this.nativeAtmosphereStatus={resolved:false,reason:'Real-sun input required',weights,effectWeights};
            }catch(error){if(error.code!=='NATIVE_ATMOSPHERE_SEAMS')throw error;this.nativeAtmosphereStatus={resolved:false,reason:error.message};}
          }
        }
        else this.nativeCameraLocation={unresolved:'Active native BSP mask required for multi-BSP scene'};
      }
      const exposurePolicyKey=JSON.stringify([this.nativeCameraLocation?.bsp,this.nativeCameraLocation?.cluster]);
      if(this.exposurePolicyKey!==exposurePolicyKey){this.nativeExposurePolicy=LocalScene.exposurePolicy(this.scene.cameraFx,this.scene.lightingSpatial,this.nativeCameraLocation);this.exposurePolicyKey=exposurePolicyKey;}
      // Decorator wind/LOD frame state (halo3-decorators.js): render target pixels feed decorator_res_scaled.
      this.decorators?.beginFrame(camera,cameraBasis,{width:options.renderTarget?.width??canvas.width,height:options.renderTarget?.height??canvas.height});
      const planes=LocalScene.frustumPlanes(camera,cameraBasis,canvas.clientWidth,canvas.clientHeight),clusters=window.HaloPrototype?.portalCulling===true&&this.hasSourceClusters&&!options.nativeGeometryParts&&!options[nativeFirstUsePass]?LocalScene.visibleSourceClusters(this.scene,this.nativeCameraLocation,camera,cameraBasis,planes):null,culledParts=clusters?sourceParts.filter(part=>{const ids=this.partClusters.get(part);if(!ids)return true;for(const id of ids)if(clusters.has(id))return true;return false;}):sourceParts,parts=window.HaloPrototype?.mapGrouping&&!options.nativeGeometryParts&&!options[nativeFirstUsePass]?(this.prototypeGrouping??=new globalThis.HaloPrototypeMapGrouping()).order(this,culledParts,this.partBounds,this.scene.materials,camera,this.scene.parts):culledParts,visible=parts.filter(part=>LocalScene.visibleBounds(this.partBounds.get(part),planes)&&(!part.decoratorBlock||!this.decorators||this.decorators.blockVisible(part)));
      // Forward alpha surfaces retain authored albedo alpha and must be drawn
      // after opaque depth, back to front. Sort parts before coalescing runs.
      const transparent=visible.filter(part=>['blend','pre_multiplied'].includes(this.scene.materials[part.material]?.alphaMode));
      const viewDepth=part=>{const c=this.partBounds.get(part).center;return cameraBasis[2]*c[0]+cameraBasis[5]*c[1]+cameraBasis[8]*c[2];};
      transparent.sort((a,b)=>viewDepth(a)-viewDepth(b));
      const visibleParts=LocalScene.surfaceRuns([...visible.filter(part=>!['blend','pre_multiplied'].includes(this.scene.materials[part.material]?.alphaMode)),...transparent],this.surfaceRunCache??={});
      // Ordinary source meshes include authored backfaces where needed. The
      // decorator set instead requests two-sided rasterization for its blades.
      const managed=options.managedState===true,destination=managed?(options.renderTarget?.framebuffer??null):gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING),destinationViewport=managed?[0,0,options.renderTarget?.width??canvas.width,options.renderTarget?.height??canvas.height]:gl.getParameter(gl.VIEWPORT);const culling=managed?true:gl.isEnabled(gl.CULL_FACE);gl.enable(gl.CULL_FACE);gl.cullFace(gl.BACK);gl.frontFace(gl.CCW);
      const common=p=>{if(!options.nativeGeometryParts){gl.uniformMatrix3fv(this.uniform(p,'lightView'),false,this.lightView);gl.uniform3fv(this.uniform(p,'lightLow'),this.lightLow);gl.uniform3fv(this.uniform(p,'lightSize'),this.lightSize);}gl.uniform1i(this.uniform(p,'clipGeometry'),clip?1:0);gl.uniform3fv(this.uniform(p,'low'),bounds.map(a=>a[0]));gl.uniform3fv(this.uniform(p,'high'),bounds.map(a=>a[1]));};
      gl.bindVertexArray(this.vao);
      if(!options.nativeGeometryParts&&key!==this.shadowKey){const b=clip?bounds:this.scene.bounds,points=[];for(let i=0;i<8;i++){const p=b.map((a,j)=>a[(i>>j)&1]),m=this.lightView;points.push([0,1,2].map(a=>m[a]*p[0]+m[a+3]*p[1]+m[a+6]*p[2]));}this.lightLow=[0,1,2].map(a=>Math.min(...points.map(p=>p[a]))-1);this.lightSize=[0,1,2].map(a=>Math.max(...points.map(p=>p[a]))-this.lightLow[a]+1);
        if(!options[nativeFirstUsePass]){const shadowDepthFunction=this.trackedDepthFunction(),shadowDepthClear=gl.getParameter(gl.DEPTH_CLEAR_VALUE);gl.depthFunc(gl.LESS);gl.clearDepth(1);gl.bindFramebuffer(gl.FRAMEBUFFER,this.fbo);gl.viewport(0,0,1024,1024);gl.clear(gl.DEPTH_BUFFER_BIT);gl.useProgram(this.shadow);common(this.shadow);gl.enable(gl.POLYGON_OFFSET_FILL);gl.polygonOffset(1,2);const shadowParts=clusters&&window.HaloPrototype?.mapGrouping?(this.prototypeGrouping??=new globalThis.HaloPrototypeMapGrouping()).order(this,sourceParts,this.partBounds,this.scene.materials,camera,this.scene.parts):parts;if(!this.drawStaticMachineShadows(this.shadowCasterParts(shadowParts),this.shadowCasterParts(window.HaloPrototype?.mapGrouping?sourceParts:shadowParts),key))this.drawShadowParts(this.shadowCasterParts(shadowParts),this.shadowCasterParts(window.HaloPrototype?.mapGrouping?sourceParts:shadowParts));gl.enable(gl.CULL_FACE);gl.disable(gl.POLYGON_OFFSET_FILL);gl.depthFunc(shadowDepthFunction);gl.clearDepth(shadowDepthClear);gl.bindFramebuffer(gl.FRAMEBUFFER,destination);gl.viewport(...destinationViewport);this.shadowKey=key;}}
      const p=camera.nativeViewProjection?this.nativeDepthProgram():this.nativeMaterialShaderSpecializationEnabled===true&&!options.nativeGeometryParts?this.preparedSurfaceProgram():this.program;gl.useProgram(p);gl.uniform1i(this.uniform(p,'nativeGeometryOutput'),options.nativeGeometryParts?1:0);gl.uniform1i(this.uniform(p,'nativeSceneOutput'),this.nativeSceneOutput?1:0);gl.uniform1f(this.uniform(p,'nativeHdrScale'),this.nativeHdrScale??128);common(p);this.decorators?.bindFrame(gl,p,(q,n)=>this.uniform(q,n));gl.uniformMatrix3fv(this.uniform(p,'view'),false,cameraBasis);gl.uniform3fv(this.uniform(p,'center'),camera.center);gl.uniform2f(this.uniform(p,'scale'),camera.scale*2/canvas.clientWidth,camera.scale*2/canvas.clientHeight);gl.uniform1i(this.uniform(p,'perspective'),camera.perspective?1:0);gl.uniform1f(this.uniform(p,'distance'),camera.safeDistance||camera.distance||1);gl.uniform1f(this.uniform(p,'tanHalfFov'),Math.tan((camera.fov||1)/2));gl.uniform1f(this.uniform(p,'aspect'),canvas.clientWidth/canvas.clientHeight);
      gl.uniform2f(this.uniform(p,'depthRange'),camera.near??.1,camera.far??250);
      if(camera.nativeViewProjection!==undefined&&(!(Array.isArray(camera.nativeViewProjection)||ArrayBuffer.isView(camera.nativeViewProjection))||camera.nativeViewProjection.length!==16||!Array.from(camera.nativeViewProjection).every(Number.isFinite)))throw Error('Native view-projection matrix must contain sixteen finite values');
      gl.uniform1i(this.uniform(p,'nativeProjection'),camera.nativeViewProjection?1:0);if(camera.nativeViewProjection)gl.uniformMatrix4fv(this.uniform(p,'nativeViewProjection'),false,camera.nativeViewProjection);
      gl.activeTexture(gl.TEXTURE3);gl.bindTexture(gl.TEXTURE_2D,this.depth);gl.uniform1i(this.uniform(p,'shadowMap'),3);
      gl.activeTexture(gl.TEXTURE4);gl.bindTexture(gl.TEXTURE_3D,this.parent.heatTexture);gl.uniform1i(this.uniform(p,'heatVolume'),4);gl.uniform1i(this.uniform(p,'heat'),options.heatVolume?1:0);if(options.heatVolume){const v=options.heatVolume;gl.uniform3fv(this.uniform(p,'heatOrigin'),v.origin);gl.uniform3fv(this.uniform(p,'heatExtent'),v.size.map((n,i)=>n*v.cell[i]));}
      this.disabledAtmosphere??=new Float32Array([0,0,0,0,0,0,0,-1,...new Array(20).fill(0)]);this.frameAtmosphere=atmosphere?.constants||this.disabledAtmosphere;this.boundAtmosphere=null;this.boundMaterialBlock=null;
      gl.uniform4fv(this.uniform(p,'atmosphere[0]'),this.frameAtmosphere);
      const cameraDistance=camera.safeDistance||camera.distance||1;this.frameEye=camera.center.map((v,i)=>v+cameraBasis[i*3+2]*cameraDistance);gl.uniform3fv(this.uniform(p,'eyePosition'),this.frameEye);gl.uniform1f(this.uniform(p,'exposure'),this.exposure||1);
       // Per-view GPU simple lights (AuthoredLightingPlayback sets {count, data} or null).
       const simpleLights=options.nativeGeometryParts?null:this.simpleLights;gl.uniform1i(this.uniform(p,'simpleLightCount'),simpleLights?.count|0);if(simpleLights?.count)gl.uniform4fv(this.uniform(p,'simpleLights[0]'),simpleLights.data);gl.uniform1i(this.uniform(p,'bakedLighting'),this.bakedEnabled?1:0);gl.uniform4fv(this.uniform(p,'lightRanges'),this.scene.lighting.ranges.slice(0,4));gl.uniform1f(this.uniform(p,'intensityRange'),this.scene.lighting.ranges[4]);gl.uniform1i(this.uniform(p,'lightCoefficients'),5);gl.uniform1i(this.uniform(p,'lightIntensity'),6);
      const materialKey=this.materialConfigKey();this.multiDraw??=gl.getExtension('WEBGL_multi_draw')||false;const submittedParts=this.multiDraw?LocalScene.submissionRuns(visibleParts,this.submissionRunCache??={}):visibleParts,submit=part=>{if(this.multiDraw)this.multiDraw.multiDrawElementsWEBGL(gl.TRIANGLES,part.counts,0,gl.UNSIGNED_INT,part.offsets,0,part.size??part.counts.length);else gl.drawElements(gl.TRIANGLES,options[nativeFirstUsePass]?Math.min(part.count,3):part.count,gl.UNSIGNED_INT,part.start*4);};
      // Preserve the authored order within each blend mode while classifying
      // parts once for both the geometry and color submissions.
      const modeParts={opaque:[],blend:[],pre_multiplied:[],additive:[]};
      for(const part of submittedParts){const alpha=this.scene.materials[part.material]?.alphaMode;modeParts[alpha==='blend'||alpha==='pre_multiplied'||alpha==='additive'?alpha:'opaque'].push(part);}
      const surfaces=()=>{this.bindSingleProbe(p,-1);
        if(!options.nativeGeometryParts&&this.skyParts.length&&this.skyEnabled!==false){
          // Sky uses the authored world transform and vertex radiance. Its
          // projection range must cover the sky mesh, without weakening world
          // depth precision or allowing a sky layer to occlude nearby actors.
          gl.uniform2f(this.uniform(p,'depthRange'),camera.near??.1,Math.max(camera.far??250,Math.hypot(...camera.center)+cameraDistance+this.skyRadius+1));
          gl.disable(gl.DEPTH_TEST);gl.depthMask(false);
          for(const part of this.skyParts){const material=this.skyMaterials.get(part.material);if(['opaque','clip'].includes(material.alphaMode))gl.disable(gl.BLEND);else{gl.enable(gl.BLEND);gl.blendEquation(gl.FUNC_ADD);gl.blendFuncSeparate(material.alphaMode==='blend'?gl.SRC_ALPHA:gl.ONE,material.alphaMode==='additive'?gl.ONE:gl.ONE_MINUS_SRC_ALPHA,gl.ONE,material.alphaMode==='additive'?gl.ONE:gl.ONE_MINUS_SRC_ALPHA);}this.bindNativeMaterial(p,material,materialKey);gl.drawElements(gl.TRIANGLES,options[nativeFirstUsePass]?Math.min(part.count,3):part.count,gl.UNSIGNED_INT,part.start*4);}
          if(options[nativeFirstUsePass])return;
          gl.enable(gl.DEPTH_TEST);gl.depthMask(true);gl.disable(gl.BLEND);gl.uniform2f(this.uniform(p,'depthRange'),camera.near??.1,camera.far??250);
        }
        // P: CULL_FACE is only toggled here inside this loop (materials and
        // submissions never change it), so a repeated identical enable/disable
        // is skipped; the first part always sets it.
        let lastMaterial=null,lastArrays=null,lastProbe=-2,lastCull=null;this.bindSingleProbe(p,-1);const blend=managed?false:gl.isEnabled(gl.BLEND),depth=managed?true:gl.getParameter(gl.DEPTH_WRITEMASK),src=managed?gl.ONE:gl.getParameter(gl.BLEND_SRC_RGB),dst=managed?gl.ZERO:gl.getParameter(gl.BLEND_DST_RGB),srcA=managed?gl.ONE:gl.getParameter(gl.BLEND_SRC_ALPHA),dstA=managed?gl.ZERO:gl.getParameter(gl.BLEND_DST_ALPHA),eq=managed?gl.FUNC_ADD:gl.getParameter(gl.BLEND_EQUATION_RGB),eqA=managed?gl.FUNC_ADD:gl.getParameter(gl.BLEND_EQUATION_ALPHA);for(const mode of['opaque','blend','pre_multiplied','additive']){if(!modeParts[mode].length)continue;if(mode==='opaque'){gl.disable(gl.BLEND);gl.depthMask(true);}else{gl.enable(gl.BLEND);gl.blendEquation(gl.FUNC_ADD);gl.blendFuncSeparate(mode==='blend'?gl.SRC_ALPHA:gl.ONE,mode!=='additive'?gl.ONE_MINUS_SRC_ALPHA:gl.ONE,gl.ONE,mode!=='additive'?gl.ONE_MINUS_SRC_ALPHA:gl.ONE);gl.depthMask(false);}for(const part of modeParts[mode]){const cull=!part.twoSided;if(cull!==lastCull){cull?gl.enable(gl.CULL_FACE):gl.disable(gl.CULL_FACE);lastCull=cull;}if(lastProbe!==(part.singleProbe??-1)){lastProbe=part.singleProbe??-1;this.bindSingleProbe(p,lastProbe);}const arrays=this.lightArrays.get(part.lightAtlas)||this.lightArrays.get(-1);if(arrays!==lastArrays){for(let a=0;a<2;a++){gl.activeTexture(gl.TEXTURE5+a);gl.bindTexture(gl.TEXTURE_2D_ARRAY,arrays[a]);}lastArrays=arrays;}const m=this.reflectionMaterials?.get(part.material)?.get(part.reflectionCube)||this.scene.materials[part.material]||{};if(m===lastMaterial){submit(part);continue;}lastMaterial=m;this.decorators?.bindMaterial(gl,p,(q,n)=>this.uniform(q,n),m);
        this.bindNativeMaterial(p,m,materialKey);submit(part);
      }}gl.enable(gl.CULL_FACE);if(managed){gl.depthMask(true);gl.disable(gl.BLEND);}else{gl.depthMask(depth);gl.blendFuncSeparate(src,dst,srcA,dstA);gl.blendEquationSeparate(eq,eqA);if(!blend)gl.disable(gl.BLEND);else gl.enable(gl.BLEND);}};
      if(this.autoExposureEnabled!==false){
      if(this.exposureTarget!==undefined){this.exposureTarget=this.limitExposureTarget(this.exposureTarget);this.autoExposure=this.limitExposureTarget(this.autoExposure);}
      const completed=this.completedMeterReadback;this.completedMeterReadback=null;if(completed){this.targetExposure(completed.target);this.exposureCache.set(completed.key,completed.target);if(this.exposureCache.size>8)this.exposureCache.delete(this.exposureCache.keys().next().value);}
      const meterKey=JSON.stringify([camera,bounds,clip,this.bakedEnabled,canvas.clientWidth,canvas.clientHeight]);
      if(this.exposureCache.has(meterKey))this.targetExposure(this.exposureCache.get(meterKey));
      if(LocalScene.meterDue(this.meterPending,this.lastMeterTime,performance.now())){
        clearTimeout(this.meterTimer);this.meterTimer=null;
        const clear=managed?null:gl.getParameter(gl.COLOR_CLEAR_VALUE);gl.bindFramebuffer(gl.FRAMEBUFFER,this.meterFbo);gl.viewport(0,0,64,64);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);gl.uniform1i(this.uniform(p,'meterPass'),1);surfaces();this.enqueueMeterReadback(meterKey);this.lastMeterTime=performance.now();
        gl.bindFramebuffer(gl.FRAMEBUFFER,destination);gl.viewport(...destinationViewport);if(clear)gl.clearColor(...clear);
      }else if(!this.meterTimer&&this.refresh)this.meterTimer=setTimeout(()=>{this.meterTimer=null;this.refresh();},260);
      if(this.meterPending&&!this.exposureTimer&&this.refresh)this.exposureTimer=setTimeout(()=>{this.exposureTimer=null;this.refresh();},16);
      }
      const now=performance.now(),dt=this.exposureFrameTime===undefined?0:(now-this.exposureFrameTime)/1000;this.exposureFrameTime=now;
      if(this.autoExposureEnabled!==false)this.autoExposure=LocalScene.adaptExposure(this.autoExposure,this.exposureTarget??this.autoExposure,dt);
      if(this.autoExposureEnabled!==false&&Math.abs(Math.log2((this.exposureTarget??this.autoExposure)/this.autoExposure))>=.001&&!this.exposureTimer&&this.refresh)this.exposureTimer=setTimeout(()=>{this.exposureTimer=null;this.refresh();},16);
      gl.uniform1f(this.uniform(p,'displayGamma'),Number.isFinite(this.displayGamma)?Math.min(2,Math.max(.5,this.displayGamma)):1);gl.uniform1i(this.uniform(p,'meterPass'),0);gl.uniform1f(this.uniform(p,'exposure'),(this.exposure||1)*(this.autoExposureEnabled===false?1:this.autoExposure));surfaces();
      if(!options.nativeGeometryParts&&!options[nativeFirstUsePass])this.effects?.draw(camera,bounds,options);
      if(!culling)gl.disable(gl.CULL_FACE);
      for(const unit of this.boundNativeSamplerUnits||[])gl.bindSampler(unit,null);this.boundNativeSamplerUnits?.clear();
      gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_3D,this.parent.heatTexture);gl.useProgram(this.parent.program);
    }
    drawNativeGeometry(camera,bounds,options,post,{parts,albedoClear,normalClear}){
      if(this.programPreparation)this.assertActive();
      // Eligibility comes from the caller's native material/pass route. Do not
      // infer it from a generic Three material or include forward effects.
      if(!Array.isArray(parts)||parts.some(part=>!this.partBounds.has(part)||part.sky||['blend','pre_multiplied','additive'].includes(this.scene.materials[part.material]?.alphaMode)))throw Error('Resolved native opaque geometry participants required');
      const gl=this.gl,read=gl.getParameter(gl.READ_FRAMEBUFFER_BINDING),draw=gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING),viewport=gl.getParameter(gl.VIEWPORT),exposure=this.autoExposureEnabled;
      try{const geometry=post.beginGeometry({albedoClear,normalClear});this.autoExposureEnabled=false;this.draw(camera,bounds,{...options,managedState:true,renderTarget:geometry.albedo,nativeGeometryParts:parts});if(options.actorPasses){gl.bindFramebuffer(gl.FRAMEBUFFER,geometry.albedo.framebuffer);gl.drawBuffers([gl.COLOR_ATTACHMENT0,gl.COLOR_ATTACHMENT1]);options.actorPasses.geometry({gl,geometry,depth:post.sceneDepth,camera});}return geometry;}
      finally{this.autoExposureEnabled=exposure;gl.bindFramebuffer(gl.READ_FRAMEBUFFER,read);gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,draw);gl.viewport(...viewport);}
    }
    // Explicit native view-update entry point. The caller owns view identity,
    // checkpoints/reset boundaries and update/enqueue scheduling. This cannot
    // infer those events from a browser frame or substitute capture constants.
    drawNativeCamera(camera,bounds,options,native,post,grading,output){
      if(this.programPreparation){this.assertActive();this.programPreparation.requireReady(this.program);if(camera.nativeViewProjection)this.nativeDepthProgram();}
      const api=globalThis.Halo3Exposure;
      if(!api||typeof native?.updateCamera!=='boolean'||!native.state||!native.view?.fields||!native.inputs)throw Error('Resolved native camera state and update event required');
      if(native.resourceId!==null&&(!Number.isInteger(native.resourceId)||native.resourceId<31||native.resourceId>46))throw Error('Explicit native meter enqueue resource or null required');
      const {layers,palette}=api.resolveLayers(this.scene.cameraFx,this.scene.lightingSpatial,native.location,native.view);
      let resolvedGrading=native.gradingState;
      let gradingClock=native.gradingClock;
      if(native.gradingCheckpoint!==undefined){
        if(native.gradingState!==undefined)throw Error('Provide one native grading state source');
        let elapsed=native.gradingElapsedSeconds;
        if(native.updateCamera&&native.gradingTime!==undefined){
          if(elapsed!==undefined)throw Error('Provide one native grading clock source');
          const tick=globalThis.Halo3FinalComposite.gradingClock(gradingClock,native.gradingTime);gradingClock=tick.clock;elapsed=tick.elapsedSeconds;
        }
        resolvedGrading=native.updateCamera?globalThis.Halo3FinalComposite.updateGrading(native.gradingCheckpoint,layers,elapsed):{...native.gradingCheckpoint,blend:native.gradingCheckpoint.lifecycle.blend};
      }
      const p={...native.inputs},c=native.composite?{...native.composite}:null;
      if(native.compositeProducer!==undefined){
        const producer=globalThis.Halo3FinalComposite,controls=native.compositeProducer;
        if(!producer||!c||!Array.isArray(controls?.screenEffects))throw Error('Resolved native screen effects and composite producer required');
        let screen=producer.screenEffectBase();
        for(const effect of controls.screenEffects)screen=producer.accumulateScreenEffect(screen,effect.parameters,effect.weight);
        const parameters=producer.compositeParameters(p.globalGain,controls.cubicEnabled,screen);
        p.additionalStops=parameters.additionalStops;c.toneCurve=parameters.toneCurve;c.contrast=parameters.contrast;
        if(controls.hueControls!==undefined)c.hueColumns=producer.hueColumns(controls.hueControls,screen);
      }
      if(!Number.isInteger(p.scriptFlags)||typeof p.debugLock!=='boolean'||!Number.isInteger(p.tickRate)||p.tickRate<30||p.tickRate>32767)throw Error('Resolved native script flags, debug lock and tick rate required');
      if(resolvedGrading!==undefined){
        const state=resolvedGrading;if(!c||state.volumes?.length!==2||!Number.isFinite(state.blend)||state.volumes.some(v=>v.payload?.schema!=='mcc-camera-grading/v1'||typeof v.enabled!=='boolean'))throw Error('Explicit native previous/current grading payloads and blend required');
        c.gradingBlend=state.blend;
      }
      if(!c||c.hueColumns?.length!==3||c.hueColumns.some(v=>v?.length!==4||!v.every(Number.isFinite))||c.toneCurve?.length!==4||!c.toneCurve.every(Number.isFinite)||![c.contrast,c.gradingBlend].every(Number.isFinite)||(!grading&&!resolvedGrading))throw Error('Resolved native composite and LUT state required');
      if(!(native.hdrScale>0)||!Number.isFinite(native.hdrScale)||![-1,1].includes(native.yDirection))throw Error('Resolved native render range/orientation required');
      const state=structuredClone(native.state);
      // Validate frame controls before any GPU readback or camera mutation.
      if(!Number.isFinite(state.additionalStops))throw Error('Native retained screen-effect exposure checkpoint required');
      if(native.updateCamera&&!Number.isFinite(p.additionalStops))throw Error('Native screen-effect exposure input required');
      api.frameFactors({...p,...state});api.bloomParameters(state,p);
      for(const field of ['exposure','autoExposureSensitivity','autoExposureAntiBloom','bloomPoint','inherentBloom','bloomIntensity','selfIllumPreferred','selfIllumScale','highlightBloomTint','inherentBloomTint','lightingBloomTint'])api.selectTag(layers,field);
      if(resolvedGrading)grading=resolvedGrading.volumes.map((v,i)=>post.gradingFromPayload(i,v.payload,v.enabled));
      let readback=null;
      if(native.updateCamera){
        const requested=api.meterRequest(state);
        readback=requested===null?null:post.pollExposureReadback(requested,{wait:true});
        if(readback?.ready&&!Number.isFinite(readback.value))throw Error('Invalid native meter result');
        api.updateCamera(state,layers,palette,{...p,meterLog:readback?.ready?readback.value:0});
        api.updateSelfIllumination(state,layers,p);api.updateBloomColors(state,layers);
      }
      const factors=api.frameFactors({...p,...state}),bloom={...api.bloomParameters(state,p),hdrScale:native.hdrScale,yDirection:native.yDirection};
      const profile={...factors,bloom,composite:c,meter:native.resourceId===null?null:{sensitivity:state.autoExposureSensitivity,resourceId:native.resourceId}};
      const result=this.drawNative(camera,bounds,options,profile,post,grading,output);
      if(native.resourceId!==null){if(result.meterResource!==native.resourceId)throw Error('Native meter enqueue did not complete');api.enqueueMeter(state,result.meterResource);}
      return {...result,cameraState:state,gradingState:resolvedGrading,gradingClock,readback,profile};
    }
    // Native patchy fog pass (halo3-patchy-fog.js; tag_test 1408FC2E0 / halo3.dll 18029CF98). One
    // persistent CPU state per LocalScene, i.e. per theater view (native view+0x2D4). The pass writes
    // both native ranges of buffers.ldr with premultiplied blending and samples a copy of the shared
    // scene depth (map + world + actors) taken at this point.
    // Native motion blur (displacement_motion_blur). request: {enabled, crosshair}; the rasg
    // parameters come from scene.json motionBlur. The previous camera is copied after every
    // rendered frame whether or not blur ran (tag_test 1408D92B3..1408D9315, halo3.dll same
    // routine); only presentation draws pass a request, so provisional draws never touch it.
    // dt: film seconds advanced since the previous presented frame (native
    // g_main_gamestate_timing_data+8 accumulates frame time only while the game is not paused).
    applyMotionBlur(camera,request,post,buffers,effectTime,staticPasses){
      const P=globalThis.Halo3Postprocess,time=Number.isFinite(effectTime)?effectTime:null,dt=time!==null&&Number.isFinite(this.motionBlurTime)?Math.max(0,time-this.motionBlurTime):0;this.motionBlurTime=time;
      let current=null;
      if(camera.perspective&&camera.nativeViewProjection){const basis=window.HaloRenderer.basis(camera),back=[basis[2],basis[5],basis[8]],up=[basis[1],basis[4],basis[7]],distance=camera.safeDistance||camera.distance||1;current={viewProjection:Float32Array.from(camera.nativeViewProjection),eye:camera.center.map((v,i)=>v+back[i]*distance),forward:back.map(v=>-v),up};}
      else if(camera.perspective&&globalThis.Halo3PatchyFog?.cameraInputs){
        // Perspective route without a native matrix (first-person slice camera): rebuild the
        // map vertex shader's GL clip matrix (as the patchy fog pass does) and convert its z row
        // to the D3D [0,1] form (z_d3d = (z_gl + w)/2), so z/w equals the sampled window depth.
        const canvas=this.parent.canvas,view=globalThis.Halo3PatchyFog.cameraInputs({center:camera.center,basis:window.HaloRenderer.basis(camera),distance:camera.safeDistance||camera.distance||1,fov:camera.fov||1,aspect:canvas.clientWidth/canvas.clientHeight,near:camera.near??.1,far:camera.far??250});
        const m=Float32Array.from(view.viewProjection);for(let c=0;c<4;c++)m[c*4+2]=(m[c*4+2]+m[c*4+3])/2;
        current={viewProjection:m,eye:view.position,forward:view.forward,up:view.up};
      }
      const historyKey=request.historyKey??null;
      const previous=historyKey===this.motionBlurHistoryKey?this.motionBlurPrevious:null;
      this.motionBlurHistoryKey=historyKey;this.motionBlurPrevious=current;
      const status=fields=>{this.motionBlurStatus={applied:false,dt,staticPasses,...fields};return null;};
      if(request.enabled!==true)return status({reason:'MCC MotionBlur setting off (render flag 0x20)'});
      if(!current)return status({reason:'native perspective view-projection required'});
      if(!this.scene.motionBlur)return status({reason:'Scene predates rasg motion blur export; re-extract'});
      if(!P)return status({reason:'halo3-postprocess.js not loaded'});
      const gate=P.motionBlurCameraGate(previous,current);if(!gate.active)return status({reason:gate.reason,gate});
      const screenToWorld=P.invert4(current.viewProjection);if(!screenToWorld)return status({reason:'singular view-projection'});
      // motion_blur_adjustment (tag_test 1405B7F70 -> 1408D5B1F): [0] scales max blur, [1] blur
      // scale, [2] center falloff; 1,1,1 whenever no damage response motion blur is active.
      const [damageCap,damageEffect,damageFalloff]=request.damage??[1,1,1];
      const constants=P.motionBlurConstants(this.scene.motionBlur,{dt,damageCap,damageEffect,damageFalloff,crosshair:request.crosshair});
      const output=post.motionBlur(buffers.ldr,post.sceneDepth,{...constants,screenToWorld,previousViewProjection:previous.viewProjection});
      // Theater continues rendering a held view. The viewer draws on demand:
      // after a paused FOV/camera edit, schedule its next stationary frame so
      // the transition blur cannot remain on screen indefinitely.
      const settle=dt===0&&current.viewProjection.some((value,i)=>value!==previous.viewProjection[i]);
      this.motionBlurStatus={applied:true,dt,staticPasses,gate,constants,settle};
      return {output,constants};
    }
    // Native lens flares: slice/lens-flares.js (findings: .local-smoke/fidelity-agents/flare-decal).
    // Inputs are the map pass camera: eye/basis as frameEye (drawNative), the native view projection,
    // the shared scene depth and ILLUM_EXPOSURE = g_alt_exposure.g = profile.alternateExposure.
    drawLensFlares(camera,buffers,post,output){
      const list=this.scene.effects?.lensFlares;if(!list?.length)return;
      const api=globalThis.Halo3LensFlares;
      if(!api||!globalThis.HaloNativeFunctions?.transition){this.lensFlareStatus={drawn:0,reason:'Lens flare modules not loaded'};return;}
      if(!camera.perspective||!camera.nativeViewProjection){this.lensFlareStatus={drawn:0,reason:'Lens flares require the native perspective view projection'};return;}
      try{
        if(!this.lensFlares){api.validate(list);this.lensFlares=new api(this.gl);this.lensFlares.prepare(list,this.textures);}
        const b=window.HaloRenderer.basis(camera),distance=camera.safeDistance||camera.distance||1,m=camera.nativeViewProjection;
        const right=[b[0],b[3],b[6]],up=[b[1],b[4],b[7]],back=[b[2],b[5],b[8]],forward=back.map(v=>-v),eye=camera.center.map((v,i)=>v+back[i]*distance);
        // Halo left = cross(up, forward) (render camera, tag_test 1408F8A5A).
        const left=[up[1]*forward[2]-up[2]*forward[1],up[2]*forward[0]-up[0]*forward[2],up[0]*forward[1]-up[1]*forward[0]];
        const m00=m[0]*right[0]+m[4]*right[1]+m[8]*right[2],m11=m[1]*up[0]+m[5]*up[1]+m[9]*up[2];
        // Nearer-or-equal for the shared depth encoding: GEQUAL when clip z/w falls with distance.
        const zw=d=>{const p=eye.map((v,i)=>v+forward[i]*d);return (m[2]*p[0]+m[6]*p[1]+m[10]*p[2]+m[14])/(m[3]*p[0]+m[7]*p[1]+m[11]*p[2]+m[15]);};
        const depthFunction=zw(1)>zw(100)?this.gl.GEQUAL:this.gl.LEQUAL;
        this.lensFlareStatus=this.lensFlares.draw({camera,view:{eye,forward,up,right,left,back,viewProjection:m,m00,m11},framebuffer:buffers.ldr.framebuffer,width:output.width,height:output.height,depthTexture:post.sceneDepth,depthFunction,illumExposure:this.nativeEmissiveExposure,textures:this.textures,fov:2*Math.atan(1/m11),time:this.nativeMaterialTime,tickRate:(()=>{try{return window.parent?.HALO_REPLAY?.rate?.value??window.HALO_REPLAY?.rate?.value;}catch{return undefined;}})()});
      }catch(error){this.lensFlareStatus={drawn:0,reason:error.message};}
    }
    drawPatchyFog(camera,buffers,post,profile,output,dt){
      const api=globalThis.Halo3PatchyFog,meta=this.scene.atmosphere?.controls?.patchyFog;
      if(!api){this.patchyFogStatus={drawn:false,reason:'halo3-patchy-fog.js not loaded'};return null;}
      if(!meta){this.patchyFogStatus={drawn:false,reason:'Scene predates skya patchy fog export; re-extract'};return null;}
      const noise=meta.texture?.url?this.textures.get(meta.texture.url)??null:null,canvas=this.parent.canvas;
      const view=api.cameraInputs({center:camera.center,basis:window.HaloRenderer.basis(camera),distance:camera.safeDistance||camera.distance||1,fov:camera.fov||1,aspect:canvas.clientWidth/canvas.clientHeight,near:camera.near??.1,far:camera.far??250,nativeViewProjection:camera.nativeViewProjection});
      const constants=api.frame(this.patchyFogState??=api.createState(),{camera:view,dt,sky:{hasFogBitmap:!!noise,textureRepeatRate:meta.textureRepeatRate,distanceBetweenSheets:meta.distanceBetweenSheets,depthFadeFactor:meta.depthFadeFactor},blended:this.patchyFogBlend});
      if(!constants){this.patchyFogStatus={drawn:false,reason:noise?'Native gate: atmosphere disabled or blended density <= 0.001':'Fog bitmap unavailable',density:this.patchyFogBlend.density};return null;}
      const gl=this.gl,depth=post.snapshotSceneDepth();
      if(!this.patchyFogPass){const pass=api.createPass(gl);this.resources.push(['Program',pass.program],['VertexArray',pass.vao]);this.patchyFogPass=pass;}
      // Client-side cached state only (no GPU readback); restored after the pass.
      const caps=[gl.BLEND,gl.DEPTH_TEST,gl.CULL_FACE,gl.SCISSOR_TEST,gl.STENCIL_TEST].map(cap=>[cap,gl.isEnabled(cap)]),depthWrite=gl.getParameter(gl.DEPTH_WRITEMASK),program=gl.getParameter(gl.CURRENT_PROGRAM),vao=gl.getParameter(gl.VERTEX_ARRAY_BINDING),active=gl.getParameter(gl.ACTIVE_TEXTURE);
      try{
        gl.bindFramebuffer(gl.FRAMEBUFFER,buffers.ldr.framebuffer);gl.viewport(0,0,output.width,output.height);gl.drawBuffers([gl.COLOR_ATTACHMENT0,gl.COLOR_ATTACHMENT1]);
        gl.disable(gl.SCISSOR_TEST);gl.disable(gl.STENCIL_TEST);gl.colorMask(true,true,true,true);gl.bindSampler(0,null);gl.bindSampler(1,null);
        this.patchyFogPass.draw({constants,atmosphere:this.frameAtmosphere,camera:view,noise,depth:depth.texture,exposure:profile.exposure,hdrScale:profile.bloom.hdrScale});
      }finally{for(const unit of [1,0]){gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D,null);}for(const[cap,enabled]of caps)enabled?gl.enable(cap):gl.disable(cap);gl.depthMask(depthWrite);gl.useProgram(program);gl.bindVertexArray(vao);gl.activeTexture(active);}
      this.patchyFogStatus={drawn:true,density:this.patchyFogBlend.density,offset:this.patchyFogState.offset,counter:this.patchyFogState.counter};
      return constants;
    }
    // Caller supplies resolved per-frame native state. No captured exposure,
    // grading or bloom image is silently installed as a map-wide default.
    drawNative(camera,bounds,options,profile,post,grading,output){
      const drawPhase=options?.drawPhaseTimings;drawPhase?.beginNative();
      if(!profile||!Number.isFinite(profile.exposure)||!Number.isFinite(profile.alternateExposure))throw Error('Resolved native frame exposure required');
      if(!(profile.bloom?.hdrScale>0)||!Number.isFinite(profile.bloom.hdrScale))throw Error('Resolved native HDR range required');
      if(options.drawWorld!==undefined&&typeof options.drawWorld!=='function')throw Error('Native world participant must be callable');
      const geometryContract=options.nativeGeometry;
      if(options.actorPasses&&(!geometryContract||['geometry','beforeShadows','afterShadows'].some(stage=>typeof options.actorPasses[stage]!=='function')))throw Error('Native actor geometry and both radiance stage participants required');
      const shadowsContract=options.nativeShadows;
      if(shadowsContract&&(!geometryContract||typeof shadowsContract.renderer?.draw!=='function'||!(Array.isArray(shadowsContract.jobs)||(shadowsContract.visibility&&typeof shadowsContract.buildJob==='function'))))throw Error('Native shadows require geometry and resolved jobs or native visibility inputs');
      if(geometryContract&&(!camera.nativeViewProjection||!Number.isFinite(geometryContract.depthClear)||geometryContract.depthClear<0||geometryContract.depthClear>1||![this.gl.LEQUAL,this.gl.GEQUAL].includes(geometryContract.depthFunction)))throw Error('Native geometry requires resolved projection, clear depth and depth comparison');
      // Final viewer presentation immediately resets the renderer in a finally
      // block. Capturing/restoring that discarded state forces synchronous GL
      // queries into every frame. Other callers still get full restoration.
      const restoreState=options.callerResetsState!==true;
      const gl=this.gl,saved={autoExposureEnabled:this.autoExposureEnabled,exposure:this.exposure,nativeSceneOutput:this.nativeSceneOutput,nativeHdrScale:this.nativeHdrScale,nativeEmissiveExposure:this.nativeEmissiveExposure,diagnosticOutput:this.diagnosticOutput},target=restoreState?gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING):null,viewport=restoreState?gl.getParameter(gl.VIEWPORT):null;
      const stageRequest=window.HaloPrototype?.effectStageTrace;
      if(this.effectStageDiagnostics)this.effectStageDiagnostics=null;
      if(stageRequest?.enabled===true&&!Number.isFinite(options.effectTime))throw Error('Effect stage trace requires a fixed film effect time');
      const effectStages=stageRequest?.enabled===true?new globalThis.HaloEffectStageTrace(gl,stageRequest,output,{sourceMapHash:this.scene?.sourceMapHash??null,effectTime:options.effectTime??null,outputWidth:output.width,outputHeight:output.height,cameraCenter:Array.from(camera.center),cameraFov:camera.fov??null,cameraNear:camera.near??null,cameraFar:camera.far??null,cameraPerspective:camera.perspective===true,cameraAzimuth:camera.azimuth??null,cameraElevation:camera.elevation??null,cameraDistance:camera.safeDistance??camera.distance??null,cameraScale:camera.scale??null,nativeViewProjection:camera.nativeViewProjection?Array.from(camera.nativeViewProjection):null,exposure:profile.exposure,alternateExposure:profile.alternateExposure,hdrScale:profile.bloom.hdrScale,bloomParameters:JSON.stringify(profile.bloom),compositeParameters:JSON.stringify(profile.composite),gradingKeys:post.gradingSlots?.map(slot=>slot?.key??null)??null}):null;
      const state=restoreState?{read:gl.getParameter(gl.READ_FRAMEBUFFER_BINDING),program:gl.getParameter(gl.CURRENT_PROGRAM),vao:gl.getParameter(gl.VERTEX_ARRAY_BINDING),active:gl.getParameter(gl.ACTIVE_TEXTURE),depthWrite:gl.getParameter(gl.DEPTH_WRITEMASK),depthFunction:gl.getParameter(gl.DEPTH_FUNC),depthClear:gl.getParameter(gl.DEPTH_CLEAR_VALUE),clear:gl.getParameter(gl.COLOR_CLEAR_VALUE),stencilClear:gl.getParameter(gl.STENCIL_CLEAR_VALUE),stencilFrontMask:gl.getParameter(gl.STENCIL_WRITEMASK),stencilBackMask:gl.getParameter(gl.STENCIL_BACK_WRITEMASK),enabled:[gl.DEPTH_TEST,gl.STENCIL_TEST,gl.CULL_FACE,gl.BLEND,gl.SCISSOR_TEST].map(cap=>[cap,gl.isEnabled(cap)])}:null;
      drawPhase?.nativeMark('native-preflight');
      try{this.autoExposureEnabled=false;this.exposure=profile.exposure;this.nativeEmissiveExposure=profile.alternateExposure;this.nativeSceneOutput=true;this.nativeHdrScale=profile.bloom.hdrScale;this.diagnosticOutput=0;if(geometryContract){gl.clearDepth(geometryContract.depthClear);gl.depthFunc(geometryContract.depthFunction);}const buffers=post.beginScene(output.width,output.height);
        drawPhase?.nativeMark('native-scene-start');
        const geometry=geometryContract?this.drawNativeGeometry(camera,bounds,options,post,geometryContract):null;
        drawPhase?.nativeMark('native-geometry');
        gl.bindFramebuffer(gl.FRAMEBUFFER,buffers.ldr.framebuffer);gl.viewport(0,0,output.width,output.height);this.draw(camera,bounds,{...options,renderTarget:buffers.ldr});
        drawPhase?.nativeMark('native-map');
        // Actors/effects must write linear radiance to BOTH native ranges, using
        // this frame's exposure and the existing map depth, before bloom. A
        // display-encoded Three.js render cannot be inserted here unchanged.
        // Native patchy fog is a world transparent (layer 2, 1408DAF16..1408DB001): after the opaque
        // map and third-person actors, before first person and bloom. A world pass that draws first
        // person runs it between world and foreground (frame.patchyFog); otherwise it runs once after
        // the last actor stage below. At most once per frame.
        // dt: film-time delta per rendered frame (native game-time delta 1846BBA20, also the decorator
        // wind clock); tracked every frame, gated or not. A backwards seek gives 0 (game time never decreases).
        const patchyFogTime=this.nativeMaterialTime,patchyFogDt=Number.isFinite(this.patchyFogTime)&&Number.isFinite(patchyFogTime)?Math.max(0,patchyFogTime-this.patchyFogTime):0;this.patchyFogTime=patchyFogTime;
        let patchyFogDone=false;const patchyFog=()=>{if(patchyFogDone)return;patchyFogDone=true;if(this.patchyFogBlend)this.drawPatchyFog(camera,buffers,post,profile,output,patchyFogDt);else this.patchyFogStatus={drawn:false,reason:'No resolved native atmosphere blend'};};
        // Native motion blur inhibition alpha: the static (map/object) lighting passes write LDR alpha 0
        // (motion_blur_static); first-person opaque keeps its source alpha (motion_blur_inhibit). A world
        // pass calls frame.motionBlurStatic after its world (opaque) submission, before first person.
        // Only while blur is enabled: a disabled request must leave the pre-blur draw order intact.
        const blurEnabled=options.motionBlur?.enabled===true;
        let motionBlurStaticCount=0;const motionBlurStatic=blurEnabled?()=>{motionBlurStaticCount++;post.motionBlurStaticAlpha(buffers.ldr);}:null;
        // FP particles + transparents follow distortion_apply natively (halo3.dll 180285A63 then
        // 1802835D4(view,1) at 180285A93; tag_test 1408DB01C then 1408DBCA0(view,1) at 1408DB051).
        // A world pass that draws first person hands that phase back through deferForeground.
        let deferredForeground=null;const deferForeground=blurEnabled?draw=>{deferredForeground=draw;}:null;
        if(motionBlurStatic&&!options.drawWorld)motionBlurStatic();
        if(options.drawWorld){gl.bindFramebuffer(gl.FRAMEBUFFER,buffers.ldr.framebuffer);gl.viewport(0,0,output.width,output.height);gl.drawBuffers([gl.COLOR_ATTACHMENT0,gl.COLOR_ATTACHMENT1]);options.drawWorld({gl,buffers,geometry,depth:post.sceneDepth,profile,camera,patchyFog,motionBlurStatic,deferForeground});}
        drawPhase?.nativeMark('native-world');
        const drawActors=stage=>{if(!options.actorPasses)return;gl.bindFramebuffer(gl.FRAMEBUFFER,buffers.ldr.framebuffer);gl.viewport(0,0,output.width,output.height);gl.drawBuffers([gl.COLOR_ATTACHMENT0,gl.COLOR_ATTACHMENT1]);options.actorPasses[stage]({gl,buffers,geometry,depth:post.sceneDepth,profile,camera});};
        drawActors('beforeShadows');
        drawPhase?.nativeMark('native-actors-before-shadows');
        const shadows=shadowsContract?shadowsContract.renderer.draw({post,buffers,geometry,jobs:shadowsContract.jobs,visibility:shadowsContract.visibility,buildJob:shadowsContract.buildJob}):null;
        drawPhase?.nativeMark('native-shadows');
        drawActors('afterShadows');
        drawPhase?.nativeMark('native-actors-after-shadows');
        patchyFog();
        // Scene targets here contain map weather, world, shadows, and every
        // actor stage. Read before bloom so a later on/off probe can localize
        // the weather contribution without changing the draw order.
        if(effectStages){effectStages.capture('sceneLdr',buffers.ldr);effectStages.capture('sceneHdr',buffers.hdr);}
        // distortion_apply (tag_test 1408DB01C, halo3.dll 180285A63) follows world transparents and
        // precedes first-person transparents, lens flares, chud LDR and postprocess (bloom, composite).
        const motionBlur=options.motionBlur?this.applyMotionBlur(camera,options.motionBlur,post,buffers,options.effectTime,motionBlurStaticCount):null;
        // Later passes (FP transparents, bloom, composite) consume the blurred scene LDR: copy the
        // blur result into buffers.ldr (alpha 0, as the native shader writes) so the deferred FP
        // transparents blend over it in both ranges.
        if(motionBlur)post.copyIntoSceneLdr(motionBlur.output,buffers.ldr);
        if(deferredForeground){gl.bindFramebuffer(gl.FRAMEBUFFER,buffers.ldr.framebuffer);gl.viewport(0,0,output.width,output.height);gl.drawBuffers([gl.COLOR_ATTACHMENT0,gl.COLOR_ATTACHMENT1]);deferredForeground();}
        // Lens flares (tag_test 1408FB510) then their occlusion queries (1408FB760): after first-person
        // transparents, before chud LDR and postprocess (1408DA3D0 order).
        this.drawLensFlares(camera,buffers,post,output);
        drawPhase?.nativeMark('native-lens-flares');
        const sceneLdr=buffers.ldr;
        drawPhase?.nativeMark('native-motion-blur');
        // This private provisional is discarded after its meter is read. Keep
        // every scene participant and the exact FP16 reductions; only a warmed
        // pipeline may omit bloom finishing/composite. Diagnostic captures and
        // every visible/default draw retain the complete pipeline.
        const viewerExposureMeterOnly=options.viewerExposureMeterOnly===true&&profile.meter?.resourceId===31&&output.framebuffer!=null&&!effectStages&&post.canPrepareExposureMeterOnly(output);
        const bloom=viewerExposureMeterOnly?{exposureSource:post.bloomExposureSource(sceneLdr,buffers.hdr,profile.bloom)}:post.bloom(sceneLdr,buffers.hdr,profile.bloom);
        drawPhase?.nativeMark('native-bloom');
        if(effectStages)effectStages.capture('bloom',bloom);
        // Measurement is a current-frame GPU result, not an immediate exposure
        // override. The caller owns the native readback queue and view updates.
        const meter=profile.meter?post.measureExposure(bloom.exposureSource,profile.meter.weights??this.exposureWeight,{sensitivity:profile.meter.sensitivity,yDirection:profile.bloom.yDirection??-1,viewerMinimumFootprint:options.viewerMeterMinimumFootprint===true}):null;
        const meterResource=meter&&profile.meter.resourceId!==undefined?post.enqueueExposureReadback(meter,profile.meter.resourceId):null;
        drawPhase?.nativeMark('native-meter');
        if(!viewerExposureMeterOnly)post.compose(sceneLdr,bloom,grading,profile.composite,output);drawPhase?.nativeMark('native-compose');if(effectStages){effectStages.capture('final',output);const count=this.authoredWeatherCount;effectStages.result.weather=count===null?{state:'pending',authoredEmitters:null,submittedQuads:null,reason:'effects-source-unavailable'}:{state:count?(this.effects?'ready':'unsupported'):'absent',authoredEmitters:count,submittedQuads:this.weatherDiagnostics?.quads??null};this.effectStageDiagnostics=effectStages.result;}return{...buffers,geometry,shadows,bloom,meter,meterResource,output,viewerExposureMeterOnly,motionBlur:this.motionBlurStatus??null};}
      finally{Object.assign(this,saved);if(state){gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,target);gl.bindFramebuffer(gl.READ_FRAMEBUFFER,state.read);gl.viewport(...viewport);gl.depthMask(state.depthWrite);gl.depthFunc(state.depthFunction);gl.clearDepth(state.depthClear);gl.clearColor(...state.clear);gl.clearStencil(state.stencilClear);gl.stencilMaskSeparate(gl.FRONT,state.stencilFrontMask);gl.stencilMaskSeparate(gl.BACK,state.stencilBackMask);for(const[cap,enabled]of state.enabled)enabled?gl.enable(cap):gl.disable(cap);gl.useProgram(state.program);gl.bindVertexArray(state.vao);gl.activeTexture(state.active);}drawPhase?.nativeMark('native-state-restore');}
    }
    dispose(){if(this.disposed)return;this.disposed=true;this.effectStageDiagnostics=null;this.loadSignal?.removeEventListener('abort',this.abortLoading);this.effects?.dispose();this.lensFlares?.dispose();this.lensFlares=null;this.decorators?.dispose();this.decorators=null;clearTimeout(this.meterTimer);clearTimeout(this.exposureTimer);if(!this.programPreparation?.contextInvalidated&&!this.gl.isContextLost()){if(this.meterPending)this.gl.deleteSync(this.meterPending.sync);LocalScene.unbindTextures(this.gl,new Set(this.resources.filter(([type])=>type==='Texture').map(([,value])=>value)));for(const[type,value]of this.resources)this.gl['delete'+type](value);}this.meterPending=null;this.resources=[];this.surfaceSpecializations?.clear();this.programPreparation?.owners.delete(this);if(this.ownsPrograms)this.programPreparation?.dispose();}
  }
  window.HaloLocalScene=LocalScene;
  window.HaloMapEffects=MapEffects;
})();
