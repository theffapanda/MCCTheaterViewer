// Validate the exact archive at build time, never by reading 1.3 GB at startup.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
(async () => {
  const sourceArchive = path.resolve(process.argv[2]);
  const manifest = JSON.parse(fs.readFileSync(path.join(path.dirname(sourceArchive), 'assets-manifest.json'), 'utf8'));
  const archive = process.argv[4] ? path.resolve(process.argv[4]) : sourceArchive;
  if(archive!==sourceArchive){fs.mkdirSync(path.dirname(archive),{recursive:true});fs.copyFileSync(sourceArchive,archive);}
  const hash = crypto.createHash('sha256');
  for await (const bytes of fs.createReadStream(archive)) hash.update(bytes);
  if (hash.digest('hex') !== manifest.archiveSha256 || fs.statSync(archive).size !== manifest.archiveBytes)
    throw Error('Asset inventory does not match archive; regenerate assets before building.');
  const {openArchive,verifyInventory}=require('./asset-archive.cjs'),packed=openArchive(archive);
  try{verifyInventory(packed,manifest.files);require('./desktop-asset-contract.cjs').verifyDesktopContract(packed,manifest);}finally{packed.close();}
  fs.mkdirSync(path.dirname(path.resolve(process.argv[3])),{recursive:true});
  fs.writeFileSync(process.argv[3], JSON.stringify({archiveSha256:manifest.archiveSha256, files:manifest.files}));
})().catch(error => { console.error(error.message); process.exitCode = 1; });
