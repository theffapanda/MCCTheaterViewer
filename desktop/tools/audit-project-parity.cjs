'use strict';
// Read-only package/source audit. --strict makes source drift a failure.
// --full additionally hashes every payload and the complete archive.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const {openArchive, verifyInventory} = require('./asset-archive.cjs');
const {verifyDesktopContract} = require('./desktop-asset-contract.cjs');
const {webDependencies} = require('./web-dependencies.cjs');
const {retiredWebAssets} = require('./retired-web-assets.cjs');
const root = path.resolve(__dirname, '../..');
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
function localCode(directory, prefix = '') {
  const files = new Map();
  for (const entry of fs.readdirSync(directory, {withFileTypes: true})) {
    const name = prefix + entry.name, file = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) for (const row of localCode(file, name + '/')) files.set(...row);
    else if (/\.(?:m?js|html|css)$/.test(name)) files.set(name, fs.readFileSync(file));
  }
  return files;
}
async function audit({generated = path.join(root, 'desktop/generated'), full = false} = {}) {
  const manifest = JSON.parse(fs.readFileSync(path.join(generated, 'assets-manifest.json')));
  const archiveFile = path.join(generated, 'assets.zip'), archive = openArchive(archiveFile);
  try {
    const report = {schema: 'mcc-project-parity/v1', scope: 'Package integrity, literal dependencies and local source identity; not native visual parity.',
      archiveSha256: manifest.archiveSha256, packagedCode: 0, localCode: 0, sourceDrift: [], localOnly: [], archiveOnly: [],
      missingDependencies: [], retiredPresent: [], unreferencedCandidates: [], errors: []};
    const packed = new Map(), inventory = new Map(manifest.files.map(file => [file.name, file]));
    for (const file of manifest.files) if (/\.(?:m?js|html|css)$/.test(file.name)) packed.set(file.name, archive.read(file.archivePath ?? file.name));
    const local = localCode(path.join(root, 'desktop/web'));
    report.packagedCode = packed.size; report.localCode = local.size;
    for (const [name, bytes] of local) {
      if (!packed.has(name)) report.localOnly.push(name);
      else if (!bytes.equals(packed.get(name))) report.sourceDrift.push({name, sourceSha256: sha(bytes), packagedSha256: sha(packed.get(name))});
    }
    report.archiveOnly = [...packed.keys()].filter(name => !local.has(name));
    const effective = new Map([...packed, ...local]);
    for (const [scope, corpus] of [['package', packed], ['working-tree', effective]]) {
      for (const [name, bytes] of corpus) for (const dependency of webDependencies(name, bytes.toString('utf8'))) {
        if (!inventory.has(dependency) && !(scope === 'working-tree' && local.has(dependency))) report.missingDependencies.push({scope, name, dependency});
      }
    }
    report.retiredPresent = retiredWebAssets.filter(name => inventory.has(name) || local.has(name));
    // Conservative textual candidates only; callers must inspect dynamic loads,
    // host entry points and global APIs before deleting anything on this list.
    const texts = [...effective].map(([name, bytes]) => [name, bytes.toString('utf8')]);
    report.unreferencedCandidates = texts.filter(([name]) => /\.m?js$/.test(name) && !/three\.(?:module|core)\.js$/.test(name)
      && !texts.some(([other, text]) => other !== name && text.includes(path.posix.basename(name)))).map(([name]) => name);
    try { report.contract = verifyDesktopContract(archive, manifest); } catch (error) { report.errors.push(error.message); }
    if (full) {
      try {
        report.inventory = verifyInventory(archive, manifest.files);
        const hash = crypto.createHash('sha256');
        for await (const chunk of fs.createReadStream(archiveFile)) hash.update(chunk);
        if (hash.digest('hex') !== manifest.archiveSha256 || fs.statSync(archiveFile).size !== manifest.archiveBytes) throw Error('Archive identity differs from manifest');
      } catch (error) { report.errors.push(error.message); }
    }
    return report;
  } finally { archive.close(); }
}
module.exports = {audit};
if (require.main === module) audit({full: process.argv.includes('--full')}).then(report => {
  console.log(JSON.stringify(report, null, 2));
  if (report.errors.length || report.missingDependencies.length || report.retiredPresent.length || (process.argv.includes('--strict') && report.sourceDrift.length)) process.exitCode = 1;
}).catch(error => { console.error(error); process.exitCode = 1; });
