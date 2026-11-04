'use strict';
// NativeObjectBlock. native-object-lighting.js declares
// an object material's non-sampler object* uniforms in one std140 block. Three's per-switch
// WebGLUniforms.upload visits every default-block uniform of the material (~60 for an object
// material, ~87% equal to the program's cached values on Cyberdyne), so:
//  - uniforms without a location (uniform block members) are not reflected into the upload list;
//  - at the material refresh, where three uploads the default-block uniforms, the material's
//    current values are packed into its own buffer (word compare), re-sent only when a word
//    differs, and the buffer is bound. Values are read at the same moment as the default-block
//    upload, so every draw sees the data it saw before.
// Materials whose programs declare no NativeObjectBlock take the unchanged path.
const helpers=`// MCC_OBJECT_UNIFORM_BLOCK_V1
const haloObjectBlockLayouts = new Map();
let haloObjectBlockKinds = null, haloObjectBlockBinding = - 1;
function haloObjectBlockLayout( program ) {
 if ( program.haloObjectBlock !== undefined ) return program.haloObjectBlock;
 const gl = _gl, p = program.program, index = gl.getUniformBlockIndex( p, 'NativeObjectBlock' );
 let layout = null;
 if ( index !== gl.INVALID_INDEX ) {
  if ( haloObjectBlockKinds === null ) {
   haloObjectBlockBinding = gl.getParameter( gl.MAX_UNIFORM_BUFFER_BINDINGS ) - 2;
   haloObjectBlockKinds = new Map( [ [ gl.FLOAT, 0, 1 ], [ gl.FLOAT_VEC2, 0, 2 ], [ gl.FLOAT_VEC3, 0, 3 ], [ gl.FLOAT_VEC4, 0, 4 ], [ gl.INT, 1, 1 ], [ gl.INT_VEC2, 1, 2 ], [ gl.INT_VEC3, 1, 3 ], [ gl.INT_VEC4, 1, 4 ], [ gl.BOOL, 2, 1 ], [ gl.BOOL_VEC2, 2, 2 ], [ gl.BOOL_VEC3, 2, 3 ], [ gl.BOOL_VEC4, 2, 4 ] ].map( ( [ type, kind, components ] ) => [ type, { kind, components } ] ) );
  }
  const indices = gl.getActiveUniformBlockParameter( p, index, gl.UNIFORM_BLOCK_ACTIVE_UNIFORM_INDICES );
  const offsets = gl.getActiveUniforms( p, indices, gl.UNIFORM_OFFSET ), types = gl.getActiveUniforms( p, indices, gl.UNIFORM_TYPE ), sizes = gl.getActiveUniforms( p, indices, gl.UNIFORM_SIZE ), strides = gl.getActiveUniforms( p, indices, gl.UNIFORM_ARRAY_STRIDE );
  const members = [];
  for ( let i = 0; i < indices.length; i ++ ) {
   const name = gl.getActiveUniform( p, indices[ i ] ).name.replace( /\\[0\\]$/, '' ), type = haloObjectBlockKinds.get( types[ i ] );
   if ( type === undefined || offsets[ i ] % 4 !== 0 || strides[ i ] % 4 !== 0 ) throw new Error( 'Unsupported NativeObjectBlock member ' + name );
   members.push( { name, word: offsets[ i ] / 4, kind: type.kind, components: type.components, size: sizes[ i ], stride: strides[ i ] / 4 } );
  }
  members.sort( ( a, b ) => a.word - b.word );
  const words = Math.ceil( gl.getActiveUniformBlockParameter( p, index, gl.UNIFORM_BLOCK_DATA_SIZE ) / 4 );
  gl.uniformBlockBinding( p, index, haloObjectBlockBinding );
  // Programs with the same block (both sides of a material, variants) share one layout, so a
  // material's buffer stays valid when its program changes between them.
  const signature = words + '|' + members.map( m => m.name + ':' + m.word + ':' + m.kind + ':' + m.components + ':' + m.size + ':' + m.stride ).join( ',' );
  layout = haloObjectBlockLayouts.get( signature );
  if ( layout === undefined ) { layout = { members, words, binding: haloObjectBlockBinding }; haloObjectBlockLayouts.set( signature, layout ); }
 }
 program.haloObjectBlock = layout;
 return layout;
}
// Packs like the matching uniform setters read: numbers, booleans, Vector2/3/4 (x..w), Color
// (r,g,b), array-likes, and arrays given flat or as vector objects. Returns whether a word changed.
function haloPutObjectWord( word, kind, value, f32, i32 ) {
 if ( kind === 0 ) {
  const x = Math.fround( + value ), old = f32[ word ];
  if ( old === x || ( x !== x && old !== old ) ) return false;
  f32[ word ] = x; return true;
 }
 const x = kind === 2 ? ( value ? 1 : 0 ) : value | 0;
 if ( i32[ word ] === x ) return false;
 i32[ word ] = x; return true;
}
function haloPutObjectVector( word, kind, components, v, f32, i32 ) {
 if ( typeof v === 'number' || typeof v === 'boolean' ) return haloPutObjectWord( word, kind, v, f32, i32 );
 let changed = false;
 if ( typeof v.x === 'number' ) {
  if ( haloPutObjectWord( word, kind, v.x, f32, i32 ) ) changed = true;
  if ( haloPutObjectWord( word + 1, kind, v.y, f32, i32 ) ) changed = true;
  if ( components > 2 && haloPutObjectWord( word + 2, kind, v.z, f32, i32 ) ) changed = true;
  if ( components > 3 && haloPutObjectWord( word + 3, kind, v.w, f32, i32 ) ) changed = true;
  return changed;
 }
 if ( v.isColor === true ) {
  if ( haloPutObjectWord( word, kind, v.r, f32, i32 ) ) changed = true;
  if ( haloPutObjectWord( word + 1, kind, v.g, f32, i32 ) ) changed = true;
  if ( haloPutObjectWord( word + 2, kind, v.b, f32, i32 ) ) changed = true;
  return changed;
 }
 for ( let c = 0; c < components && c < v.length; c ++ ) if ( haloPutObjectWord( word + c, kind, v[ c ], f32, i32 ) ) changed = true;
 return changed;
}
// refs[ i ] is the material's uniform holder for layout.members[ i ] (holders are fixed once
// three builds the material's uniforms object; only their .value changes).
function haloPackObjectBlock( layout, refs, f32, i32 ) {
 let changed = false;
 const members = layout.members;
 for ( let i = 0, n = members.length; i < n; i ++ ) {
  const u = refs[ i ];
  if ( u === undefined || u === null ) continue;
  const v = u.value;
  if ( v === undefined || v === null ) continue;
  const m = members[ i ];
  if ( m.size === 1 ) {
   if ( m.components === 1 ? haloPutObjectWord( m.word, m.kind, v, f32, i32 ) : haloPutObjectVector( m.word, m.kind, m.components, v, f32, i32 ) ) changed = true;
   continue;
  }
  if ( typeof v[ 0 ] === 'number' || typeof v[ 0 ] === 'boolean' ) {
   for ( let e = 0; e < m.size; e ++ ) for ( let c = 0; c < m.components; c ++ ) { const k = e * m.components + c; if ( k >= v.length ) break; if ( haloPutObjectWord( m.word + e * m.stride + c, m.kind, v[ k ], f32, i32 ) ) changed = true; }
  } else {
   for ( let e = 0; e < m.size && e < v.length; e ++ ) if ( v[ e ] !== undefined && v[ e ] !== null && haloPutObjectVector( m.word + e * m.stride, m.kind, m.components, v[ e ], f32, i32 ) ) changed = true;
  }
 }
 return changed;
}
function haloObjectBlock( program, materialProperties, values ) {
 const layout = haloObjectBlockLayout( program );
 if ( layout === null ) return;
 const gl = _gl;
 let block = materialProperties.haloObjectBlock;
 if ( block === undefined || block.words !== layout.words ) {
  const data = new ArrayBuffer( layout.words * 4 );
  block = materialProperties.haloObjectBlock = { buffer: block?.buffer ?? gl.createBuffer(), words: layout.words, f32: new Float32Array( data ), i32: new Int32Array( data ), layout: null, allocated: false, refs: new WeakMap() };
 }
 const moved = block.layout !== layout;
 block.layout = layout;
 // Both sides of a material (MCC_SIDE_PROGRAM_CACHE) keep their own uniforms object.
 let resolved = block.refs.get( values );
 if ( resolved === undefined || resolved.layout !== layout ) { resolved = { layout, refs: layout.members.map( m => values[ m.name ] ) }; block.refs.set( values, resolved ); }
 const changed = haloPackObjectBlock( layout, resolved.refs, block.f32, block.i32 );
 if ( changed || moved || ! block.allocated ) {
  gl.bindBuffer( gl.UNIFORM_BUFFER, block.buffer );
  if ( block.allocated ) gl.bufferSubData( gl.UNIFORM_BUFFER, 0, block.f32 );
  else { gl.bufferData( gl.UNIFORM_BUFFER, block.f32, gl.DYNAMIC_DRAW ); block.allocated = true; }
  gl.bindBuffer( gl.UNIFORM_BUFFER, null );
 }
 gl.bindBufferBase( gl.UNIFORM_BUFFER, layout.binding, block.buffer );
}
// END MCC_OBJECT_UNIFORM_BLOCK_V1
`;
const edits=[
 // Block members (no location) stay out of the default-block upload list.
 ['\t\t\tparseUniform( info, addr, this );\n','\t\t\tif ( addr !== null ) parseUniform( info, addr, this ); // MCC_OBJECT_UNIFORM_BLOCK_V1\n'],
 ['\t\t\t\tWebGLUniforms.upload( _gl, getUniformList( materialProperties ), m_uniforms, textures );\n\n\t\t\t}\n\n\t\t\tif ( material.isShaderMaterial && material.uniformsNeedUpdate === true ) {',
  '\t\t\t\tWebGLUniforms.upload( _gl, getUniformList( materialProperties ), m_uniforms, textures );\n\t\t\t\thaloObjectBlock( program, materialProperties, m_uniforms ); // MCC_OBJECT_UNIFORM_BLOCK_V1\n\n\t\t\t}\n\n\t\t\tif ( material.isShaderMaterial && material.uniformsNeedUpdate === true ) {'],
 ['\t\tfunction deallocateMaterial( material ) {\n\n\t\t\treleaseMaterialProgramReferences( material );\n',
  '\t\tfunction deallocateMaterial( material ) {\n\n\t\t\tconst haloBlock = properties.get( material ).haloObjectBlock; // MCC_OBJECT_UNIFORM_BLOCK_V1\n\t\t\tif ( haloBlock !== undefined ) _gl.deleteBuffer( haloBlock.buffer );\n\t\t\treleaseMaterialProgramReferences( material );\n'],
 ['\t\tfunction setProgram( camera, scene, geometry, material, object ) {\n',helpers+'\t\tfunction setProgram( camera, scene, geometry, material, object ) {\n']
];
function patchThreeObjectBlocks(input){
 const newline=input.includes('\r\n')?'\r\n':'\n';let source=input.replace(/\r\n/g,'\n');
 // Already patched: refresh the helper block (call sites are unchanged within V1). The block
 // starts with the marker on a line of its own; call sites carry it as a trailing comment.
 const start=source.search(/^\/\/ MCC_OBJECT_UNIFORM_BLOCK_V1\nconst haloObjectBlockLayouts /m),endMarker='// END MCC_OBJECT_UNIFORM_BLOCK_V1\n',end=start<0?-1:source.indexOf(endMarker,start);
 if(start<0&&source.includes('MCC_OBJECT_UNIFORM_BLOCK_V1'))throw Error('three.module.js object-block call sites without helpers');
 if(start>=0){
  if(end<0)throw Error('three.module.js object-block helpers unterminated');
  const output=source.slice(0,start)+helpers+source.slice(end+endMarker.length);
  return output===source?input:newline==='\n'?output:output.replace(/\n/g,'\r\n');
 }
 for(const [from,to]of edits){
  const count=source.split(from).length-1;
  if(count!==1)throw Error('three.module.js object-block anchor matched '+count+' times: '+from.trim().slice(0,80));
  source=source.replace(from,()=>to);
 }
 return newline==='\n'?source:source.replace(/\n/g,'\r\n');
}
module.exports={patchThreeObjectBlocks};
if(require.main===module){
 const fs=require('fs'),file=process.argv[2];if(!file)throw Error('usage: patch-three-object-blocks.cjs <three.module.js>');
 const input=fs.readFileSync(file,'utf8'),output=patchThreeObjectBlocks(input);
 if(output===input)console.log('already patched');else{fs.writeFileSync(file,output);console.log('patched',file);}
}
