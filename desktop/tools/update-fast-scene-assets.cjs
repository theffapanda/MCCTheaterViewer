'use strict';
// Append the reviewed first-frame converter and browser loader to the build
// archive while retaining all unchanged ZIP payloads byte-for-byte.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),zlib=require('node:zlib');
const {openArchive}=require('./asset-archive.cjs');
const root=path.resolve(__dirname,'..'),dist=path.resolve(process.argv[2]||''),sourceRoot=process.env.MCC_EXTRACTOR_SOURCE_DIR?path.resolve(process.env.MCC_EXTRACTOR_SOURCE_DIR):path.join(root,'extractor-source');
if(!process.argv[2]||!fs.statSync(dist).isDirectory())throw Error('Pass the first-frame converter publish directory.');
const archivePath=path.join(root,'generated/assets.zip'),manifestPath=path.join(root,'generated/assets-manifest.json');
const manifestSource=fs.readFileSync(manifestPath,'utf8'),manifest=JSON.parse(manifestSource);
const updates=new Map([
  ['local-visuals.js',fs.readFileSync(path.join(root,'web/local-visuals.js'))],
  ['extractor/MCCSceneExtractor.Fast.dll',fs.readFileSync(path.join(dist,'MCCSceneExtractor.Fast.dll'))],
  ['extractor/MCCSceneExtractor.Fast.deps.json',fs.readFileSync(path.join(dist,'MCCSceneExtractor.Fast.deps.json'))],
  ['extractor/MCCSceneExtractor.Fast.runtimeconfig.json',fs.readFileSync(path.join(dist,'MCCSceneExtractor.Fast.runtimeconfig.json'))],
  ['extractor/FastProgram.cs',fs.readFileSync(path.join(sourceRoot,'FastProgram.cs'))],
  ['extractor/FastTexturePreparation.cs',fs.readFileSync(path.join(sourceRoot,'FastTexturePreparation.cs'))],
  ['extractor/FIRST_FRAME_BUILD.md',fs.readFileSync(path.join(sourceRoot,'FIRST_FRAME_BUILD.md'))]
]);
if(process.argv[3])updates.set('scene-preview/construct.zip',fs.readFileSync(path.resolve(process.argv[3])));
else {const previous=openArchive(archivePath);try {if(previous.entries.has('scene-preview/construct.zip'))updates.set('scene-preview/construct.zip',previous.read('scene-preview/construct.zip'));}finally {previous.close();}}
const known=new Map(manifest.files.map(file=>[file.name,file]));
const archive=openArchive(archivePath);
let changed=false;
try {for(const [name,bytes]of updates)if(!archive.entries.has(name)||!archive.read(name).equals(bytes))changed=true;}
finally {archive.close();}
if(!changed){console.log('First-frame assets already match the archive.');process.exit(0);}
function crc32(bytes){let crc=-1;for(const byte of bytes){crc^=byte;for(let bit=0;bit<8;bit++)crc=(crc>>>1)^(crc&1?0xedb88320:0);}return(crc^-1)>>>0;}
const sourceFd=fs.openSync(archivePath,'r'),archiveBytes=fs.fstatSync(sourceFd).size,tail=Buffer.alloc(22);
fs.readSync(sourceFd,tail,0,22,archiveBytes-22);
if(tail.readUInt32LE(0)!==0x06054b50||tail.readUInt16LE(20)!==0)throw Error('Expected standard ZIP with no comment.');
const directoryBytes=tail.readUInt32LE(12),directoryOffset=tail.readUInt32LE(16);
if(directoryOffset+directoryBytes!==archiveBytes-22)throw Error('Unexpected ZIP layout.');
const directory=Buffer.alloc(directoryBytes);fs.readSync(sourceFd,directory,0,directoryBytes,directoryOffset);fs.closeSync(sourceFd);
const temporaryArchive=archivePath+'.fast.tmp',temporaryManifest=manifestPath+'.fast.tmp',backupArchive=archivePath+'.fast.bak';
if([temporaryArchive,temporaryManifest,backupArchive].some(fs.existsSync))throw Error('An unfinished archive update exists.');
let output;
try {
  fs.copyFileSync(archivePath,temporaryArchive);output=fs.openSync(temporaryArchive,'r+');fs.ftruncateSync(output,directoryOffset);
  let offset=directoryOffset;const records=[],seen=new Set();
  function append(name,bytes,record){
    const packed=zlib.deflateRawSync(bytes),nameBytes=Buffer.from(name,'utf8'),local=Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(20,4);local.writeUInt16LE(8,8);
    local.writeUInt32LE(crc32(bytes),14);local.writeUInt32LE(packed.length,18);local.writeUInt32LE(bytes.length,22);local.writeUInt16LE(nameBytes.length,26);
    const localOffset=offset;
    for(const chunk of[local,nameBytes,packed]){fs.writeSync(output,chunk,0,chunk.length,offset);offset+=chunk.length;}
    if(!record){record=Buffer.alloc(46+nameBytes.length);record.writeUInt32LE(0x02014b50,0);record.writeUInt16LE(20,4);record.writeUInt16LE(20,6);record.writeUInt16LE(nameBytes.length,28);nameBytes.copy(record,46);}
    record.writeUInt16LE(0,8);record.writeUInt16LE(8,10);record.writeUInt32LE(local.readUInt32LE(14),16);
    record.writeUInt32LE(packed.length,20);record.writeUInt32LE(bytes.length,24);record.writeUInt32LE(localOffset,42);
    return record;
  }
  for(let p=0;p<directory.length;){
    if(directory.readUInt32LE(p)!==0x02014b50)throw Error('Invalid ZIP central directory.');
    const nameLength=directory.readUInt16LE(p+28),length=46+nameLength+directory.readUInt16LE(p+30)+directory.readUInt16LE(p+32);
    let record=Buffer.from(directory.subarray(p,p+length)),name=record.toString('utf8',46,46+nameLength);
    if(updates.has(name)){record=append(name,updates.get(name),record);seen.add(name);}
    records.push(record);p+=length;
  }
  for(const [name,bytes]of updates)if(!seen.has(name))records.push(append(name,bytes,null));
  if(records.length!==tail.readUInt16LE(10)+updates.size-seen.size)throw Error('ZIP entry count changed unexpectedly.');
  const newDirectoryOffset=offset;
  for(const record of records){fs.writeSync(output,record,0,record.length,offset);offset+=record.length;}
  const end=Buffer.from(tail);end.writeUInt16LE(records.length,8);end.writeUInt16LE(records.length,10);
  end.writeUInt32LE(offset-newDirectoryOffset,12);end.writeUInt32LE(newDirectoryOffset,16);
  fs.writeSync(output,end,0,end.length,offset);offset+=end.length;fs.ftruncateSync(output,offset);fs.closeSync(output);output=null;
  const check=openArchive(temporaryArchive);
  try {for(const [name,bytes]of updates)if(!check.read(name).equals(bytes))throw Error('Updated asset did not round trip: '+name);}
  finally {check.close();}
  let logicalDelta=0,physicalDelta=0,added=0;
  for(const [name,bytes]of updates){
    const hash=crypto.createHash('sha256').update(bytes).digest('hex');let entry=known.get(name);
    if(entry){logicalDelta+=bytes.length-entry.bytes;physicalDelta+=bytes.length-entry.bytes;entry.bytes=bytes.length;entry.sha256=hash;}
    else {entry={name,bytes:bytes.length,sha256:hash,archivePath:name};manifest.files.push(entry);logicalDelta+=bytes.length;physicalDelta+=bytes.length;added++;}
  }
  manifest.assetCount+=added;manifest.physicalAssetCount+=added;manifest.extractedBytes+=logicalDelta;manifest.uniqueExtractedBytes+=physicalDelta;
  manifest.archiveBytes=offset;
  const hasher=crypto.createHash('sha256');
  const input=fs.openSync(temporaryArchive,'r');try {const chunk=Buffer.alloc(4*1024*1024);for(let at=0;at<offset;){const n=fs.readSync(input,chunk,0,Math.min(chunk.length,offset-at),at);if(!n)throw Error('Truncated archive.');hasher.update(chunk.subarray(0,n));at+=n;}}finally{fs.closeSync(input);}
  manifest.archiveSha256=hasher.digest('hex');
  const eol=manifestSource.includes('\r\n')?'\r\n':'\n';
  fs.writeFileSync(temporaryManifest,JSON.stringify(manifest,null,2).replaceAll('\n',eol)+(manifestSource.endsWith('\n')?eol:''));
  fs.renameSync(archivePath,backupArchive);
  try {fs.renameSync(temporaryArchive,archivePath);fs.renameSync(temporaryManifest,manifestPath);}
  catch(error){if(fs.existsSync(archivePath))fs.unlinkSync(archivePath);fs.renameSync(backupArchive,archivePath);throw error;}
  fs.unlinkSync(backupArchive);console.log('Updated '+updates.size+' first-frame assets in packaged UI.');
}catch(error){if(output!==null&&output!==undefined)fs.closeSync(output);for(const file of[temporaryArchive,temporaryManifest])if(fs.existsSync(file))fs.unlinkSync(file);throw error;}
