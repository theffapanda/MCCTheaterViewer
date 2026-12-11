// Frame-local source coverage. Repeated mesh groups and actor instances do not
// turn one missing authored material feature into dozens of warning entries.
// State 'assumption' records an implemented path that rests on an assumed input
// or a known approximation: it stays in issues but is not counted as unsupported.
export class LightingCoverage {
 constructor(){this.records=new Map();}
 begin(){this.records.clear();}
 add(subject,source,feature,reason,state='unsupported',binding){
  const model=source?.model??subject.tag,material=source?.name??null,index=source?.index??null;
  const key=state+'\0'+(model??'')+'\0'+(index??'')+'\0'+(material??'')+'\0'+feature+'\0'+reason;
  let row=this.records.get(key);if(!row){row={state,feature,reason,model,material,index,shader:binding?.sourceTag??null,template:binding?.template??null,subjects:new Set()};this.records.set(key,row);}
  row.subjects.add(subject.id);
 }
 snapshot(){
  const issues=[],materials=new Set(),objects=new Set(),pending=new Set(),assumed=new Set(),features=new Set();
  for(const row of this.records.values()){
   const ids=[...row.subjects];issues.push({...row,subjects:ids,instances:ids.length});
   if(row.state==='pending'){pending.add([row.model,row.index,row.material].join('\0'));continue;}
   if(row.state==='assumption'){assumed.add([row.model,row.index,row.material].join('\0'));continue;}
   features.add(row.feature);
   if(row.material!==null)materials.add([row.model,row.index,row.material].join('\0'));else for(const id of ids)objects.add(id);
  }
  return {schema:'halo3-lighting-coverage/v1',materials:materials.size,objects:objects.size,pendingMaterials:pending.size,assumedMaterials:assumed.size,features:[...features],issues};
 }
}
