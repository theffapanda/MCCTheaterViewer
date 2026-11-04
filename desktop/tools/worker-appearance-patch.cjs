'use strict';

// The shipped film worker is generated from sources that are not in this
// checkout. Keep the reviewed appearance changes as an exact, idempotent patch
// to that build-pinned worker until its full generator is restored.
function patchWorkerAppearance(input) {
  const eol = input.includes('\r\n') ? '\r\n' : '\n';
  let source = input.replaceAll('\r\n', '\n');
  function replaceOnce(before, after) {
    if (source.includes(after)) return;
    const first = source.indexOf(before);
    if (first < 0) {
      throw Error('Film worker appearance patch no longer matches generated source');
    }
    if (source.indexOf(before, first + before.length) >= 0)
      throw Error('Ambiguous film worker appearance patch');
    source = source.slice(0, first) + after + source.slice(first + before.length);
  }

  replaceOnce(
    "  const a={startBit:p};get('appearance.flag',1);for(let i=0;i<3;i++)get(`appearance.channel${i}`,6);get('appearance.model',1);\n  for(let i=0;i<16;i++)get(`appearance.armor${i}`,7);",
    "  const a={startBit:p,flag:get('appearance.flag',1),channels:[],model:null,armor:[],fields:[],bytes:[]};\n  for(let i=0;i<3;i++)a.channels.push(get(`appearance.channel${i}`,6));a.model=get('appearance.model',1);\n  for(let i=0;i<16;i++)a.armor.push(get(`appearance.armor${i}`,7));"
  );
  replaceOnce(
    "  for(const [i,n]of [7,7,3,6,6,6].entries())get(`appearance.field${i}`,n);\n  for(let i=0;i<22;i++)get(`appearance.byte${i}`,8);get('appearance.finalByte',8);",
    "  for(const [i,n]of [7,7,3,6,6,6].entries())a.fields.push(get(`appearance.field${i}`,n));\n  for(let i=0;i<22;i++)a.bytes.push(get(`appearance.byte${i}`,8));a.finalByte=get('appearance.finalByte',8);"
  );
  replaceOnce(
    "    const a=appearance();c.appearanceStartBit=a.startBit;c.appearanceEndBit=a.endBit;c.serviceTag=a.serviceTag;c.rawVariant=get('creation.rawVariant',32);",
    "    const a=appearance();c.appearance=a;c.appearanceStartBit=a.startBit;c.appearanceEndBit=a.endBit;c.serviceTag=a.serviceTag;c.rawVariant=get('creation.rawVariant',32);"
  );
  replaceOnce(
    "    players: [], tracks: [], records: [], events: [], roster: [], playerInputVersion:1, playerInputFrames:[], warnings: [...manifest.limitations],",
    "    players: [], tracks: [], records: [], events: [], roster: [], appearanceVersion:1, playerInputVersion:1, playerInputFrames:[], warnings: [...manifest.limitations],"
  );
  replaceOnce(
    "  function openTrack(u, r, reason) {\n    const owner = u.slot >= 0 ? identity(u.slot) : u.origin;",
    "  function appearanceState(raw,key,source,sourceBit) {\n    return raw?{key,source,sourceBit,flag:raw.flag,channels:[...raw.channels],model:raw.model,armor:[...raw.armor],fields:[...raw.fields],bytes:[...raw.bytes],finalByte:raw.finalByte}:null;\n  }\n  function openTrack(u, r, reason) {\n    const owner = u.slot >= 0 ? identity(u.slot) : u.origin;\n    const activeAppearance=u.appearance??owner.appearance;\n    const initialAppearance=appearanceState(activeAppearance,key(r,order),u.appearance?u.appearanceSource:'roster-configuration',u.appearance?u.appearanceSourceBit:owner.appearanceSourceBit);"
  );
  replaceOnce(
    "      start: key(r, order), end: null, startReason: reason, positions: [], aims: [], motion: [], vitality: [], inventory: [], attachments: [] };",
    "      start: key(r, order), end: null, startReason: reason, positions: [], aims: [], motion: [], vitality: [], inventory: [], attachments: [], appearance: initialAppearance?[initialAppearance]:[] };"
  );
  replaceOnce(
    "        const p = { slot: d.playerSlot, identifier: d.playerIdentifier, gamertag: d.gamertag, serviceTag: d.appearance.serviceTag,\n          leftGame: d.playerUpdateType === 3 ? !!d.leftGame : !!prior?.leftGame };",
    "        const p = { slot: d.playerSlot, identifier: d.playerIdentifier, gamertag: d.gamertag, serviceTag: d.appearance.serviceTag,appearance:d.appearance,appearanceSourceBit:c.sourceBit+d.appearance.startBit,\n          leftGame: d.playerUpdateType === 3 ? !!d.leftGame : !!prior?.leftGame };"
  );
  replaceOnce(
    "        for (const u of units.values()) if (u.slot === p.slot && !u.deleted && (p.leftGame || prior?.identifier !== p.identifier || prior?.gamertag !== p.gamertag)) {\n          closeTrack(u, r, 'roster-change');\n          if (p.leftGame) u.slot = -1;\n          openTrack(u, r, 'roster-change');\n        }",
    "        for (const u of units.values()) if (u.slot === p.slot && !u.deleted) {\n          if (!p.leftGame) {u.appearance=d.appearance;u.appearanceSource='roster-configuration';u.appearanceSourceBit=p.appearanceSourceBit;}\n          if (p.leftGame || prior?.identifier !== p.identifier || prior?.gamertag !== p.gamertag) {\n            closeTrack(u, r, 'roster-change');\n            if (p.leftGame) u.slot = -1;\n            openTrack(u, r, 'roster-change');\n          } else u.track.appearance.push(appearanceState(d.appearance,key(r,order),'roster-configuration',p.appearanceSourceBit));\n        }"
  );
  replaceOnce(
    "          const u = { datum: id, slot, originSlot: slot, origin: identity(slot), lifetime: `${id}@${r.update}:${order}`,\n            team, teamSource: { kind: 'unit-creation', clock: r.clock, update: r.update, sourceBit: c.sourceBit, field: 'creation.teamIndexCandidate' } };",
    "          const creationAppearance=(decoded?.creation??c.creation)?.appearance;\n          const u = { datum: id, slot, originSlot: slot, origin: identity(slot), lifetime: `${id}@${r.update}:${order}`,\n            appearance:creationAppearance??null,appearanceSource:creationAppearance?'unit-creation':null,appearanceSourceBit:creationAppearance?c.sourceBit+creationAppearance.startBit:null,\n            team, teamSource: { kind: 'unit-creation', clock: r.clock, update: r.update, sourceBit: c.sourceBit, field: 'creation.teamIndexCandidate' } };"
  );
  return source.replaceAll('\n', eol);
}

module.exports = {patchWorkerAppearance};
