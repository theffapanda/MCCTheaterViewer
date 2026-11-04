// Same-preview-frame join data only. This is not a Halo 3 camera checkpoint.
export function lightingFrameIdentity({identity,clock,order,camera,viewport,actors}){
 if(!identity||typeof identity.filmSha256!=='string'||typeof identity.mapSha256!=='string'||!Number.isFinite(clock)||!Array.isArray(viewport)||viewport.length!==2||viewport.some(v=>!Number.isInteger(v)||v<1))throw Error('Replay lighting frame identity required');
 const matrix=value=>{const a=Array.from(value?.elements??value??[]);if(a.length!==16||a.some(v=>!Number.isFinite(v)))throw Error('Complete preview camera matrices required');return a.map(Math.fround);};
 const view=matrix(camera?.matrixWorldInverse),projection=matrix(camera?.projectionMatrix);
 const list=(actors||[]).filter(a=>a.track&&a.sample?.position).map(a=>({trackId:a.track.id,lifetime:a.track.lifetime,poseSource:a.nativePoseStatus??'unavailable',nativeDatum:a.nativeCaptured?.datum??null,position:[...a.sample.position]}));
 return {schema:'replay-lighting-frame-identity/v1',filmSha256:identity.filmSha256,mapSha256:identity.mapSha256,clock,order:order??null,view,projection,viewport:[...viewport],viewKey:JSON.stringify([...view,...projection,...viewport]),actors:list,nativeCameraCheckpoint:false,nativeActorLighting:false};
}
