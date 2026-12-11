// Stage 5 (docs/threading-plan.md "GPU-driven object pass"): the bindless twin of a three.js object program.
//
// Input: three's final GLSL of an object material program (gl.getShaderSource of the vertex and fragment shader,
// after the scene-radiance and native-object-lighting hooks). Output: the same program with every per-material,
// per-draw and per-lights-set uniform read from one RGBA32F table texture (h3Table) instead of uniforms, so one
// WEBGL_multi_draw call can submit many objects:
//   - the vertex shader selects the draw row with gl_DrawID (GL_ANGLE_multi_draw) from h3DrawBase; the row's head
//     word names the material row, the bone base, and the lights row; it carries modelMatrix, normalMatrix, the
//     bind matrices and objectSH (per object lighting);
//   - the material row holds the NativeObjectBlock members and the loose per-material uniforms (diffuse, cook*,
//     map transforms, objectAtmosphere...), loaded once in h3Load() into globals of the same names and types, so
//     the shader body is untouched (a local shadowing a member shadows the global as it shadowed the uniform);
//   - the lights row holds objectSimpleLights[40] and objectSimpleLightCount;
//   - every 2D sampler the body samples ("role") becomes a sampler2DArray: the material row names its layer, and
//     texture(role, uv) becomes h3Tex(role, h3L_role, uv); a helper taking a sampler2D parameter that is called
//     with a role gets the layer as an extra parameter; cube samplers stay cube units (a group breaks on them);
//   - skinning reads a shared bone texture: getBoneMatrix adds the draw's bone base.
// Tables: rows are vec4 words; a material row is layout.words wide (table width), draw rows DRAW_WORDS, lights
// rows LIGHTS_WORDS. The JS side packs rows with the returned layout (name -> word, comp, type, size, stride).
//
// Import-free on purpose (the offline test drives it with captured sources).
// modelViewMatrix travels in the row too: three computes it on the CPU in float64 (camera.matrixWorldInverse *
// matrixWorld) and uploads float32; a GPU float32 product differs in the last bits and moves edge pixels.
export const DRAW_HEAD=0,DRAW_MODEL=1,DRAW_NORMAL=5,DRAW_BIND=8,DRAW_BIND_INVERSE=12,DRAW_SH=16,DRAW_MODEL_VIEW=26,DRAW_WORDS=30;
export const LIGHTS_COUNT_WORD=0,LIGHTS_DATA=1,LIGHTS_WORDS=41;
export const drawUniformNames=['modelMatrix','modelViewMatrix','normalMatrix','bindMatrix','bindMatrixInverse','objectSH'];
export const lightsUniformNames=['objectSimpleLights','objectSimpleLightCount'];
// Loose (non-block) uniforms three's hooks and chunks declare per material; any of them present is moved to the row.
export const materialUniformNames=['diffuse','emissive','roughness','metalness','opacity','ambientLightColor','normalScale','mapTransform','normalMapTransform','emissiveMapTransform','alphaMapTransform','cookTintAlbedo','cookParameters','cookFresnel','cookTint','cookAnalyticScale','cookMaterialTransform','specularTransform','specularMaskMode','nativeCook','cookRim','cookUseTexture','terrainArraySize','objectAtmosphere','objectFogEnabled','objectFogEyeValid','objectFogEye','objectNoDynamicLights','objectMaterialNone','objectModel'];
const TYPE_WIDTH={float:1,int:1,bool:1,vec2:2,ivec2:2,bvec2:2,vec3:3,ivec3:3,bvec3:3,vec4:4,ivec4:4,bvec4:4,mat3:3,mat4:4};
const TYPE_WORDS={float:0,int:0,bool:0,vec2:0,ivec2:0,bvec2:0,vec3:1,ivec3:1,bvec3:1,vec4:1,ivec4:1,bvec4:1,mat3:3,mat4:4};
const UNIFORM_DECL=/\buniform\s+((?:highp|mediump|lowp)\s+)?(float|int|bool|[ib]?vec[234]|mat[34])\s+([^;{}()]+);/g;
const BLOCK_START='layout(std140) uniform NativeObjectBlock{';
// A size that is a macro (three's morphTargetInfluences[ MORPHTARGETS_COUNT ]) stays a string: such a uniform is
// never moved (the layout needs a number) and its declaration is kept as it is.
// Three's generated program keeps every chunk's declarations under #ifdef/#if conditionals that its top-level
// #defines decide. A declaration in a region the preprocessor drops must not move to the table (its global would
// be undeclared where h3Load assigns it) and a sampler sampled only there takes no role. This evaluates the
// conditionals the way the compiler will (defined(), numeric defines, comparisons, !, &&, ||) and returns the
// active text (inactive lines blanked, offsets preserved) plus the conditions it could not evaluate.
// Evaluated conditions by their substituted text ('1', '0', '0 > 0', ...): a handful of distinct strings. Compiling a
// Function per #if cost about 200 ms in the frame a new object program first appeared (11-25, Standoff bffc84a3,
// jump to tick 4500: compileTwin 226 ms, 202 of them here, four passes per stage), which froze the picture on jumps.
const CONDITION_VALUES=new Map(),DIRECTIVE_LINE=/^\s*#\s*(ifdef|ifndef|if|elif|else|endif|define|undef)\b\s*(.*)$/;
export function activeText(source){
 const defines=new Map(),lines=source.split('\n'),out=new Array(lines.length),stack=[],unresolved=[];
 const value=name=>{if(!defines.has(name))return null;const v=defines.get(name).trim();if(v===''||v===undefined)return 1;return /^-?\d+(?:\.\d+)?$/.test(v)?+v:1;};
 const evaluate=expr=>{
  let e=expr.replace(/\/\/.*$/,'').replace(/\/\*.*?\*\//g,'');
  e=e.replace(/\bdefined\s*\(\s*(\w+)\s*\)/g,(m,n)=>defines.has(n)?'1':'0').replace(/\bdefined\s+(\w+)/g,(m,n)=>defines.has(n)?'1':'0');
  e=e.replace(/\b[A-Za-z_]\w*\b/g,n=>{const v=value(n);return v===null?'0':String(v);});
  if(!/^[\d\s()!&|<>=+\-*\/%]*$/.test(e))throw Error('unsupported expression: '+expr);
  let result=CONDITION_VALUES.get(e);
  if(result===undefined){result=Function('return ('+e+')?1:0;')();CONDITION_VALUES.set(e,result);}
  return result;
 };
 // `on` is "every open conditional is active", kept current after each change to the stack; a line without '#' cannot be
 // a directive and skips the match (in the app the rewrite cost 8-11 ms per new program, 11-25, mostly these two per line).
 let on=true;const refresh=()=>{on=true;for(let k=0;k<stack.length;k++)if(!stack[k].active){on=false;break;}};
 const active=()=>on,blank=line=>' '.repeat(line.length),activeLines=new Array(lines.length),starts=new Array(lines.length);
 let offset=0;
 for(let i=0;i<lines.length;i++){
  const line=lines[i];starts[i]=offset;offset+=line.length+1;
  const d=line.indexOf('#')<0?null:line.match(DIRECTIVE_LINE);
  if(!d){activeLines[i]=on;out[i]=on?line:blank(line);continue;}
  activeLines[i]=false;out[i]=blank(line);
  const [,kind,rest]=d;
  if(kind==='define'){if(active()){const m=rest.match(/^(\w+)(?:\s+(.*))?$/);if(m)defines.set(m[1],m[2]??'');}continue;}
  if(kind==='undef'){if(active())defines.delete(rest.trim());continue;}
  if(kind==='ifdef'||kind==='ifndef'||kind==='if'){
   const outer=active();let cond;
   try{cond=kind==='ifdef'?defines.has(rest.trim().split(/\s/)[0]):kind==='ifndef'?!defines.has(rest.trim().split(/\s/)[0]):!!evaluate(rest);}catch(error){unresolved.push(line.trim());cond=true;}
   stack.push({active:outer&&cond,taken:cond,parentActive:outer});refresh();continue;}
  if(kind==='elif'){const s=stack[stack.length-1];if(!s)continue;let cond;try{cond=!s.taken&&!!evaluate(rest);}catch(error){unresolved.push(line.trim());cond=!s.taken;}s.active=s.parentActive&&cond;if(cond)s.taken=true;refresh();continue;}
  if(kind==='else'){const s=stack[stack.length-1];if(!s)continue;s.active=s.parentActive&&!s.taken;s.taken=true;refresh();continue;}
  if(kind==='endif'){stack.pop();refresh();continue;}
 }
 // at(offset): whether the character at a source offset is in an active line (offsets are preserved: inactive
 // lines are blanked with spaces of the same length).
 const at=o=>{let lo=0,hi=starts.length-1;while(lo<hi){const mid=(lo+hi+1)>>1;if(starts[mid]<=o)lo=mid;else hi=mid-1;}return activeLines[lo]===true;};
 return {text:out.join('\n'),unresolved,defines,at,activeLines};
}
function parseNames(list){return list.split(',').map(s=>s.trim()).filter(Boolean).map(s=>{const m=s.match(/^(\w+)(?:\[\s*([^\]]+?)\s*\])?$/);if(!m)throw Error('Unsupported uniform declaration: '+s);const size=m[2]===undefined?1:/^\d+$/.test(m[2])?+m[2]:m[2];return {name:m[1],size};});}
function declare(type,name,size){return type+' '+name+(size>1?'['+size+']':'')+';';}
// Words of the material row: vec3/vec4/mat members own words (arrays: size x stride words), vec2 pairs share one,
// scalars go four to a word, then one float per sampler role (its layer). Members from both stages share one row.
export function materialRowLayout(members,roles){
 const wide=[],pairs=[],scalars=[];
 for(const m of members){const w=TYPE_WIDTH[m.type];if(w===undefined)throw Error('Unsupported table member type '+m.type+' '+m.name);if(TYPE_WORDS[m.type]>0||m.size>1)wide.push(m);else if(w===2)pairs.push(m);else scalars.push(m);}
 const layout=new Map();let word=0;
 for(const m of wide){const stride=Math.max(1,TYPE_WORDS[m.type]);layout.set(m.name,{word,comp:0,type:m.type,size:m.size,stride});word+=stride*m.size;}
 for(let i=0;i<pairs.length;i++){const m=pairs[i];layout.set(m.name,{word:word+(i>>1),comp:(i&1)*2,type:m.type,size:1,stride:1});}word+=Math.ceil(pairs.length/2);
 for(let i=0;i<scalars.length;i++){const m=scalars[i];layout.set(m.name,{word:word+(i>>2),comp:i&3,type:m.type,size:1,stride:1});}word+=Math.ceil(scalars.length/4);
 const layers=new Map();for(let i=0;i<roles.length;i++)layers.set(roles[i],{word:word+(i>>2),comp:i&3});word+=Math.ceil(roles.length/4);
 return {words:word,members:layout,layers,roles:roles.slice()};
}
const swz=(comp,width)=>width===4&&comp===0?'':'.'+'xyzw'.slice(comp,comp+width);
const convert=(type,expr)=>{if(type==='float'||/^vec/.test(type))return expr;if(type==='int')return 'int('+expr+')';if(type==='bool')return '('+expr+'!=0.)';if(/^ivec/.test(type))return type+'('+expr+')';if(/^bvec/.test(type))return 'notEqual('+expr+','+type.slice(1)+'(0.))';throw Error('convert '+type);};
// Assignment statements loading a member from a row (row: GLSL int expression), fetching one word per statement.
function loadMember(name,m,row){
 const fetch=w=>'texelFetch(h3Table,ivec2('+w+','+row+'),0)';
 if(m.type==='mat3')return Array.from({length:m.size},(_,e)=>{const b=m.word+e*m.stride;return name+(m.size>1?'['+e+']':'')+'=mat3('+fetch(b)+'.xyz,'+fetch(b+1)+'.xyz,'+fetch(b+2)+'.xyz);';}).join('');
 if(m.type==='mat4')return Array.from({length:m.size},(_,e)=>{const b=m.word+e*m.stride;return name+(m.size>1?'['+e+']':'')+'=mat4('+fetch(b)+','+fetch(b+1)+','+fetch(b+2)+','+fetch(b+3)+');';}).join('');
 const width=TYPE_WIDTH[m.type];
 if(m.size>1)return Array.from({length:m.size},(_,e)=>name+'['+e+']='+convert(m.type,fetch(m.word+e*m.stride)+swz(0,width))+';').join('');
 return name+'='+convert(m.type,fetch(m.word)+swz(m.comp,width))+';';
}
// Moves the named uniforms of a stage's source out of their declarations: returns the source with plain global
// declarations in their place and the members found (type, size). Declarations listing several names are split.
function moveUniforms(source,wanted,live){
 const found=[];
 const out=source.replace(UNIFORM_DECL,(declaration,precision,type,list,offset)=>{
  if(live&&!live.at(offset))return declaration;
  const names=parseNames(list),moved=names.filter(n=>wanted.has(n.name));if(!moved.length)return declaration;
  for(const n of moved){if(typeof n.size!=='number')throw Error('Uniform '+n.name+' has a non-numeric array size');found.push({name:n.name,type,size:n.size});}
  const kept=names.filter(n=>!wanted.has(n.name));
  return (kept.length?'uniform '+(precision||'')+type+' '+kept.map(n=>n.name+(n.size>1?'['+n.size+']':'')).join(',')+';':'')+moved.map(n=>declare(type,n.name,n.size)).join('');
 });
 return {source:out,found};
}
// The NativeObjectBlock of a stage: its members as plain globals, and the member list.
// Per-pass members of the block (options.looseUniforms: the scene-radiance values scene-radiance.js writes into every
// material before a pass, objectEmissionCompensation among them) stay real uniforms the pass sets per group; a row
// member shared within a tick would carry whichever pass wrote it last (the 11-20 per-tick rows audit).
export const radianceUniformNames=['nativeWorldEnabled','nativeWorldExposure','nativeWorldCompensation','nativeWorldRange','objectEmissionCompensation'];
function moveBlock(source,loose=null){
 const at=source.indexOf(BLOCK_START);if(at<0)return {source,members:[],loose:[]};
 const end=source.indexOf('};',at);if(end<0)throw Error('NativeObjectBlock is not closed');
 const body=source.slice(at+BLOCK_START.length,end),members=[];
 for(const d of body.matchAll(/\s*((?:highp|mediump|lowp)\s+)?(float|int|bool|[ib]?vec[234]|mat[34])\s+([^;]+);/g))for(const n of parseNames(d[3]))members.push({name:n.name,type:d[2],size:n.size});
 const kept=loose?members.filter(m=>loose.has(m.name)):[],moved=loose?members.filter(m=>!loose.has(m.name)):members;
 const globals=moved.map(m=>declare(m.type,m.name,m.size)).join('')+kept.map(m=>'uniform '+declare(m.type,m.name,m.size)).join('');
 return {source:source.slice(0,at)+globals+source.slice(end+2),members:moved,loose:kept};
}
// Sampler roles: 2D samplers the stage samples. Returns the names and the source with array declarations and
// h3Tex call sites; helper functions called with a role get a layer parameter.
const SAMPLE_CALLS={texture:'h3Tex',texture2D:'h3Tex',textureLod:'h3TexLod',texture2DLodEXT:'h3TexLod',textureGrad:'h3TexGrad',texture2DGradEXT:'h3TexGrad'};
function convertSamplers(source,exclude,active=null,live=null,reportOnly=false){
 const liveSource=live?live.text:source;
 const declared=[];for(const d of liveSource.matchAll(/\buniform\s+((?:highp|mediump|lowp)\s+)?sampler2D\s+([^;]+);/g))for(const n of parseNames(d[2]))if(n.size===1)declared.push(n.name);
 // A role is any 2D sampler declared and used in the active text: sampled directly (texture/texture2D/Lod/Grad)
 // or passed to a helper (an argument position). active: the program's active sampler uniforms (three's uniform
 // map), a cross-check; a sampler under a define three did not set is never bound and must not take a role.
 const body=liveSource.replace(/\buniform\s+((?:highp|mediump|lowp)\s+)?sampler2D\s+[^;]+;/g,'');
 // Every identifier in an argument position ('(' or ',' before it, ',' or ')' after it), in one scan of the body; per
 // declared sampler this is the test '[(,]\s*name\s*[,)]' (one regex scan of the ~95 KB source per sampler before 11-26).
 const argumentNames=new Set();for(const m of body.matchAll(/[(,]\s*(\w+)\s*(?=[,)])/g))argumentNames.add(m[1]);
 const roles=declared.filter(name=>!exclude.has(name)&&(!active||active.has(name))&&argumentNames.has(name));
 if(!roles.length)return {source,roles,helpers:[]};
 const roleSet=new Set(roles);
 if(reportOnly)return {source,roles,helpers:samplerHelpers(source,roleSet)};
 let out=source.replace(/\buniform\s+((?:highp|mediump|lowp)\s+)?sampler2D\s+([^;]+);/g,(declaration,precision,list,offset)=>{
  if(live&&!live.at(offset))return declaration;
  const names=parseNames(list),moved=names.filter(n=>roleSet.has(n.name));if(!moved.length)return declaration;
  const kept=names.filter(n=>!roleSet.has(n.name));
  return (kept.length?'uniform '+(precision||'')+'sampler2D '+kept.map(n=>n.name+(n.size>1?'['+n.size+']':'')).join(',')+';':'')+'uniform highp sampler2DArray '+moved.map(n=>n.name).join(',')+';';
 });
 // Helpers whose sampler2D parameter receives a role at a call site: the parameter becomes an array plus a layer.
 const helpers=[],processed=new Set();
 // One helper per pass over the current text (a rewrite moves everything after it).
 for(;;){
  const re=/(^|[;}\n])\s*(\w+)\s+(\w+)\s*\(([^)]*)\)\s*\{/g;let f,rewritten=false;
  while((f=re.exec(out))){
   const [, ,ret,fname,params]=f;if(processed.has(fname)||fname==='main'||!/\bsampler2D\b/.test(params))continue;
   const list=params.split(',').map(p=>p.trim()),samplerParams=[];
   list.forEach((p,i)=>{const m=p.match(/^(?:(?:const\s+)?(?:in\s+)?)?(?:highp\s+|mediump\s+)?sampler2D\s+(\w+)$/);if(m)samplerParams.push({index:i,name:m[1]});});
   if(!samplerParams.length){processed.add(fname);continue;}
   const start=f.index+f[0].search(/\w/);
   const calls=[...out.matchAll(new RegExp('\\b'+fname+'\\s*\\(\\s*([\\w.]+)','g'))].filter(c=>c.index!==start&&roleSet.has(c[1]));
   if(!calls.length){processed.add(fname);continue;}
   if(samplerParams.length!==1||samplerParams[0].index!==0)throw Error('Unsupported sampler helper '+fname+': the role must be its first parameter');
   const p=samplerParams[0].name,newParams=['highp sampler2DArray '+p,'float h3l_'+p,...list.slice(1)].join(',');
   // Body: from the opening brace to its match; texture(p, -> h3Tex(p,h3l_p,
   const open=f.index+f[0].length-1;let depth=0,close=-1;for(let i=open;i<out.length;i++){const ch=out[i];if(ch==='{')depth++;else if(ch==='}'){depth--;if(depth===0){close=i;break;}}}
   if(close<0)throw Error('Unbalanced helper '+fname);
   let body=out.slice(open,close+1);
   body=body.replace(new RegExp('\\b(texture2DLodEXT|texture2DGradEXT|textureLod|textureGrad|texture2D|texture)\\(\\s*'+p+'\\s*,','g'),(m,call)=>SAMPLE_CALLS[call]+'('+p+',h3l_'+p+',').replace(new RegExp('\\btextureSize\\(\\s*'+p+'\\s*,','g'),'h3TexSize('+p+',');
   const head=ret+' '+fname+'('+newParams+')';
   out=out.slice(0,start)+head+body+out.slice(close+1);
   out=out.replace(new RegExp('\\b'+fname+'\\s*\\(\\s*(\\w+)\\s*,','g'),(call,arg)=>roleSet.has(arg)?fname+'('+arg+',h3L_'+arg+',':call);
   helpers.push(fname);processed.add(fname);rewritten=true;break;
  }
  if(!rewritten)break;
 }
 for(const role of roles){
  out=out.replace(new RegExp('\\b(texture2DLodEXT|texture2DGradEXT|textureLod|textureGrad|texture2D|texture)\\(\\s*'+role+'\\s*,','g'),(m,call)=>SAMPLE_CALLS[call]+'('+role+',h3L_'+role+',').replace(new RegExp('\\btextureSize\\(\\s*'+role+'\\s*,','g'),'h3TexSize('+role+',');
 }
 return {source:out,roles,helpers};
}
// The helpers convertSamplers rewrites (a function whose sampler2D parameter receives a role at a call site), found and
// checked the same way without rewriting: the same errors for a role in another parameter position or an unbalanced
// body. objectTwinReport uses it; the rewrite moves text but leaves function heads and call sites in place.
function samplerHelpers(source,roleSet){
 const helpers=[],processed=new Set(),re=/(^|[;}\n])\s*(\w+)\s+(\w+)\s*\(([^)]*)\)\s*\{/g;let f;
 while((f=re.exec(source))){
  const [, , ,fname,params]=f;if(processed.has(fname)||fname==='main'||!/\bsampler2D\b/.test(params))continue;
  const list=params.split(',').map(p=>p.trim()),samplerParams=[];
  list.forEach((p,i)=>{const m=p.match(/^(?:(?:const\s+)?(?:in\s+)?)?(?:highp\s+|mediump\s+)?sampler2D\s+(\w+)$/);if(m)samplerParams.push({index:i,name:m[1]});});
  if(!samplerParams.length){processed.add(fname);continue;}
  const start=f.index+f[0].search(/\w/);
  const calls=[...source.matchAll(new RegExp('\\b'+fname+'\\s*\\(\\s*([\\w.]+)','g'))].filter(c=>c.index!==start&&roleSet.has(c[1]));
  if(!calls.length){processed.add(fname);continue;}
  if(samplerParams.length!==1||samplerParams[0].index!==0)throw Error('Unsupported sampler helper '+fname+': the role must be its first parameter');
  const open=f.index+f[0].length-1;let depth=0,close=-1;for(let i=open;i<source.length;i++){const ch=source[i];if(ch==='{')depth++;else if(ch==='}'){depth--;if(depth===0){close=i;break;}}}
  if(close<0)throw Error('Unbalanced helper '+fname);
  helpers.push(fname);processed.add(fname);
 }
 return helpers;
}
const H3_SAMPLE='vec4 h3Tex(highp sampler2DArray s,float l,vec2 uv){return texture(s,vec3(uv,l));}vec4 h3TexLod(highp sampler2DArray s,float l,vec2 uv,float lod){return textureLod(s,vec3(uv,l),lod);}vec4 h3TexGrad(highp sampler2DArray s,float l,vec2 uv,vec2 dx,vec2 dy){return textureGrad(s,vec3(uv,l),dx,dy);}ivec2 h3TexSize(highp sampler2DArray s,int lod){return textureSize(s,lod).xy;}';
// Insert text after the stage's precision statements (before its first uniform or function).
function afterPrecision(source,text){
 let at=-1;for(const m of source.matchAll(/^\s*precision\s+\w+\s+\w+\s*;\s*$/gm))at=m.index+m[0].length;
 if(at<0){const first=source.search(/\buniform\b|\battribute\b|\bin\b|\bvoid\b/);at=first<0?source.length:source.lastIndexOf('\n',first)+1;}
 return source.slice(0,at)+'\n'+text+'\n'+source.slice(at);
}
// The stage's entry point: the last 'void main()' however it is spaced (three's chunks write 'void main() {' in the
// vertex and 'void main(){' in the fragment; a ShaderMaterial writes its own, e.g. native-shields.js 'void main(){'
// in both stages, which the exact-string lookups refused as 'Vertex main not found' until 11-20).
const MAIN_RE=/void\s+main\s*\(\s*(?:void)?\s*\)\s*\{/g;
function lastMain(src){let m,last=null;MAIN_RE.lastIndex=0;while((m=MAIN_RE.exec(src)))last=m;return last;}
function shareRole(source,r,h){
 let out=source.replace(/uniform highp sampler2DArray ([^;]+);/g,(decl,list)=>{const names=list.split(',').map(s=>s.trim()).filter(n=>n!==r);return names.length?'uniform highp sampler2DArray '+names.join(',')+';':'';});
 return out.replace(new RegExp('\\b'+r+'\\s*,\\s*h3L_'+r+'\\b','g'),h+',h3L_'+r);
}
// The analysis half of objectTwinSources: the material row layout and the report (roles, shared roles, words, helpers,
// member counts), with the same errors, without writing the twin's sources. A capture-only build (native-only view:
// the host draws from the recorded packet) needs what decides a draw's eligibility and order (roles, shared, layout),
// never the GLSL; object-bindless-pass.js linkTwin writes the sources when a drawing build first asks for the twin and
// compares this result with the full one (stats.twinReportMismatches).
export function objectTwinReport(vertex,fragment,options={}){
 const materialSet=new Set(options.materialUniforms??materialUniformNames),drawSet=new Set(drawUniformNames),lightsSet=new Set(lightsUniformNames),looseSet=new Set(options.looseUniforms??radianceUniformNames);
 const excludeSamplers=new Set(['h3Table','boneTexture','morphTexture','batchingTexture','batchingColorTexture','displacementMap']);
 const active=options.activeSamplers?new Set(options.activeSamplers):null;
 const liveOf=text=>activeText(text),moved=new Set([...materialSet,...drawSet,...lightsSet]);
 // Roles read the active text after the uniform moves (objectTwinSources recomputes it); moveUniforms only rewrites
 // declarations on active lines without adding or removing lines or directives, so the line activity is the same and
 // the moved text's active text is its own source with the first pass's inactive lines blanked (movedLive).
 const movedLive=(source,live)=>{const lines=source.split('\n');if(lines.length!==live.activeLines.length)return liveOf(source);for(let i=0;i<lines.length;i++)if(!live.activeLines[i])lines[i]=' '.repeat(lines[i].length);return {text:lines.join('\n'),unresolved:live.unresolved};};
 const fb=moveBlock(fragment,looseSet);const fLive=liveOf(fb.source);
 const fm=moveUniforms(fb.source,moved,fLive);
 const fsam=convertSamplers(fm.source,excludeSamplers,active,movedLive(fm.source,fLive),true);
 const shared=[];for(const [r,h] of options.shareRoles??[]){if(r===h||!fsam.roles.includes(r)||!fsam.roles.includes(h))continue;shared.push([r,h]);}
 const vb=moveBlock(vertex,looseSet);const vLive=liveOf(vb.source);
 const vm=moveUniforms(vb.source,moved,vLive);
 const vsam=convertSamplers(vm.source,excludeSamplers,active,movedLive(vm.source,vLive),true);
 const unresolved=[...new Set([...fLive.unresolved,...vLive.unresolved])];
 const byName=new Map();for(const m of [...fb.members,...vb.members,...fm.found,...vm.found])if(!drawSet.has(m.name)&&!lightsSet.has(m.name)){const prev=byName.get(m.name);if(prev&&(prev.type!==m.type||prev.size!==m.size))throw Error('Member '+m.name+' declared as '+prev.type+' and '+m.type);byName.set(m.name,m);}
 const roles=[...new Set([...fsam.roles,...vsam.roles])];
 const layout=materialRowLayout([...byName.values()],roles);
 const fsAll=[...fb.members,...fm.found],vsAll=[...vb.members,...vm.found];
 const lightsFound=[...fsAll,...vsAll].filter(m=>lightsSet.has(m.name)),drawFound=[...fsAll,...vsAll].filter(m=>drawSet.has(m.name));
 // The assembly's own checks: every material member loads from the layout (loadMember converts its type), both mains
 // exist, the vertex stage is GLSL ES 3.00.
 for(const m of [...fsAll,...vsAll])if(!drawSet.has(m.name)&&!lightsSet.has(m.name)){const entry=layout.members.get(m.name);if(!entry)throw Error('Table member missing from the layout: '+m.name+' ('+m.type+')');loadMember(m.name,entry,'h3Material');}
 if(!lastMain(fm.source))throw Error('Fragment main not found');
 if(!/^#version 300 es/.test(vm.source))throw Error('Vertex shader is not GLSL ES 3.00');
 if(!lastMain(vm.source))throw Error('Vertex main not found');
 const report={shared,blockMembers:fb.members.length,materialMembers:byName.size,roles,helpers:[...fsam.helpers,...vsam.helpers],drawUniforms:[...new Set(drawFound.map(m=>m.name))],lightsUniforms:[...new Set(lightsFound.map(m=>m.name))],skinned:vm.source.indexOf('mat4 getBoneMatrix(')>=0,words:layout.words,unresolvedConditions:unresolved};
 return {vertex:null,fragment:null,layout,report};
}
export function objectTwinSources(vertex,fragment,options={}){
 const materialSet=new Set(options.materialUniforms??materialUniformNames),drawSet=new Set(drawUniformNames),lightsSet=new Set(lightsUniformNames),looseSet=new Set(options.looseUniforms??radianceUniformNames);
 const excludeSamplers=new Set(['h3Table','boneTexture','morphTexture','batchingTexture','batchingColorTexture','displacementMap']);
 const active=options.activeSamplers?new Set(options.activeSamplers):null;
 // Active regions of a stage's current text (recomputed after each rewrite, since rewrites move offsets).
 const liveOf=text=>activeText(text);
 // Fragment: block, loose uniforms, samplers.
 const fb=moveBlock(fragment,looseSet);let fs=fb.source;const fLive=liveOf(fs);
 const fm=moveUniforms(fs,new Set([...materialSet,...drawSet,...lightsSet]),fLive);fs=fm.source;
 const fLive2=liveOf(fs);
 const fsam=convertSamplers(fs,excludeSamplers,active,fLive2);fs=fsam.source;
 // Shared roles (11-20): a program over the pass's texture-unit budget lets a role whose image is known to match
 // another role's (three's map = the base map, ...) sample through that role's unit: its own sampler2DArray goes,
 // and every converted call 'r,h3L_r' reads 'h,h3L_r'; the layer stays the role's own row member, and the pass
 // draws a material on the twin only while both textures of the pair sit in the same class array.
 const shared=[];for(const [r,h] of options.shareRoles??[]){if(r===h||!fsam.roles.includes(r)||!fsam.roles.includes(h))continue;fs=shareRole(fs,r,h);shared.push([r,h]);}
 // Vertex: block (none expected), loose uniforms, samplers (none expected beyond the excluded ones).
 const vb=moveBlock(vertex,looseSet);let vs=vb.source;const vLive=liveOf(vs);
 const vm=moveUniforms(vs,new Set([...materialSet,...drawSet,...lightsSet]),vLive);vs=vm.source;
 const vLive2=liveOf(vs);
 const vsam=convertSamplers(vs,excludeSamplers,active,vLive2);vs=vsam.source;
 const unresolved=[...new Set([...fLive.unresolved,...vLive.unresolved])];
 // Shared material row layout from both stages' members.
 const byName=new Map();for(const m of [...fb.members,...vb.members,...fm.found,...vm.found])if(!drawSet.has(m.name)&&!lightsSet.has(m.name)){const prev=byName.get(m.name);if(prev&&(prev.type!==m.type||prev.size!==m.size))throw Error('Member '+m.name+' declared as '+prev.type+' and '+m.type);byName.set(m.name,m);}
 const roles=[...new Set([...fsam.roles,...vsam.roles])];
 const layout=materialRowLayout([...byName.values()],roles);
 // Per stage: every member it declared (block or loose), split by table. objectSimpleLightCount sits in the block
 // but belongs with the lights row (the lighting update shares one list and count across materials each frame).
 const fsAll=[...fb.members,...fm.found],vsAll=[...vb.members,...vm.found];
 const isMaterial=m=>!drawSet.has(m.name)&&!lightsSet.has(m.name);
 const lightsFound=[...fsAll,...vsAll].filter(m=>lightsSet.has(m.name)),drawFound=[...fsAll,...vsAll].filter(m=>drawSet.has(m.name));
 const loads=(members,row)=>members.map(m=>{const entry=layout.members.get(m.name);if(!entry)throw Error('Table member missing from the layout: '+m.name+' ('+m.type+')');return loadMember(m.name,entry,row);}).join('');
 const drawLoads=stageMembers=>{const parts=[];for(const m of stageMembers){
  if(m.name==='modelMatrix')parts.push(loadMember('modelMatrix',{type:'mat4',size:1,word:DRAW_MODEL,stride:4},'h3Draw'));
  // View-independent rows (11-20): the row holds the model matrix and the model's inverse-transpose 3x3; the view
  // products are formed here from the per-view viewMatrix uniform. For a rigid view (every camera here: rotation and
  // translation, unit scale) mat3(view) * inverseTranspose(model) equals inverseTranspose(view * model) exactly in real
  // arithmetic; the float products differ from three's CPU doubles by rounding only. A tick's tables therefore serve
  // every view of that tick (multi-view tiles reuse the presented build instead of packing rows per view).
  else if(m.name==='normalMatrix')parts.push('{mat3 h3N;'+loadMember('h3N',{type:'mat3',size:1,word:DRAW_NORMAL,stride:3},'h3Draw')+'normalMatrix=mat3(viewMatrix)*h3N;}');
  else if(m.name==='bindMatrix')parts.push(loadMember('bindMatrix',{type:'mat4',size:1,word:DRAW_BIND,stride:4},'h3Draw'));
  else if(m.name==='bindMatrixInverse')parts.push(loadMember('bindMatrixInverse',{type:'mat4',size:1,word:DRAW_BIND_INVERSE,stride:4},'h3Draw'));
  else if(m.name==='objectSH')parts.push(loadMember('objectSH',{type:'vec4',size:m.size,word:DRAW_SH,stride:1},'h3Draw'));
  else if(m.name==='modelViewMatrix')parts.push('{mat4 h3M;'+loadMember('h3M',{type:'mat4',size:1,word:DRAW_MODEL,stride:4},'h3Draw')+'modelViewMatrix=viewMatrix*h3M;}');}
  return parts.join('');};
 const lightsLoads=stageMembers=>stageMembers.map(m=>m.name==='objectSimpleLightCount'?'objectSimpleLightCount=int(texelFetch(h3Table,ivec2('+LIGHTS_COUNT_WORD+',h3Lights),0).x);':m.name==='objectSimpleLights'?'for(int h3i=0;h3i<'+m.size+';h3i++)objectSimpleLights[h3i]=texelFetch(h3Table,ivec2('+LIGHTS_DATA+'+h3i,h3Lights),0);':'').join('');
 const layerLoads=stageRoles=>stageRoles.map(r=>{const l=layout.layers.get(r);return 'h3L_'+r+'=texelFetch(h3Table,ivec2('+l.word+',h3Material),0)'+swz(l.comp,1)+';';}).join('');
 // Fragment assembly.
 const fsMaterial=fsAll.filter(isMaterial);
 const fsLoad='void h3Load(){'+loads(fsMaterial,'h3Material')+drawLoads(fsAll.filter(m=>drawSet.has(m.name)))+lightsLoads(fsAll.filter(m=>lightsSet.has(m.name)))+layerLoads(fsam.roles)+'}';
 const fsDecl='uniform highp sampler2D h3Table;flat in highp int h3Material;flat in highp int h3Draw;flat in highp int h3Lights;'+fsam.roles.map(r=>'float h3L_'+r+';').join('')+(fsam.roles.length?H3_SAMPLE:'');
 fs=afterPrecision(fs,fsDecl);
 const fsM=lastMain(fs);if(!fsM)throw Error('Fragment main not found');const fsMain=fsM.index;
 fs=fs.slice(0,fsMain)+fsLoad+'\n'+fsM[0]+'h3Load();'+fs.slice(fsMain+fsM[0].length);
 // Vertex assembly.
 const vsMaterial=vsAll.filter(isMaterial);
 const vsHead='int h3Row=h3DrawBase+gl_DrawID;vec4 h3E=texelFetch(h3Table,ivec2('+DRAW_HEAD+',h3Row),0);h3Material=int(h3E.x);h3BoneBase=int(h3E.y);h3Lights=int(h3E.z);h3Draw=h3Row;h3BoneRow=int(h3E.w);';
 const vsLoad='void h3Load(){'+vsHead+loads(vsMaterial,'h3Material')+drawLoads(vsAll.filter(m=>drawSet.has(m.name)))+lightsLoads(vsAll.filter(m=>lightsSet.has(m.name)))+layerLoads(vsam.roles)+'}';
 const vsDecl='uniform highp sampler2D h3Table;uniform int h3DrawBase;flat out highp int h3Material;flat out highp int h3Draw;flat out highp int h3Lights;int h3BoneBase;int h3BoneRow;'+vsam.roles.map(r=>'float h3L_'+r+';').join('')+(vsam.roles.length?H3_SAMPLE:'');
 vs=afterPrecision(vs,vsDecl);
 if(!/^#version 300 es/.test(vs))throw Error('Vertex shader is not GLSL ES 3.00');
 vs=vs.replace(/^#version 300 es\s*\n/,'#version 300 es\n#extension GL_ANGLE_multi_draw : require\n');
 // The bone base goes into getBoneMatrix itself: three's batching chunk (getBatchingMatrix, inactive here) has the
 // same `int j = int( i ) * 4;` line earlier in the source, and a plain first-occurrence replace landed there
 // (skinned draws through the pass read bones from base 0: bodies vanished, 11-20).
 // The bones live in rows of the twin's own table (the pass writes every eligible skeleton's matrices behind the draw
 // rows; DRAW_HEAD.w names the first bone row), so a skinned twin needs no bone texture unit: with 13 roles, 2 cubes,
 // the table and a bone texture the Spartan body program needed 17 units and never got a twin (11-20 rest audit).
 // Each of a bone's four texels finds its own row, so the table width need not be a multiple of four.
 const boneFn=vs.indexOf('mat4 getBoneMatrix(');
 if(boneFn>=0){const open=vs.indexOf('{',boneFn),close=vs.indexOf('}',open),fetch=k=>'vec4 v'+k+' = texelFetch( h3Table, ivec2( j % size, h3BoneRow + j / size ), 0 ); j++; ';
  vs=vs.slice(0,open+1)+' int j = ( int( i ) + h3BoneBase ) * 4; int size = textureSize( h3Table, 0 ).x; '+fetch(1)+fetch(2)+fetch(3)+fetch(4)+'return mat4( v1, v2, v3, v4 ); '+vs.slice(close);}
 const vsM=lastMain(vs);if(!vsM)throw Error('Vertex main not found');const vsMain=vsM.index;
 vs=vs.slice(0,vsMain)+vsLoad+'\n'+vsM[0]+'h3Load();'+vs.slice(vsMain+vsM[0].length);
 const report={shared,blockMembers:fb.members.length,materialMembers:byName.size,roles,helpers:[...fsam.helpers,...vsam.helpers],drawUniforms:[...new Set(drawFound.map(m=>m.name))],lightsUniforms:[...new Set(lightsFound.map(m=>m.name))],skinned:vs.includes('h3BoneBase ) * 4'),words:layout.words,unresolvedConditions:unresolved};
 return {vertex:vs,fragment:fs,layout,report};
}
