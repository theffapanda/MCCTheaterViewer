const compare=(a,b)=>a[0]-b[0]||a[1]-b[1];
// EF120 ->366FC ->E444C ->34067C. Serialized player-input position is
// staging, not the point at which unit requested/accepted zoom changes.
// Runtime phase handlers must implement their native context gates and emit
// ordered executor operations; the scheduler never promotes a request.
export function runNativeFilmSchedule(replay,executor,runtime){
 const source=replay.nativeFilmInputs;
 if(source?.schema!=='halo3-native-film-inputs/v1'||source.mapHash!==replay.map.sha256)throw Error('Matching native film inputs required');
 if(source.unresolved.length)throw Error('Unresolved native film allocation inputs');
 const frames=new Map((replay.playerInputFrames??[]).map(f=>[f.update,f]));
 let cursor=0,previous=null,sequence=0;
 const emit=(key,operations)=>{
  if(!Array.isArray(operations))throw Error('Native phase must return explicit ordered operations');
  for(const operation of operations){
   if(operation.key!==undefined||operation.sequence!==undefined)throw Error('Phase operation must use scheduler ordering');
   executor.apply({...operation,key:[...key],sequence:sequence++});
  }
 };
 for(const update of source.updates){
  if(!Number.isInteger(update.flags)||!update.endKey||compare(update.endKey,update.key)<0||previous&&compare(update.key,previous)<=0)throw Error('Ordered native update header required');
  const context={update,playerInputs:frames.get(update.update)??null};
  // Native366FC applies actor controls and prediction staging before queues.
  emit(update.key,runtime.beforeQueues(context));
  while(cursor<source.records.length&&compare(source.records[cursor].key,update.endKey)<=0){
   const record=source.records[cursor++];
   if(record.update!==update.update||compare(record.key,update.key)<0)throw Error('Native record outside update boundary');
   emit(record.key,runtime.applyQueueRecord(record,context));
  }
  emit(update.endKey,runtime.afterQueues(context));
  if(update.flags&1){
   // E444C's command ownership/editor/unit guards belong in this handler.
   emit(update.endKey,runtime.applyPlayerCommands(context));
   // Preserve the native object iterator's order, including unit/weapon
   // updates. Do not group all units or magazines into an invented phase.
   emit(update.endKey,runtime.updateObjects(context));
  }
  emit(update.endKey,runtime.endUpdate(context));
  previous=update.endKey;
 }
 if(cursor!==source.records.length)throw Error('Native records remain outside update boundaries');
 return executor.result();
}
