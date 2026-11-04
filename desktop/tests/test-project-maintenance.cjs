'use strict';
const assert = require('node:assert/strict');
const {webDependencies} = require('../tools/web-dependencies.cjs');
const {verifyDesktopContract, required} = require('../tools/desktop-asset-contract.cjs');
const {retiredWebAssets} = require('../tools/retired-web-assets.cjs');

assert.deepEqual(webDependencies('slice/main.js', `
 import {x} from './x.js?v=3'; import './side-effect.js';
 import('../lazy.mjs#v'); new Worker('./worker.js');
 new URL('./other-worker.js', import.meta.url);
 new URL('https://example.com/external.js'); new URL('assets/image.png', import.meta.url);
`), ['slice/x.js', 'slice/side-effect.js', 'lazy.mjs', 'slice/worker.js', 'slice/other-worker.js']);
assert.deepEqual(webDependencies('slice/embed.html', `
 <script type="module" src="./main.js?v=3"></script><link rel="stylesheet" href="../main.css">
 <iframe src="/index.html"></iframe><script src="https://example.com/external.js"></script>
 <link href="//example.com/external.css"><a href="missing.html">Not loaded</a>
 <script type="module">import './inline.js';</script>
`), ['slice/main.js', 'main.css', 'index.html', 'slice/inline.js']);

const sources = new Map(required.map(name => [name, '']));
sources.set('local-bitmaps/index.json', JSON.stringify({schema: 'mcc-local-bitmaps/v1', assets: {}, maps: {}}));
const archive = {read: name => Buffer.from(sources.get(name) ?? '')};
const manifest = () => ({files: [...sources.keys()].map(name => ({name})), localBitmapCount: 0});
assert.equal(verifyDesktopContract(archive, manifest()).requiredResources, required.length);
for (const [name, source, dependency] of [
  ['index.html', '<script src="missing-page.js"></script>', 'missing-page.js'],
  ['index.html', '<script type="module">import "./missing-inline.js";</script>', 'missing-inline.js'],
  ['module.js', "import './missing-import.js';", 'missing-import.js'],
  ['module.js', "new Worker('./missing-worker.js');", 'missing-worker.js'],
]) {
  const previous = sources.get(name); sources.set(name, source);
  assert.throws(() => verifyDesktopContract(archive, manifest()), error => error.message.includes(dependency));
  if (previous === undefined) sources.delete(name); else sources.set(name, previous);
}
for (const name of retiredWebAssets) {
  sources.set(name, '');
  assert.throws(() => verifyDesktopContract(archive, manifest()), /Retired desktop asset still packaged/);
  sources.delete(name);
}
console.log('Packaging contracts: pages, imports, workers, URL resolution and retired assets pass.');
