// Recorded match state timeline (round, epoch, finished).
(function(root){
 'use strict';
 const at=(key,clock,order)=>key[0]<clock||key[0]===clock&&key[1]<=order;
 function compile(replay){
  const rows=[];let current=null,round=null,epoch=null,finished=null,mapping=null;
  for(const row of replay.uiEvidence?.globals||[]){
   if(row.entityType>10||(!row.groups&&row.type!==2))continue;
   if(row.type===2){current=0;round=0;epoch=null;finished=false;mapping=null;}
   const groups=row.groups||{};
   if(groups[0]){mapping=Array.from({length:9},(_,i)=>(groups[0]['team'+i+'PlusOne']??0)-1);}
   if(groups[2]){
    const value=groups[2].value;
    // 203957 invokes fe5e4 on a state change; state 1 stamps E11C.
    // A film beginning with an update has no proven prior-state epoch.
    if(value===1&&current!==null&&current!==1)epoch=[...row.key];
    current=value;
   }
   if(groups[3])finished=!!groups[3].value;
   if(groups[4])round=groups[4].value;
   rows.push({key:row.key,current,round,epoch,finished,mapping,sourceBit:row.sourceBit});
  }
  return {schema:'halo3-native-match-state/v1',rows};
 }
 function stateAt(timeline,clock,order=Infinity){
  let lo=0,hi=timeline.rows.length;while(lo<hi){const mid=(lo+hi)>>>1;if(at(timeline.rows[mid].key,clock,order))lo=mid+1;else hi=mid;}return timeline.rows[lo-1]??null;
 }
 root.HaloMatchUi={compile,stateAt};
})(typeof window!=='undefined'?window:globalThis);
