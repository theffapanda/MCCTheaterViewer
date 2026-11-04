'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {openArchive} = require('./asset-archive.cjs');

const [map, model, output] = process.argv.slice(2);
if (!map || !model || !output) throw Error('Usage: node desktop/tools/export-armor-meshes.cjs MAP_FILE MODEL_TAG OUTPUT_JSON');
const root = path.resolve(__dirname, '../..'), vendor = path.join(root, '.local-smoke', 'armor-mesh-vendor');
fs.mkdirSync(vendor, {recursive: true});
const archive = openArchive(path.join(root, 'desktop/generated/assets.zip'));
try {
  for (const name of ['Reclaimer.Blam.dll','Reclaimer.Core.dll','System.Drawing.Common.dll','Microsoft.Win32.SystemEvents.dll','System.Private.Windows.Core.dll','System.Private.Windows.GdiPlus.dll'])
    fs.writeFileSync(path.join(vendor, name), archive.read('extractor/' + name));
} finally { archive.close(); }
const project = path.join(__dirname, 'armor-mesh-exporter', 'armor-mesh-exporter.csproj');
const result = spawnSync('dotnet', ['run', '--project', project, '--configuration', 'Release', '-p:VendorDir=' + vendor, '--', path.resolve(map), model, path.resolve(output)], {stdio: 'inherit'});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
