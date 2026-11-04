'use strict';

// The packaged worker's blast-range table (references/combat-map-profiles.json)
// covers frag and plasma only. Merge the spike (claymore) rows that
// build-effects-blast-profiles.cjs reads from the same installed-map source:
// proj+0x158 detonation damage -> jpt! radius bounds. Firebomb has no detonation
// damage on any map (its burn is a jpt! part of the child projectiles' loop
// effects), so it contributes no blast row. Rows keep the packaged schema, so
// explosion() applies its existing event-4 gate (flags bit0 set, bit1 clear,
// unsaturated map-space position) unchanged.
const fs = require('node:fs');
const path = require('node:path');

const MARK = '/* effects-blast-profiles v1 */';

function spikeRows() {
  const data = JSON.parse(fs.readFileSync(path.join(__dirname, 'effects-blast-profiles.json'), 'utf8'));
  if (data.version !== 1) throw Error('Unsupported effects-blast-profiles version');
  const rows = {};
  for (const [hash, map] of Object.entries(data.maps)) {
    if (!/^[a-f0-9]{64}$/.test(hash)) throw Error('Invalid map hash in effects-blast-profiles');
    const grenades = {};
    for (const [tag, g] of Object.entries(map.grenades || {})) {
      if (g.kind !== 'claymore' || !(g.radius > 0)) throw Error('Unexpected blast row ' + hash + ':' + tag);
      grenades[tag] = { kind: g.kind, name: g.name, damageTagIndex: g.damageTagIndex, damageName: g.damageName, innerRadius: g.innerRadius, radius: g.radius, sourceOffset: g.sourceOffset };
    }
    if (Object.keys(grenades).length) rows[hash] = grenades;
  }
  return rows;
}

function patchWorkerBlastProfiles(input) {
  const eol = input.includes('\r\n') ? '\r\n' : '\n';
  let source = input.replaceAll('\r\n', '\n');
  if (source.includes(MARK)) return source.replaceAll('\n', eol);
  const before = 'function blastProfile(map){return profiles.maps[map.sha256]||null;}';
  const first = source.indexOf(before);
  if (first < 0 || source.indexOf(before, first + before.length) >= 0)
    throw Error('Film worker blast-profile patch no longer matches generated source');
  const after = MARK + 'const effectsBlastRows=' + JSON.stringify(spikeRows()) + ';\n'
    + 'function blastProfile(map){const p=profiles.maps[map.sha256]||null,x=effectsBlastRows[map.sha256];if(!p||!x)return p;return {...p,grenades:{...p.grenades,...x}};}';
  source = source.slice(0, first) + after + source.slice(first + before.length);
  return source.replaceAll('\n', eol);
}

module.exports = { patchWorkerBlastProfiles };
