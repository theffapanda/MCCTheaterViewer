'use strict';

// Rebuild a map-hashed customization table from the user's installed MCC map.
// The checked-in C# source uses the same TagTool binary pinned in assets.zip.
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {openArchive} = require('./asset-archive.cjs');

const [map, output] = process.argv.slice(2);
if (!map || !output) throw Error('Usage: node desktop/tools/export-armor-metadata.cjs MAP_FILE OUTPUT_JSON');
const root = path.resolve(__dirname, '../..');
const vendor = path.join(root, '.local-smoke', 'armor-metadata-vendor');
fs.mkdirSync(vendor, {recursive: true});
const archive = openArchive(path.join(root, 'desktop/generated/assets.zip'));
try {
  for (const name of ['TagTool.dll', 'Newtonsoft.Json.dll', 'fmod.dll'])
    fs.writeFileSync(path.join(vendor, name), archive.read('extractor/' + name));
} finally { archive.close(); }
const project = path.join(__dirname, 'armor-metadata-exporter', 'armor-metadata-exporter.csproj');
const result = spawnSync('dotnet', ['run', '--project', project, '--configuration', 'Release', '-p:VendorDir=' + vendor, '--', path.resolve(map), path.resolve(output)], {stdio: 'inherit'});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
