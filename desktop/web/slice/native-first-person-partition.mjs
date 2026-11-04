// Native first-person mesh partition (render flags 0x100 / 0x200), retail
// halo3.dll sha256 b209d8454b12dc77e54ccd2c9924ec8d44b8619d21cf98e36ffaf601e67efb63.
//
// Model list (1802C0D20, called from 18028ADDC into 180A7AC28, count 180A7AC24,
// at most 4 entries):
//  for weapon slot 0, 1 (user + 0x30 + slot*0x11BC, state bits 0|1 set):
//   slot bit 3 -> first-person HANDS model on the unit object (slot+0x4C);
//                 slot 1 hands merge into the slot 0 hands entry
//   slot bit 2 -> first-person WEAPON model on the weapon object (slot+0x44/0x3C)
//  then the player-representation FIRST PERSON BODY (user+0x24, copied from
//  globals player representation +0x24 at 1802C4ADE) when
//   body render model +0x2C (node list checksum) and +0x30 (node count) equal
//   the unit's render model, and body +0x60 "don't draw over camera cosine
//   angle" is 0 or greater than a camera-derived value (1802C1154..1169).
// Flags (180295680, 1802959C9..A3A): every listed model's render entry gets
//  +0x58 bit 0x10; bit 0x20 is set for entries 0..count-2 and cleared for the
//  LAST entry. 1802B4180/1802B4534 (1802B4287 / 1802B4685) turn bit 0x10 into
//  part flag 0x100 when 0x20 is set, else 0x200; attachments inherit it.
// Draw (1802835D4): override_projection(squished) + mask 0x100 (1802837E2),
//  then override_projection(unsquished) + mask 0x200 (1802837F6). Transparent
//  parts become 0x804 (from 0x100 objects) or 0x1004 (1802B3A07..A1A) and are
//  drawn in the second call (dl=1) with masks 0x804 squished then 0x1004
//  unsquished (1802838E3..390B); first-person particles in that call run under
//  the squished projection (18028377C) with depth mode 1 (180283834).
// Depth writes: 1802B47D8 selects depth mode (1808AC424 != 0); 1802835D4 sets
//  1808AC424 = 1 (1802837BB) before the opaque masks, so opaque first-person
//  parts depth-test (LEQUAL, GEQUAL when reversed) without writing depth.
//  How first-person self-occlusion is then resolved is NOT traced.
export const NATIVE_FIRST_PERSON_FLAGS = Object.freeze({ squished: 0x100, unsquished: 0x200, transparentSquished: 0x804, transparentUnsquished: 0x1004 });

// H3EK source tags (objects/characters/*/mp_*/{fp_body,mp_*}.render_model and
// globals player representation). Fallback only: preview.js passes the shipped-cache
// values from first-person-body-index.json (native-first-person-body.js) once loaded.
export const H3EK_FIRST_PERSON_BODY_GATES = Object.freeze({
 mp_masterchief: Object.freeze({ body: 'objects\\characters\\masterchief\\mp_masterchief\\fp_body\\fp_body', bodyNodes: 51, bodyChecksum: 0, unitNodes: 51, unitChecksum: 0, dontDrawOverCameraCosine: 0 }),
 mp_elite: Object.freeze({ body: 'objects\\characters\\elite\\mp_elite\\fp_body\\fp_body', bodyNodes: 55, bodyChecksum: 0, unitNodes: 55, unitChecksum: 0, dontDrawOverCameraCosine: 0 })
});

// 1802C1141..1169. Returns {included, reason}; included is null when an input
// the native test needs is missing.
export function nativeFirstPersonBodyIncluded({ bodyNodes, bodyChecksum, unitNodes, unitChecksum, dontDrawOverCameraCosine, cameraValue } = {}) {
 if (![bodyNodes, bodyChecksum, unitNodes, unitChecksum, dontDrawOverCameraCosine].every(Number.isFinite)) return { included: null, reason: 'body-gate-inputs-missing' };
 if (bodyNodes !== unitNodes || bodyChecksum !== unitChecksum) return { included: false, reason: 'render-model-node-mismatch' };
 if (dontDrawOverCameraCosine === 0) return { included: true, reason: 'cosine-gate-disabled' };
 if (!Number.isFinite(cameraValue)) return { included: null, reason: 'camera-cosine-input-unresolved' };
 return dontDrawOverCameraCosine > cameraValue ? { included: true, reason: 'cosine-gate-open' } : { included: false, reason: 'cosine-gate-closed' };
}

// Ordered native list for the viewer's first-person roots. `body` describes the
// representation body entry; its root (native-first-person-body.js) is drawn when
// present, and the entry decides which entry is last either way. Unknown inclusion is reported, never guessed: the
// classification is then marked unresolved and falls back to treating every
// rendered entry as squished (the pass's previous behaviour) with the reason.
export function nativeFirstPersonModelList({ hands = null, weapons = [], body = null } = {}) {
 const entries = [];
 if (hands) entries.push({ kind: 'hands', root: hands, rendered: true });
 for (const weapon of weapons.slice(0, 2)) if (weapon) entries.push({ kind: 'weapon', root: weapon, rendered: true });
 const gate = body?.included === true || body?.included === false ? { included: body.included, reason: body.reason ?? 'caller' } : nativeFirstPersonBodyIncluded(body ?? {});
 if (gate.included === true) entries.push({ kind: 'body', root: body?.root ?? null, rendered: !!body?.root });
 const list = entries.slice(0, 4);
 const resolved = gate.included !== null;
 list.forEach((entry, index) => {
  const last = index === list.length - 1;
  entry.index = index;
  entry.flag = resolved && last ? NATIVE_FIRST_PERSON_FLAGS.unsquished : NATIVE_FIRST_PERSON_FLAGS.squished;
  entry.transparentFlag = entry.flag === NATIVE_FIRST_PERSON_FLAGS.unsquished ? NATIVE_FIRST_PERSON_FLAGS.transparentUnsquished : NATIVE_FIRST_PERSON_FLAGS.transparentSquished;
  entry.squished = entry.flag === NATIVE_FIRST_PERSON_FLAGS.squished;
 });
 return { entries: list, body: gate, resolved,
  source: resolved ? 'halo3.dll 1802C0D20/180295680/1802B4180 last-entry rule' : 'unresolved-body-gate (all rendered entries squished)' };
}
