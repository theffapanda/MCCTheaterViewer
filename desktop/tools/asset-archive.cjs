'use strict';
// Central-directory reader: no whole-archive allocation. Logical aliases come
// from the build inventory, while ZIP entries remain ordinary standard entries.
const fs=require('node:fs'),zlib=require('node:zlib'),crypto=require('node:crypto');
function openArchive(file) {
  const fd=fs.openSync(file,'r'),size=fs.fstatSync(fd).size,entries=new Map();
  function read(size,offset){const b=Buffer.alloc(size);if(fs.readSync(fd,b,0,size,offset)!==size)throw Error('Truncated ZIP');return b;}
  try {
    const end=read(22,size-22);
    if(end.readUInt32LE(0)!==0x06054b50||end.readUInt16LE(20)!==0)throw Error('Expected non-ZIP64 archive with no comment');
    const directory=read(end.readUInt32LE(12),end.readUInt32LE(16));
    for(let p=0;p<directory.length;) {
      if(directory.readUInt32LE(p)!==0x02014b50)throw Error('Invalid ZIP directory');
      const n=directory.readUInt16LE(p+28),name=directory.toString('utf8',p+46,p+46+n);
      if(entries.has(name))throw Error('Duplicate physical entry: '+name);
      entries.set(name,{name,compressedBytes:directory.readUInt32LE(p+20),bytes:directory.readUInt32LE(p+24),method:directory.readUInt16LE(p+10),offset:directory.readUInt32LE(p+42)});
      p+=46+n+directory.readUInt16LE(p+30)+directory.readUInt16LE(p+32);
    }
    if(entries.size!==end.readUInt16LE(10))throw Error('ZIP entry count mismatch');
  } catch(error){fs.closeSync(fd);throw error;}
  return {entries,close:()=>fs.closeSync(fd),read(name){
    const entry=entries.get(name);if(!entry)throw Error('Missing physical asset: '+name);
    const header=read(30,entry.offset);if(header.readUInt32LE(0)!==0x04034b50)throw Error('Invalid ZIP header');
    const packed=read(entry.compressedBytes,entry.offset+30+header.readUInt16LE(26)+header.readUInt16LE(28));
    if(entry.method!==0&&entry.method!==8)throw Error('Unsupported ZIP method');
    const bytes=entry.method===8?zlib.inflateRawSync(packed):packed;
    if(bytes.length!==entry.bytes)throw Error('ZIP size mismatch');return bytes;
  }};
}
function verifyInventory(archive,files) {
  const names=new Set(),physical=new Map();
  const safe=name=>typeof name==='string'&&name.length>0&&!name.includes('\\')&&!name.startsWith('/')&&!name.includes(':')&&name!=='cache-index.json'&&!name.split('/').some(p=>!p||p==='..'||p==='.'||p==='.lease');
  for(const file of files) {
    const stored=file.archivePath??file.name;
    if(!safe(file.name)||!safe(stored)||names.has(file.name)||!/^[a-f0-9]{64}$/.test(file.sha256)||!Number.isSafeInteger(file.bytes)||file.bytes<0)throw Error('Invalid asset inventory');
    names.add(file.name);
    const previous=physical.get(stored);
    if(previous&&(previous.bytes!==file.bytes||previous.sha256!==file.sha256))throw Error('Conflicting alias identity: '+file.name);
    physical.set(stored,file);
  }
  if(physical.size!==archive.entries.size)throw Error('Unindexed physical assets');
  for(const [stored,file] of physical){
    const bytes=archive.read(stored);
    if(bytes.length!==file.bytes||crypto.createHash('sha256').update(bytes).digest('hex')!==file.sha256)throw Error('Physical asset identity mismatch: '+stored);
  }
  return {logicalFiles:names.size,physicalFiles:physical.size};
}
module.exports={openArchive,verifyInventory};
