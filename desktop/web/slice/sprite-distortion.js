// Sprite particles of the distortion shader options (specialized_rendering 1 distortion, 2 distortion_expensive): which warp maps are
// signed (tools/build-distortion-particles.cjs) and the inputs the host's distortion buffer needs. Null when the table lacks the particle.
let bundle=null;
export function loadDistortionParticles(){return bundle??=fetch(new URL('./assets/native-distortion-particles.json',import.meta.url)).then(r=>r.ok?r.json():null).then(b=>b?.schema==='halo3-distortion-particles/v1'?b:null).catch(()=>null);}
export function spriteDistortion(table,e){
 const row=table?.particles?.[String(e.source).toLowerCase()];if(!row||!row.format)return null;
 const bounds=e.spriteBounds?.[0]||[-1,-1,2,2];
 return {scale:e.shaderConstants?.distortion_scale?.[0]??1,corner:[bounds[2],bounds[3]],option:e.shaderOptions[2],signed:(table.signedFormats||[]).includes(row.format)};
}
