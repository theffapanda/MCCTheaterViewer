'use strict';
const {webDependencies} = require('./web-dependencies.cjs');
const {retiredWebAssets} = require('./retired-web-assets.cjs');
// This shell's mandatory resources must be present before any EXE is compiled.
// A valid ZIP hash alone does not establish compatibility with current code.
const required=[
  'geometry-manifest.json','local-bitmaps/index.json','home.html','home.css','home.js',
  'index.html','toolbar-option-one.css','toolbar-option-one.js',
  'library.js','decoder-worker.js','local-scene.js','local-visuals.js',
  'extractor/MCCSceneExtractor.dll','extractor/MCCSceneExtractor.deps.json',
  'extractor/MCCSceneExtractor.runtimeconfig.json','extractor/runtime-downloads.json',
  'extractor/MCCSceneExtractor.Fast.dll','extractor/MCCSceneExtractor.Fast.deps.json',
  'extractor/MCCSceneExtractor.Fast.runtimeconfig.json',
  'scene-preview/construct.zip',
  'native-physics/NativePhysics.dll','native-physics/NativePhysics.deps.json',
  'native-physics/NativePhysics.runtimeconfig.json'
];
function verifyDesktopContract(archive,manifest){
  const files=new Map(manifest.files.map(file=>[file.name,file]));
  for(const name of retiredWebAssets)if(files.has(name))throw Error('Retired desktop asset still packaged: '+name+'; run update-web-assets.cjs --retire-only');
  for(const name of required)if(!files.has(name))throw Error('Desktop startup dependency missing: '+name+'. Regenerate the asset archive for the current desktop source.');
  const read=name=>archive.read(files.get(name).archivePath??name);
  const bitmaps=JSON.parse(read('local-bitmaps/index.json'));
  if(bitmaps.schema!=='mcc-local-bitmaps/v1'||!bitmaps.assets||!bitmaps.maps)throw Error('Invalid desktop bitmap recipe index');
  if(manifest.localBitmapCount!==Object.keys(bitmaps.assets).length)throw Error('Desktop bitmap recipe count mismatch');
  for(const [name,file]of Object.entries(bitmaps.assets)){
    if(!/^slice\/assets\/[a-zA-Z0-9_.-]+\.png$/.test(name)||!/^[a-f0-9]{64}$/.test(file.sha256)||!Number.isSafeInteger(file.bytes)||file.bytes<0||!Array.isArray(file.maps)||!file.maps.length)throw Error('Invalid installed bitmap dependency: '+name);
    for(const hash of file.maps){const map=bitmaps.maps[hash];if(!/^[a-f0-9]{64}$/.test(hash)||!map||!Array.isArray(map.requests)||!map.requests.some(recipe=>recipe.sha256===file.sha256))throw Error('Missing installed bitmap source recipe: '+name);}
  }
  for(const file of manifest.files.filter(file=>/\.(?:m?js|html)$/.test(file.name))){
    const source=read(file.name).toString('utf8');
    for(const dependency of webDependencies(file.name,source)){
      if(!files.has(dependency))throw Error('Desktop module dependency missing: '+file.name+' -> '+dependency);
    }
  }
  return {requiredResources:required.length,localBitmapCount:Object.keys(bitmaps.assets).length};
}
module.exports={required,verifyDesktopContract};
