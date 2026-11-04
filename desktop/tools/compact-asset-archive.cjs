'use strict';
// Remove unreachable ZIP records left by source updates without recompressing
// the build-pinned assets. Every referenced compressed payload is copied once.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {openArchive,verifyInventory}=require('./asset-archive.cjs');
const root=path.resolve(__dirname,'../generated'),archivePath=path.join(root,'assets.zip'),manifestPath=path.join(root,'assets-manifest.json');
const manifestSource=fs.readFileSync(manifestPath,'utf8'),manifest=JSON.parse(manifestSource);
const source=fs.openSync(archivePath,'r'),size=fs.fstatSync(source).size,tail=Buffer.alloc(22);
fs.readSync(source,tail,0,22,size-22);
if(tail.readUInt32LE(0)!==0x06054b50||tail.readUInt16LE(20)!==0)throw Error('Expected standard ZIP with no comment.');
const directoryBytes=tail.readUInt32LE(12),directoryOffset=tail.readUInt32LE(16);
if(directoryOffset+directoryBytes!==size-22)throw Error('Unexpected ZIP layout.');
const directory=Buffer.alloc(directoryBytes);fs.readSync(source,directory,0,directoryBytes,directoryOffset);
const temporaryArchive=archivePath+'.compact.tmp',temporaryManifest=manifestPath+'.compact.tmp',backupArchive=archivePath+'.compact.bak';
if([temporaryArchive,temporaryManifest,backupArchive].some(fs.existsSync))throw Error('Unfinished ZIP compaction exists.');
let output;
try {
  output=fs.openSync(temporaryArchive,'wx');let position=0;const records=[],buffer=Buffer.alloc(4*1024*1024);
  for(let p=0;p<directory.length;){
    if(directory.readUInt32LE(p)!==0x02014b50)throw Error('Invalid ZIP central directory.');
    const nameLength=directory.readUInt16LE(p+28),recordLength=46+nameLength+directory.readUInt16LE(p+30)+directory.readUInt16LE(p+32);
    const record=Buffer.from(directory.subarray(p,p+recordLength)),oldOffset=record.readUInt32LE(42),header=Buffer.alloc(30);
    fs.readSync(source,header,0,30,oldOffset);
    if(header.readUInt32LE(0)!==0x04034b50||record.readUInt16LE(8)!==0||record.readUInt16LE(10)!==8)throw Error('Unsupported ZIP record.');
    const length=30+header.readUInt16LE(26)+header.readUInt16LE(28)+record.readUInt32LE(20);
    if(oldOffset+length>directoryOffset)throw Error('ZIP payload outside local record area.');
    record.writeUInt32LE(position,42);records.push(record);
    for(let copied=0;copied<length;){const n=fs.readSync(source,buffer,0,Math.min(buffer.length,length-copied),oldOffset+copied);if(!n)throw Error('Truncated ZIP record.');fs.writeSync(output,buffer,0,n,position);position+=n;copied+=n;}
    p+=recordLength;
  }
  if(records.length!==tail.readUInt16LE(10))throw Error('ZIP record count mismatch.');
  const newDirectoryOffset=position;
  for(const record of records){fs.writeSync(output,record,0,record.length,position);position+=record.length;}
  const end=Buffer.from(tail);end.writeUInt32LE(position-newDirectoryOffset,12);end.writeUInt32LE(newDirectoryOffset,16);
  fs.writeSync(output,end,0,end.length,position);position+=end.length;fs.closeSync(output);output=null;fs.closeSync(source);
  const archive=openArchive(temporaryArchive);try {verifyInventory(archive,manifest.files);}finally {archive.close();}
  manifest.archiveBytes=position;
  const hash=crypto.createHash('sha256'),input=fs.openSync(temporaryArchive,'r');
  try {for(let at=0;at<position;){const n=fs.readSync(input,buffer,0,Math.min(buffer.length,position-at),at);if(!n)throw Error('Truncated compact ZIP.');hash.update(buffer.subarray(0,n));at+=n;}}finally {fs.closeSync(input);}
  manifest.archiveSha256=hash.digest('hex');
  const eol=manifestSource.includes('\r\n')?'\r\n':'\n';fs.writeFileSync(temporaryManifest,JSON.stringify(manifest,null,2).replaceAll('\n',eol)+(manifestSource.endsWith('\n')?eol:''));
  fs.renameSync(archivePath,backupArchive);
  try {fs.renameSync(temporaryArchive,archivePath);fs.renameSync(temporaryManifest,manifestPath);}
  catch(error){if(fs.existsSync(archivePath))fs.unlinkSync(archivePath);fs.renameSync(backupArchive,archivePath);throw error;}
  fs.unlinkSync(backupArchive);console.log('Compacted asset ZIP from '+size+' to '+position+' bytes.');
}catch(error){if(output!==null&&output!==undefined)fs.closeSync(output);try{fs.closeSync(source);}catch{}for(const file of[temporaryArchive,temporaryManifest])if(fs.existsSync(file))fs.unlinkSync(file);throw error;}
