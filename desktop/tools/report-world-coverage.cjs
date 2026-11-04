'use strict';
// World-surface coverage scan (world materials, sky, map effects,
// weather). Reads extractor output folders (<root>/<map>/scene.json, written by
// `MCCSceneExtractor.exe <map> <root>/<map>`) and reports, per map:
//  - every extractor warning in B scope (sky, static terrain cubes, scenario map
//    effects, weather, world texture decode);
//  - every authored material whose render_method options have no renderer path,
//    decided by local-scene.js's own LocalScene.materialCoverage (the same
//    function the sky draw list uses), with sky parts judged as sky.
// Warnings from other subsystems (equipment effect parts, vehicles, HUD...)
// are listed separately and do not fail the scan.
// Usage: node report-world-coverage.cjs <scan-root> [--json <out.json>] [--markdown]
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');

const args = process.argv.slice(2);
const root = args.find(a => !a.startsWith('--') && args[args.indexOf(a) - 1] !== '--json');
if (!root) { console.error('Usage: node report-world-coverage.cjs <scan-root> [--json <out.json>] [--markdown]'); process.exit(2); }
const jsonOut = args.includes('--json') ? args[args.indexOf('--json') + 1] : null;

const source = fs.readFileSync(path.join(__dirname, '../web/local-scene.js'), 'utf8');
const context = {window: {}, console}; context.globalThis = context; vm.createContext(context);
vm.runInContext(source, context, {filename: 'local-scene.js'});
const LocalScene = context.window.HaloLocalScene, MapEffects = context.window.HaloMapEffects;
if (typeof LocalScene?.materialCoverage !== 'function' || typeof MapEffects?.particleCoverage !== 'function') throw Error('local-scene.js does not expose the coverage functions');

const scopes = [
  ['sky', /^Sky( material| mesh|:| extraction)/],
  ['terrain-cube', /static terrain environment cube(map rendering is unsupported| not exported)/],
  ['map-effect', /^Map effect (effects|scenery):/],
  ['weather', /^Weather /],
  ['world-texture', /cannot be decoded from its compressed texture data/],
];
const classify = warning => scopes.find(([, pattern]) => pattern.test(warning))?.[0] ?? null;

const maps = fs.readdirSync(root).filter(name => fs.existsSync(path.join(root, name, 'scene.json'))).sort();
const rows = maps.map(map => {
  const scene = JSON.parse(fs.readFileSync(path.join(root, map, 'scene.json'), 'utf8'));
  const sky = new Set(scene.parts.filter(p => p.sky).map(p => p.material));
  const triangles = new Map();
  for (const part of scene.parts) triangles.set(part.material, (triangles.get(part.material) || 0) + part.count / 3);
  const warnings = {scoped: [], other: []};
  for (const warning of scene.warnings) {
    const scope = classify(warning);
    if (scope) warnings.scoped.push({scope, warning}); else warnings.other.push(warning);
  }
  // environment_mapping=per_pixel draws the material's cube from the native lighting
  // query (query-object-bindings.json); a cube that exporter refused is not covered.
  const bindingsFile = path.join(root, map, 'query-object-bindings.json');
  const bindings = fs.existsSync(bindingsFile) ? new Map(JSON.parse(fs.readFileSync(bindingsFile, 'utf8')).materials.map(m => [m.tag, m])) : null;
  const cubeIssue = material => {
    const n = material.nativeParameters;
    if (n?.sourceGroup !== 'rmsh' || !n.categories?.some(c => c.name === 'environment_mapping' && c.value === 'per_pixel')) return null;
    const binding = bindings?.get(n.sourceTag), cube = binding?.textures?.find(t => t?.name === 'environment_map')?.resource;
    return cube?.file && !cube.unsupported ? null : {category: 'environment_mapping', value: 'per_pixel', reason: 'cube not exported: ' + (cube?.unsupported || binding?.environmentCubeUnsupported || (bindings ? 'no binding' : 'no native lighting query'))};
  };
  const materials = [];
  scene.materials.forEach((material, index) => {
    const issues = JSON.parse(JSON.stringify(LocalScene.materialCoverage(material, {sky: sky.has(index)})));
    const cube = sky.has(index) ? null : cubeIssue(material); if (cube) issues.push(cube);
    if (issues.length) materials.push({name: material.name, group: material.nativeParameters?.sourceGroup ?? null,
      sky: sky.has(index), triangles: Math.round(triangles.get(index) || 0), issues: issues.map(i => ({...i}))});
  });
  // Scenario map-effect and weather particles: particle.rmdf options the map-effect
  // pass does not evaluate (MapEffects.particleCoverage, from the shader template).
  const particles = [];
  for (const [kind, list] of [['particle', scene.effects?.particles || []], ['weather', scene.effects?.weather || []]])
    for (const entry of list) {
      const issues = JSON.parse(JSON.stringify(MapEffects.particleCoverage(entry)));
      if (issues.length) particles.push({kind, source: entry.source || entry.particle || null, template: entry.template ?? null, blend: entry.blend ?? null, issues});
    }
  return {map, warnings: warnings.scoped, otherWarnings: warnings.other, materials, particles,
    unsupported: warnings.scoped.length + materials.length + particles.length};
});

const optionTotals = {};
for (const row of rows) for (const material of row.materials) for (const issue of material.issues) {
  const key = (material.group || '?') + ' ' + issue.category + '=' + issue.value + (issue.partial ? ' (partial)' : '');
  const entry = optionTotals[key] ??= {materials: 0, triangles: 0, maps: new Set()};
  entry.materials++; entry.triangles += material.triangles; entry.maps.add(row.map);
}
for (const row of rows) for (const particle of row.particles) for (const issue of particle.issues) {
  const key = particle.kind + ' ' + issue.category + '=' + issue.value;
  const entry = optionTotals[key] ??= {materials: 0, triangles: 0, maps: new Set()};
  entry.materials++; entry.maps.add(row.map);
}
const scopeTotals = {};
for (const row of rows) for (const w of row.warnings) scopeTotals[w.scope] = (scopeTotals[w.scope] || 0) + 1;
const result = {
  schema: 'mcc-world-coverage-scan/v1', root: path.resolve(root), maps: rows.length,
  clean: rows.filter(r => r.unsupported === 0).map(r => r.map),
  totals: {unsupportedItems: rows.reduce((a, r) => a + r.unsupported, 0), warningScopes: scopeTotals,
    options: Object.fromEntries(Object.entries(optionTotals).sort((a, b) => b[1].triangles - a[1].triangles).map(([k, v]) => [k, {materials: v.materials, triangles: v.triangles, maps: [...v.maps]}]))},
  rows
};
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(result, null, 1));
if (args.includes('--markdown') || !jsonOut) {
  console.log(`World coverage: ${rows.length} maps, ${result.clean.length} with zero unsupported items, ${result.totals.unsupportedItems} unsupported items.`);
  console.log('Warning scopes:', JSON.stringify(scopeTotals));
  for (const row of rows) console.log(`  ${row.map.padEnd(18)} ${String(row.unsupported).padStart(4)}  (${row.warnings.length} warnings, ${row.materials.length} materials, ${row.particles.length} particle emitters; ${row.otherWarnings.length} other-subsystem warnings)`);
  console.log('Unsupported option values (materials or emitters / triangles / maps):');
  for (const [k, v] of Object.entries(result.totals.options)) console.log(`  ${k.padEnd(66)} ${String(v.materials).padStart(4)} ${String(v.triangles).padStart(9)} ${v.maps.length}`);
}
if (result.totals.unsupportedItems) process.exitCode = 1;
