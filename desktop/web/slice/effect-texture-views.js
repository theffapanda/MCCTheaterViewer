// How the game samples effect textures (tools/build-effect-texture-views.cjs: halo3.dll 0x1802A233C, a bitmap's curve and format). The scene
// export keeps only the 8-bit pixels. A palettized flash or smoke layer reads its shape map as stored (the value is the palette index) and
// its palette as sRGB; a shape map decoded as sRGB shrinks and dims the whole sprite, a palette that is not decoded is too bright.
const PALETTIZED=new Set([2,3,5]); // particle albedo options: palettized, palettized_plus_billboard_alpha, palettized_plus_sprite_alpha
let table=null,load=null;
export function setEffectTextureViews(value){table=value?.schema==='halo3-effect-texture-views/v1'?value:null;return table;}
export function loadEffectTextureViews(){
 return load??=fetch(new URL('./assets/native-effect-texture-views.json',import.meta.url)).then(r=>r.ok?r.json():null).then(setEffectTextureViews).catch(()=>null);
}
// The template's texture order: base_map, then palette (palettized albedo) and / or alpha_map. Contrails, beams and light volumes have no
// alpha-only albedo: their second texture is the palette.
const bindingName=(group,albedo,i)=>i===0?'base_map':i===1&&(group!=='particle'||PALETTIZED.has(albedo))?'palette':'alpha_map';
// Map file -> true (sRGB) / false (as stored) for the textures of `layers`. A tag missing from the table follows the authored pattern:
// a palettized layer's base map as stored, every palette and plain colour map sRGB. Only alpha is read from an alpha map: no entry.
export function effectTextureSrgb(layers,group='particle',out=new Map()){
 const guesses=new Map();
 for(const layer of layers){
  const row=table?.[group]?.[String(layer.source).toLowerCase()],albedo=layer.shaderOptions?.[0]??0,bindings=layer.shaderTextures??[{file:layer.texture}];
  bindings.forEach((binding,i)=>{
   if(!binding?.file)return;const name=bindingName(group,albedo,i),view=binding.colorSpace??row?.[name];
   if(view)out.set(binding.file,view==='srgb');
   else if(name!=='alpha_map')guesses.set(binding.file,name==='palette'||(group==='particle'?!PALETTIZED.has(albedo):albedo===0));
  });
 }
 for(const [file,srgb] of guesses)if(!out.has(file))out.set(file,srgb);
 return out;
}
