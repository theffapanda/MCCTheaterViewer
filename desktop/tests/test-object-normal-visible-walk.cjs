'use strict';
// Exercise the actual normal-pass selection code against its previous full walk.
// Compare what Three can render, and verify visibility is restored after the pass.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../web/slice/native-object-lighting.js'), 'utf8');
const end = source.indexOf('const target=this.normalPassTarget');
const start = source.lastIndexOf('const fpRoots=this.lastForegroundRoots', end);
assert(start >= 0 && end > start, 'normal-pass selection boundaries exist');
const select = new Function('scene', 'window', source.slice(start, end) + ';return {hidden,kept};');
function legacy(scene, entries, roots) {
  const hidden = [], kept = [];
  const opaque = material => {
    const entry = entries.get(material);
    return !!entry && material.visible !== false && !material.transparent && material.depthWrite !== false &&
      material.colorWrite !== false && (!entry.blendMode || entry.blendMode === 'opaque') && !entry.sourceDecal;
  };
  scene.traverse(node => {
    if (node === scene || node.visible === false) return;
    if (roots.has(node)) { hidden.push(node); node.visible = false; return; }
    if (!node.isMesh && !node.isPoints && !node.isLine && !node.isSprite) return;
    const list = Array.isArray(node.material) ? node.material : [node.material];
    if (node.isMesh && !node.isInstancedMesh && list.length && list.every(opaque)) kept.push(node);
    else { hidden.push(node); node.visible = false; }
  });
  return {hidden, kept};
}
class Node {
  constructor(id) { this.id = id; this.visible = true; this.children = []; }
  traverse(visit) { visit(this); for (const child of this.children) child.traverse(visit); }
  traverseVisible(visit) { if (!this.visible) return; visit(this); for (const child of this.children) child.traverseVisible(visit); }
}
let seed = 7321;
function random(max) { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % max; }
let cases = 0;
for (let sample = 0; sample < 128; sample++) {
  const scene = new Node(0), nodes = [scene], roots = new Set(), entries = new Map();
  const materials = Array.from({length: 8}, (_, i) => {
    const material = {visible: i !== 1, transparent: i === 2, depthWrite: i !== 3, colorWrite: i !== 4};
    if (i !== 7) entries.set(material, {blendMode: i === 5 ? 'additive' : 'opaque', sourceDecal: i === 6});
    return material;
  });
  for (let i = 1; i <= 160; i++) {
    const node = new Node(i), kind = random(6);
    node.visible = random(5) !== 0;
    node.isMesh = kind < 2; node.isInstancedMesh = kind === 1;
    node.isPoints = kind === 2; node.isLine = kind === 3; node.isSprite = kind === 4;
    node.material = random(3) ? materials[random(materials.length)] : Array.from({length: random(3)}, () => materials[random(materials.length)]);
    nodes[random(nodes.length)].children.push(node); nodes.push(node);
    if (random(19) === 0) roots.add(node);
  }
  const initial = nodes.map(node => node.visible);
  function evaluate(run) {
    const result = run(), kept = new Set(result.kept), submitted = [];
    scene.traverseVisible(node => { if (kept.has(node)) submitted.push(node.id); });
    // The real pass restores each selected hidden node to true in its finally block.
    for (const node of result.hidden) node.visible = true;
    assert.deepEqual(nodes.map(node => node.visible), initial, 'pass preserves original visibility');
    return submitted;
  }
  const expected = evaluate(() => legacy(scene, entries, roots));
  for (const enabled of [true, false]) {
    const actual = evaluate(() => select.call({entries, lastForegroundRoots: roots}, scene, {HaloPrototype: {objectNormalsVisibleWalk: enabled}}));
    assert.deepEqual(actual, expected, `same submitted objects: sample=${sample}, optimized=${enabled}`);
    cases++;
  }
}
console.log(JSON.stringify({ok: true, cases, checks: ['visible submitted-object identity/order', 'visibility restoration', 'hidden ancestors', 'foreground roots', 'mixed material arrays', 'non-mesh and instanced objects']}));
