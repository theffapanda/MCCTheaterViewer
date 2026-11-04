// Immutable indexes; every query owns its result so a renderer may retain it.
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.HaloFrameWindows=api;})(globalThis,function(){
 'use strict';
 function createOrderedWindow(rows){
  const entries=rows.map((row,index)=>({row,index}));
  entries.sort((a,b)=>a.row.clock-b.row.clock||a.row.order-b.row.order||a.index-b.index);
  const sourceOrdered=entries.every((entry,index)=>entry.index===index);
  function clockBound(clock,inclusive){let lo=0,hi=entries.length;while(lo<hi){const mid=(lo+hi)>>>1,c=entries[mid].row.clock;if(c<clock||inclusive&&c===clock)lo=mid+1;else hi=mid;}return lo;}
  return {sample(clock,order,span){
   const first=clockBound(clock-span,false),last=clockBound(clock,true),result=[];
   for(let i=first;i<last;i++){const entry=entries[i],row=entry.row;if(row.clock<clock||row.order<=order)result.push(sourceOrdered?row:entry);}
   // Filter preserved source order, even for a legacy unordered input array.
   if(!sourceOrdered)result.sort((a,b)=>a.index-b.index);
   return sourceOrdered?result:result.map(entry=>entry.row);
  }};
 }
 function createThrowWindow(actions){
  const tracks=new Map();
  actions.forEach((row,index)=>{if(row.kind!=='grenade'||!row.projectileDatum)return;const list=tracks.get(row.trackId)||[];list.push({row,index});tracks.set(row.trackId,list);});
  for(const [id,list]of tracks){
   list.sort((a,b)=>a.row.start[0]-b.row.start[0]||a.index-b.index);
   const maxRelease=new Float64Array(list.length*4);
   function build(node,lo,hi){if(hi-lo===1)return maxRelease[node]=list[lo].row.releaseKey[0];const mid=(lo+hi)>>>1;return maxRelease[node]=Math.max(build(node*2,lo,mid),build(node*2+1,mid,hi));}
   build(1,0,list.length);tracks.set(id,{list,maxRelease});
  }
  return {sample(actorIds,clock,order,span=120){
   const matches=[],minimum=clock-span;
   for(const id of actorIds){const track=tracks.get(id);if(!track)continue;const {list,maxRelease}=track;
    function visit(node,lo,hi){
     if(list[lo].row.start[0]>clock||maxRelease[node]<minimum)return;
     if(hi-lo===1){matches.push(list[lo]);return;}
     const mid=(lo+hi)>>>1;visit(node*2,lo,mid);visit(node*2+1,mid,hi);
    }
    visit(1,0,list.length);
   }
   matches.sort((a,b)=>a.index-b.index);
   return matches.map(({row:a})=>({trackId:a.trackId,actionId:a.id,grenadeType:a.payload?.grenadeType,start:a.start,releaseKey:a.releaseKey,projectileDatum:a.projectileDatum,projectileStart:a.projectileStart,projectileTagIndex:a.projectileTagIndex,released:clock>a.releaseKey[0]||clock===a.releaseKey[0]&&order>=a.releaseKey[1]}));
  }};
 }
 return {createOrderedWindow,createThrowWindow};
});
