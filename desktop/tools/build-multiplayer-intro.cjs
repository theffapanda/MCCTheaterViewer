'use strict';

// Generate the multiplayer round-start intro CHUD from installed H3EK tags.
//   node desktop/tools/build-multiplayer-intro.cjs [H3EK root]
// Writes web/slice/assets/multiplayer-intro.json and hud-<bitmap>-native.png.
//
// Native selection (halo3_tag_test.exe):
// - chud_game_engine_state bit 11 "round start period" is set from
//   game-engine HUD state +0x6E (14094DE87), which 1403748A4 writes as
//   round_time < 5 * ticks_per_second (140377EB0 vs 14036EF50(5)).
// - multi ffa/team: 14094D9A9 starts with 4; 14094DAC2 uses 8 when the
//   game-engine teams flag (14042BDF0) is set. The engine bit comes from the
//   12-entry jump table at 14094DAEA, whose order matches the
//   multiplayer_globals intro-message fields below.
// - game team "doesn't apply" (4): 14094DBE7 when 1403C1190 returns true;
//   special (8) comes first from HUD flags bit 3, written only by the
//   single-player-target engines at 1407DD333 and 1407E5B68.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const {execFileSync} = require('node:child_process');

const ek = path.resolve(process.argv[2] || 'C:/Program Files (x86)/Steam/steamapps/common/H3EK');
const tags = path.join(ek, 'tags');
const webAssets = path.resolve(__dirname, '../web/slice/assets');
const work = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'mp-intro-'));

function exportXml(tag) {
  const out = path.join(work, tag.replace(/[\\/.]/g, '_') + '.xml');
  execFileSync(path.join(ek, 'tool.exe'), ['export-tag-to-xml', path.join(tags, tag), out], {cwd: ek, stdio: 'ignore'});
  return parseTag(fs.readFileSync(out, 'latin1'));
}

// H3EK XML: <tag>/<block>/<element> nest; <field> may carry flag text.
// Structs are flattened, so names can repeat; `order` keeps every field.
function parseTag(xml) {
  const root = {fields: {}, order: [], blocks: {}}, stack = [root];
  const re = /<(\/?)(tag|block|element|field)\b([^>]*?)(\/?)>/g;
  const attr = (s, n) => (new RegExp('\\b' + n + '="([^"]*)"').exec(s) || [])[1];
  let m;
  while ((m = re.exec(xml))) {
    const [, close, kind, attrs, self] = m, top = stack.at(-1);
    if (kind === 'field') {
      if (!close) { const name = attr(attrs, 'name'), value = attr(attrs, 'value'); top.fields[name] ??= value; top.order.push([name, value]); }
      continue;
    }
    if (kind === 'tag') continue;
    if (close) { stack.pop(); continue; }
    if (kind === 'block') { const list = []; top.blocks[attr(attrs, 'name')] = list; stack.push({list}); }
    else { const element = {name: attr(attrs, 'name'), fields: {}, order: [], blocks: {}}; top.list.push(element); stack.push(element); }
    if (self) stack.pop();
  }
  return root;
}

const argb = v => { const n = Number(v) >>> 0; return [n >> 16 & 255, n >> 8 & 255, n & 255]; };
const point = v => v.split(',').map(Number);
const tagPath = ref => ref && !ref.startsWith(',') ? ref.split(',')[0] : null;

// multilingual_unicode_string_list: English offsets index the UTF-8 blob,
// which the XML export omits. Locate it by requiring a NUL before every
// offset, then read the strings directly from the tag file.
function englishStrings(tag) {
  const list = exportXml(tag).blocks['string references'], bytes = fs.readFileSync(path.join(tags, tag));
  const offsets = list.map(s => Number(s.fields['english offset'])).filter(o => o > 0);
  const limit = Math.max(...offsets);
  for (let start = 0; start + limit < bytes.length; start++) {
    if (!offsets.every(o => bytes[start + o - 1] === 0)) continue;
    const read = o => { let e = start + o; while (bytes[e]) e++; return bytes.subarray(start + o, e).toString('utf8'); };
    return new Map(list.map(s => [s.fields['string id'], read(Number(s.fields['english offset']))]));
  }
  throw Error('String data not found: ' + tag);
}

function crc32(bytes) {
  let crc = -1;
  for (const byte of bytes) { crc ^= byte; for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0); }
  return (crc ^ -1) >>> 0;
}
// H3EK export-bitmap-tga writes 32-bit uncompressed TGA. Keep every channel:
// the CHUD simple shader reads G/B/A, not the packed RGB.
// crop: the declared tag size. DXT exports are padded to whole 4x4 blocks
// (divider: 2x24 dxt5 exports 4x24); the texture itself is the declared size,
// so the padding texels are never sampled and are dropped here.
function tgaToPng(file, crop) {
  const b = fs.readFileSync(file), id = b[0], stored = b.readUInt16LE(12), storedHeight = b.readUInt16LE(14);
  if (b[2] !== 2 || b[16] !== 32) throw Error('Unsupported TGA: ' + file);
  const width = crop?.width ?? stored, height = crop?.height ?? storedHeight;
  const block = n => Math.ceil(n / 4) * 4;
  if (crop && !(stored === width && storedHeight === height) && !(/^dxt/.test(crop.format) && stored === block(width) && storedHeight === block(height))) throw Error('Bitmap size mismatch: ' + file);
  const rowOf = y => (b[17] & 0x20) ? y : storedHeight - 1 - y;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const s = 18 + id + (rowOf(y) * stored + x) * 4, d = y * (width * 4 + 1) + 1 + x * 4;
    raw[d] = b[s + 2]; raw[d + 1] = b[s + 1]; raw[d + 2] = b[s]; raw[d + 3] = b[s + 3];
  }
  const chunk = (type, data) => { const t = Buffer.from(type, 'ascii'), len = Buffer.alloc(4), crc = Buffer.alloc(4); len.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(Buffer.concat([t, data]))); return Buffer.concat([len, t, data, crc]); };
  const header = Buffer.alloc(13); header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 6;
  return {width, height, png: Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])};
}

const bitmaps = {};
function bitmap(ref) {
  const tag = tagPath(ref), name = tag.split('\\').at(-1);
  if (bitmaps[name]) { if (bitmaps[name].tag !== tag) throw Error('Bitmap name collision: ' + tag); return name; }
  const definition = exportXml(tag + '.bitmap'), prefix = path.join(work, name);
  execFileSync(path.join(ek, 'tool.exe'), ['export-bitmap-tga', tag, prefix], {cwd: ek, stdio: 'ignore'});
  const tga = fs.readdirSync(work).filter(f => f.startsWith(name + name + '_') && f.endsWith('.tga'));
  if (tga.length !== 1) throw Error('Expected one exported image for ' + tag);
  const data = definition.blocks.bitmaps?.[0]?.fields;
  if (!data || definition.blocks.bitmaps.length !== 1) throw Error('Expected one bitmap: ' + tag);
  const image = tgaToPng(path.join(work, tga[0]), {width: Number(data.width), height: Number(data.height), format: data.format});
  const file = 'hud-' + name + '-native.png';
  fs.writeFileSync(path.join(webAssets, file), image.png);
  // Atlas rects include the authored sprite spacing, which CHUD excludes
  // from quad geometry (see native-scoreboard.json sprite.spacing).
  bitmaps[name] = {tag, file, width: image.width, height: image.height, spriteSpacing: Number(definition.fields['sprite spacing']),
    sequences: (definition.blocks.sequences || []).map(s => {
      if (!s.blocks.sprites?.length) return null;
      if (s.blocks.sprites.length > 1) throw Error('Multi-sprite sequence unsupported: ' + tag);
      const f = s.blocks.sprites[0].fields;
      return {left: +f.left, right: +f.right, top: +f.top, bottom: +f.bottom};
    })};
  return name;
}

// A CHUD animation is representable only when every block other than the
// texture transform is empty and its keyframes hold one constant transform.
function textureAnimation(tag) {
  const a = exportXml(tag + '.chud_animation_definition');
  for (const [name, list] of Object.entries(a.blocks)) if (name !== 'texture' && list.length) throw Error('Unsupported CHUD animation block ' + name + ': ' + tag);
  const frames = a.blocks.texture.flatMap(t => t.blocks.keyframes);
  const key = f => f.fields['texture scale'] + '|' + f.fields['texture offset'];
  if (!frames.length || new Set(frames.map(key)).size !== 1) throw Error('Animated CHUD texture transform unsupported: ' + tag);
  return {tag, scale: point(frames[0].fields['texture scale']), offset: point(frames[0].fields['texture offset'])};
}

const stateWords = ['game state', 'skin state', 'sandbox state', 'game team', 'window state', 'game engine state', 'misc state', 'hindsight state',
  'unit impulse state', 'unit zoom state', 'unit armed state', 'unit misc state', 'weapon impulse state', 'weapon armed state',
  'weapon crosshair state', 'weapon misc state', 'non weapon flash', 'weapon flash', 'hidden state'];
// Native widget state test 140956370 (14095648C..1409565FD): every nonzero
// word must intersect the current word (test current, mask; any bit), and
// all words must pass. The runtime evaluates these three words.
const evaluated = {'game state': 'gameState', 'game team': 'gameTeam', 'game engine state': 'gameEngineState'};
// Weapon words (struct +1E/+20/+22) are tested only when the CHUD slot has a
// weapon (1409565AF: rdx = slot entry, null for weapon index -1). The intro
// message slot is +3B0/+3B4 (14094DA8E: tag = engine vfunc +0x260, weapon
// index -1), so these words never affect the intro and are kept for reference.
const skippedWeaponWords = {'weapon armed state': 'weaponArmedState', 'weapon crosshair state': 'weaponCrosshairState', 'weapon misc state': 'weaponMiscState'};
function state(base, where) {
  const list = base.blocks['state data'];
  if (list.length > 1) throw Error('Multiple CHUD state elements unsupported: ' + where);
  const out = {};
  for (const word of stateWords) {
    const value = Number(list[0]?.fields[word] ?? 0);
    if (!value) continue;
    if (skippedWeaponWords[word]) { (out.skippedWeaponState ??= {})[skippedWeaponWords[word]] = value; continue; }
    if (!evaluated[word]) throw Error('Unevaluated CHUD state ' + word + ': ' + where);
    out[evaluated[word]] = value;
  }
  return out;
}
function placement(base, where) {
  const list = base.blocks['placement data'];
  if (list.length !== 1) throw Error('Expected one placement: ' + where);
  const f = list[0].fields;
  return {anchor: f['anchor type'], flags: Number(f['anchor flags']), origin: point(f['widget origin']), offset: point(f['origin offset']), scale: point(f['widget scale']).map(s => s || 1)};
}
function render(base, where) {
  const list = base.blocks['render data'];
  if (list.length !== 1) throw Error('Expected one render block: ' + where);
  const f = list[0].fields;
  return {shader: f['shader type'], outputs: ['A', 'B', 'C'].map(c => f['color output ' + c]),
    custom: Object.fromEntries(['A', 'B', 'C', 'D'].map(c => [c, argb(f['custom color ' + c])]))};
}
// Only the "active" phase is drawn; any other phase animation is rejected.
function animation(base, where) {
  const list = base.blocks['animation data'];
  if (list.length > 1) throw Error('Multiple CHUD animations unsupported: ' + where);
  if (!list.length) return null;
  const phases = {};
  let phase = null;
  for (const [name, value] of list[0].order) {
    if (['initializing', 'active', 'flashing', 'readying', 'unreadying', 'impulse'].includes(name)) phase = name;
    else if (name === 'animation') phases[phase] = tagPath(value);
  }
  for (const [name, tag] of Object.entries(phases)) if (tag && name !== 'active') throw Error('Unsupported CHUD animation phase ' + name + ': ' + where);
  return phases.active ? textureAnimation(phases.active) : null;
}

const strings = englishStrings('ui\\hud\\hud_messages.multilingual_unicode_string_list');
// Skin 0 "default" is the source the scoreboard highlight already uses.
const globals = exportXml('ui\\chud\\globals.chud_globals_definition').blocks.skins[0].fields;
const mp = exportXml('multiplayer\\multiplayer_globals.multiplayer_globals');
const universal = mp.blocks.runtime?.[0]?.fields ?? {};
// Field order is the native engine enum (14094DAEA, 1403C1190).
const intro = {1: 'ctf intro message', 2: 'slayerintro message', 3: 'oddball intro message', 4: 'king intro message', 5: 'sandbox intro message',
  6: 'vip intro message', 7: 'juggernaut intro message', 8: 'territories intro message', 9: 'assault intro message', 10: 'infection intro message',
  12: 'gun game intro message'};

const engines = {};
for (const [engineType, field] of Object.entries(intro)) {
  const tag = tagPath(universal[field]);
  if (!tag) { engines[engineType] = {field, tag: null}; continue; }
  const chud = exportXml(tag + '.chud_definition');
  try { engines[engineType] = {field, tag, collections: chud.blocks['widget collections'].map(c => {
    const where = tag + '/' + c.fields['artist name'];
    const widget = (w, kind) => {
      const at = where + '/' + w.fields['artist name'];
      const out = {name: w.fields['artist name'], state: state(w, at), placement: placement(w, at), render: render(w, at), texture: animation(w, at)};
      if (kind === 'bitmap') return {...out, flags: Number(w.fields.flags), bitmap: bitmap(w.fields.bitmap), sequence: Number(w.fields['sequence index'])};
      const text = strings.get(w.fields['input string']);
      if (text === undefined) throw Error('Missing string ' + w.fields['input string'] + ': ' + at);
      return {...out, font: w.fields['font type'], stringId: w.fields['input string'], text};
    };
    return {name: c.fields['artist name'], sortLayer: c.fields['sort layer'], state: state(c, where), placement: placement(c, where),
      bitmaps: c.blocks['bitmap widgets'].map(w => widget(w, 'bitmap')), texts: c.blocks['text widgets'].map(w => widget(w, 'text'))};
  })}; } catch (error) { engines[engineType] = {field, tag, unsupported: error.message}; }
}

const colors = {'primary background': argb(globals['primary background']), 'secondary background': argb(globals['secondary background']),
  highlight: argb(globals['highlight background']), flash: argb(globals['flash background'])};
const result = {schema: 'halo3-multiplayer-intro/v1',
  source: {multiplayerGlobals: 'multiplayer\\multiplayer_globals', chudGlobals: 'ui\\chud\\globals', strings: 'ui\\hud\\hud_messages', language: 'english'},
  roundStartPeriod: {seconds: 5, native: 'H3EK 1403748A4: round_time < 14036EF50(5); chud game engine state bit 0x800 at 14094DF61'},
  colors, bitmaps, engines};
fs.writeFileSync(path.join(webAssets, 'multiplayer-intro.json'), JSON.stringify(result, null, 1) + '\n');
fs.rmSync(work, {recursive: true, force: true});
console.log('Wrote multiplayer intro CHUD for engines ' + Object.entries(engines).filter(([, e]) => e.tag).map(([t]) => t).join(', '));
