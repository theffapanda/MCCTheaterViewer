// The packaged first-person rigs use Cyberdyne geometry, while a local scene
// exposes map-local shader IDs. Resolve by the installed model and shader paths
// of whichever map the scene was prepared from; every input below is validated.
const specs=[
 {rig:'gun',model:'objects\\weapons\\support_low\\sentinel_gun\\fp_sentinel_gun\\fp_sentinel_gun',shader:'objects\\weapons\\support_low\\sentinel_gun\\shaders\\sentinel_beam',albedo:'default',slots:['base_map','detail_map','bump_map','bump_detail_map']},
 {rig:'arms',model:'objects\\characters\\masterchief\\mp_masterchief\\fp\\fp',shader:'objects\\characters\\masterchief\\shaders\\efp_mp_arms_metal',albedo:'two_change_color',slots:['base_map','detail_map','change_color_map','bump_map','bump_detail_map']},
 ...['efp_mp_arms_rubber','mp_techsuit','mp_techsuit_fp'].map(name=>({rig:'arms',model:'objects\\characters\\masterchief\\mp_masterchief\\fp\\fp',shader:`objects\\characters\\masterchief\\shaders\\${name}`,albedo:'default',slots:['base_map','detail_map','bump_map','bump_detail_map']}))
];
const fail=reason=>{throw Error('Sentinel foreground source binding: '+reason);};

export function planSentinelForegroundMaterials(bindings,mapHash){
 if(!/^[a-f0-9]{64}$/.test(mapHash??'')||!Array.isArray(bindings?.models)||!Array.isArray(bindings?.materials))fail('map identity or bindings unavailable');
 const models=new Map(bindings.models.map(model=>[model.tag,model]));
 const materials=new Map(bindings.materials.map(material=>[material.tagId,material]));
 return specs.map(spec=>{
  const model=models.get(spec.model),refs=model?.materials?.filter(ref=>ref?.name===spec.shader)??[];
  if(refs.length!==1||refs[0].group!=='rmsh')fail('ambiguous model material '+spec.shader);
  const source=materials.get(refs[0].id),binding=source?.binding;
  if(source?.tag!==spec.shader||source?.unsupported||source?.texturePreparation==='outside-runtime-catalog'||
     binding?.schema!=='mcc-material-parameters/v1'||binding.sourceTag!==spec.shader||binding.sourceGroup!=='rmsh')fail('unprepared shader '+spec.shader);
  const categories=new Map(binding.categories?.map(row=>[row.name,row.value])??[]);
  const booleans=new Map(binding.booleans?.map(row=>[row.name,row.value])??[]);
  if(categories.get('albedo')!==spec.albedo||categories.get('bump_mapping')!=='detail'||
     categories.get('material_model')!=='cook_torrance'||categories.get('blend_mode')!=='opaque'||
     booleans.get('use_material_texture')!==false)fail('unsupported shader permutation '+spec.shader);
  const slots=new Map(source.textures?.map(slot=>[slot.name,slot])??[]);
  const textures=spec.slots.map(name=>{
   const slot=slots.get(name),r=slot?.resource;
   if(!r||!/^query-object-texture-\d+\.(dds|png)$/.test(r.file)||
      Number(r.file.match(/-(\d+)\./)?.[1])!==r.tagId||!/^[a-f0-9]{64}$/.test(r.sha256)||
      !Number.isFinite(r.gamma)||r.gamma<0.5||r.gamma>3||
      !Array.isArray(slot.transform)||slot.transform.length!==4||!slot.transform.every(Number.isFinite)||
      slot.transform[0]<=0||slot.transform[1]<=0)fail('missing or invalid '+name+' for '+spec.shader);
   return slot;
  });
  const argumentsByName=new Map(binding.arguments?.map(row=>[row.name,row.value])??[]);
  const coefficient=argumentsByName.get('bump_detail_coefficient')?.[0];
  if(!Number.isFinite(coefficient)||coefficient<0||coefficient>4)fail('invalid detail bump coefficient '+spec.shader);
  const albedo=argumentsByName.get('albedo_color')??[1,1,1,1];
  if(spec.albedo==='default'&&(albedo.length!==4||!albedo.every(Number.isFinite)))fail('invalid albedo color '+spec.shader);
  return {rig:spec.rig,name:spec.shader.split('\\').at(-1),shader:spec.shader,model:spec.model,sourceTagId:source.tagId,
   albedo:spec.albedo,albedoColor:albedo.slice(0,4),bumpDetailCoefficient:coefficient,
   textures,binding:{...binding,textures}};
 });
}
