'use strict';
// Refresh shared scoreboard bitmaps from H3EK; retain the checked MCC layout.
// Usage: node build-native-scoreboard-screen.cjs [H3EK]
// Read-only against H3EK; tool.exe exports go to a temporary directory.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const {execFileSync} = require('node:child_process');

const ek = process.argv[2] || 'C:/Program Files (x86)/Steam/steamapps/common/H3EK';
const out = path.resolve(__dirname, '../web/slice/assets');
const layoutFile = path.join(out, 'native-scoreboard-screen.json');
const currentLayout = fs.existsSync(layoutFile) ? JSON.parse(fs.readFileSync(layoutFile, 'utf8')) : null;
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'h3-scoreboard-'));
const tool = (...args) => execFileSync(path.join(ek, 'tool.exe'), args, {cwd: ek, stdio: 'ignore'});
function exportTag(tag, ext) {
  const file = path.join(work, tag.replace(/[\\/]/g, '_') + '.xml');
  tool('export-tag-to-xml', path.join(ek, 'tags', tag + '.' + ext), file);
  return fs.readFileSync(file, 'latin1');
}
// Minimal XML element reader for tool.exe's flat export format.
function elements(xml, block) {
  const start = xml.indexOf(`<block name="${block}"`);
  if (start < 0) return [];
  let depth = 0, i = start, end = start;
  for (const m of xml.slice(start).matchAll(/<(\/?)block\b/g)) {
    depth += m[1] ? -1 : 1;
    if (!depth) { end = start + m.index; break; }
  }
  const body = xml.slice(start, end);
  return [...body.matchAll(/<element index="\d+"[^>]*>([\s\S]*?)\n {0,16}<\/element>/g)].map(m => m[1]).filter(e => !/<element /.test(e));
}
const field = (xml, name) => xml.match(new RegExp(`<field name="${name}" value="([^"]*)"`))?.[1];
const rect = s => { const [top, left, bottom, right] = s.split(',').map(Number); return {top, left, bottom, right}; };
function flags(xml) {
  const m = xml.match(/<field name="flags" value="(\d+)" type="long flags">([\s\S]*?)<\/field>/);
  return m ? m[2].split('\n').map(s => s.trim()).filter(Boolean) : [];
}
function widgets(xml, block, kind) {
  return elements(xml, block).map(e => ({
    kind, name: field(e, 'name'), bounds: rect(field(e, 'bounds 720p')), flags: flags(e),
    renderDepthBias: Number(field(e, 'render depth bias')),
    animation: field(e, 'animation collection')?.split(',')[0] || null,
    ...(kind === 'text' ? {value: field(e, 'value identifier') || null, font: field(e, 'custom font')} :
      {bitmap: field(e, 'bitmap tag')?.split(',')[0] || null, sequence: Number(field(e, 'initial sprite sequence')),
        frame: Number(field(e, 'initial_sprite frame')), blend: field(e, 'bitmap blend method')})
  }));
}
function skin(tag) {
  const xml = exportTag(tag, 'gui_skin_definition');
  return {tag, texts: widgets(xml, 'text blocks', 'text'), bitmaps: widgets(xml, 'bitmap blocks', 'bitmap')};
}

// UTF-8 English strings: the string list's data blob follows the tag header;
// English offsets index it directly (each entry is NUL-terminated).
function englishStrings(tag, names) {
  const xml = exportTag(tag, 'multilingual_unicode_string_list');
  const raw = fs.readFileSync(path.join(ek, 'tags', tag + '.multilingual_unicode_string_list'));
  const entries = elements(xml, 'string references').map(e => ({id: field(e, 'string id'), offset: Number(field(e, 'english offset'))})).filter(e => e.offset >= 0);
  // The data blob is the only base where every English offset starts a
  // NUL-terminated, non-empty string; the blob is the tag file's tail.
  const last = Math.max(...entries.map(e => e.offset));
  let base = -1;
  for (let b = raw.length - last - 1; b >= 0 && base < 0; b--) {
    if (b > 0 && raw[b - 1] !== 0) continue;
    if (entries.every(e => raw[b + e.offset] !== 0 && (e.offset === 0 || raw[b + e.offset - 1] === 0))) base = b;
  }
  if (base < 0) throw Error(`Cannot locate string data in ${tag}`);
  const result = {};
  for (const name of names) {
    const entry = entries.find(e => e.id === name);
    if (!entry) throw Error(`Missing string ${name} in ${tag}`);
    const o = base + entry.offset;
    result[name] = raw.toString('utf8', o, raw.indexOf(0, o));
  }
  return result;
}

function readTga(file) {
  const b = fs.readFileSync(file), id = b[0], w = b.readUInt16LE(12), h = b.readUInt16LE(14), bpp = b[16] / 8, topDown = !!(b[17] & 0x20);
  const rgba = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const src = 18 + id + ((topDown ? y : h - 1 - y) * w + x) * bpp, dst = (y * w + x) * 4;
    if (bpp === 1) { rgba[dst + 3] = b[src]; } // a8: D3D samples (0,0,0,a)
    else { rgba[dst] = b[src + 2]; rgba[dst + 1] = b[src + 1]; rgba[dst + 2] = b[src]; rgba[dst + 3] = bpp === 4 ? b[src + 3] : 255; }
  }
  return {width: w, height: h, rgba};
}
function png(w, h, rgba) {
  const chunk = (kind, data) => { const c = Buffer.alloc(4); c.writeUInt32BE(data.length); const k = Buffer.from(kind); const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(Buffer.concat([k, data]))); return Buffer.concat([c, k, data, crc]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w); ihdr.writeUInt32BE(h, 4); ihdr.set([8, 6, 0, 0, 0], 8);
  const rows = Buffer.concat([...Array(h)].map((_, y) => Buffer.concat([Buffer.from([0]), rgba.subarray(y * w * 4, (y + 1) * w * 4)])));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(rows, {level: 9})), chunk('IEND', Buffer.alloc(0))]);
}
function writePng(name, w, h, rgba) {
  const data = png(w, h, rgba), sha = crypto.createHash('sha256').update(data).digest('hex');
  const file = `scoreboard-${name}-${sha.slice(0, 16)}.png`;
  fs.writeFileSync(path.join(out, file), data);
  return file;
}
// Every bitmap of a group, in tag order. c_gui_bitmap_widget resolves
// sprites through tag_test 140A011A0: with no sequences the sprite frame is
// the bitmap index (out of range draws nothing); sequence groups are not
// used by these widgets, so they are rejected rather than guessed.
function bitmapGroup(tag) {
  const prefix = path.join(work, tag.replace(/[\\/]/g, '_'));
  tool('export-bitmap-tga', tag, prefix);
  const xml = exportTag(tag, 'bitmap');
  const name = tag.split('\\').at(-1);
  const sequences = Number(xml.match(/<block name="sequences" value="[^,]+,(\d+)"/)[1]);
  const count = Number(xml.match(/<block name="bitmaps" value="[^,]+,(\d+)"/)[1]);
  if (sequences) throw Error(`${tag}: sequence sprite lookup is not reproduced`);
  const formats = [...xml.matchAll(/<field name="format" value="([^"]+)"/g)].map(m => m[1]);
  const curves = [...xml.matchAll(/<field name="curve" value="([^"]+)"/g)].map(m => m[1]);
  const images = [...Array(count)].map((_, i) => readTga(path.join(work, `${path.basename(prefix)}${name}_${String(i).padStart(2, '0')}_00.tga`)));
  return {name, sequences, count, formats, curves, images};
}
// halo3.dll 1802A233C texture view: curves xRGB/sRGB request an _SRGB view,
// which exists only for x8r8g8b8/a8r8g8b8/dxt1/dxt3/dxt5; anything else is
// sampled raw (UNORM). Unknown curves (format-dependent) are rejected.
const SRGB_FORMATS = new Set(['x8r8g8b8', 'a8r8g8b8', 'dxt1', 'dxt3', 'dxt5']);
const SRGB_CURVES = new Set(['xRGB (gamma about 2.0)', 'sRGB (gamma 2.2)']);
function textureView(group, i) {
  if (group.curves[i] === 'unknown') throw Error(`${group.name} bitmap ${i}: unknown curve view is not reproduced`);
  return SRGB_CURVES.has(group.curves[i]) && SRGB_FORMATS.has(group.formats[i]) ? 'srgb' : 'unorm';
}
function bitmapSource(tag) {
  const group = bitmapGroup(tag);
  return {tag, sequences: group.sequences, images: group.images.map(({width, height, rgba}, i) =>
    ({index: i, width, height, format: group.formats[i], curve: group.curves[i], view: textureView(group, i), file: writePng(`${group.name}_${i}`, width, height, rgba)}))};
}
// "render as player emblem" bitmap widgets (render data flag 0x10) sample two
// bitmaps of the widget's own group: background = emblem byte 1 (tex0),
// foreground = emblem byte 0 (tex1); tag_test 140A01D39 / 140A011A0.
function emblemAtlas(tag) {
  const group = bitmapGroup(tag);
  if (group.images.some((_, i) => textureView(group, i) !== 'unorm')) throw Error(`${tag}: emblem masks expected to sample raw`);
  const {width, height} = group.images[0];
  if (group.images.some(i => i.width !== width || i.height !== height)) throw Error(`${tag}: emblem bitmaps differ in size`);
  const columns = 10, rows = Math.ceil(group.count / columns), w = columns * width, h = rows * height, rgba = Buffer.alloc(w * h * 4);
  group.images.forEach((image, i) => {
    const ox = (i % columns) * width, oy = Math.floor(i / columns) * height;
    for (let y = 0; y < height; y++) image.rgba.copy(rgba, ((oy + y) * w + ox) * 4, y * width * 4, (y + 1) * width * 4);
  });
  return {tag, view: 'unorm', count: group.count, width, height, columns, rows, formats: [...new Set(group.formats)], file: writePng(group.name + '_atlas', w, h, rgba)};
}

const screenXml = exportTag('ui\\halox\\scoreboard\\scoreboard', 'gui_screen_widget_definition');
// Groups: parse each top-level group element separately.
function groupBlocks(xml) {
  const blocks = [];
  const re = /<element index="(\d+)" name="\d+\. group_widget_block">/g;
  let m; const starts = [];
  while ((m = re.exec(xml))) starts.push(m.index);
  starts.push(xml.indexOf('<block name="button key(s)"'));
  for (let i = 0; i < starts.length - 1; i++) blocks.push(xml.slice(starts[i], starts[i + 1]));
  return blocks;
}
const screen = {bounds: rect(field(screenXml, 'bounds 720p')), groups: groupBlocks(screenXml).map(g => {
  const list = g.includes('list_widget_block,1') ? {
    bounds: rect(g.split('name="0. list_widget_block">')[1].match(/<field name="bounds 720p" value="([^"]+)"/)[1]),
    skin: g.match(/<field name="skin" value="([^,]+),skn3"/)[1],
    itemTops: [...g.split('<block name="items"')[1].split('</block>')[0].matchAll(/<field name="bounds 720p" value="(-?\d+),/g)].map(x => Number(x[1]))
  } : null;
  const after = list ? g.split('<field name="next indicator bitmap"')[1] : g;
  const head = g.split('<block name="list"')[0];
  return {name: field(head, 'name'), flags: flags(head), bounds: rect(field(head, 'bounds 720p')), list,
    texts: widgets(after, 'text items', 'text'), bitmaps: widgets(after, 'bitmaps', 'bitmap')};
})};

const wigl = exportTag('ui\\ui_shared_globals', 'user_interface_shared_globals_definition');
// real argb colors, in list order (tag_test 140978060 indexes them directly).
const colors = block => [...wigl.split(`<block name="${block}"`)[1].split('</block>')[0].matchAll(/<field name="color" value="([^"]+)"/g)].map(m => m[1].split(',').map(Number));
const tints = {textPlayer: colors('text player'), textTeam: colors('text team'), bitmapPlayer: colors('bitmap player'), bitmapTeam: colors('bitmap team')};

const fadeXml = exportTag('ui\\halox\\global_animations\\animations\\fade_in_250', 'gui_widget_color_animation_definition');
const fade = {tag: 'ui\\halox\\global_animations\\animations\\fade_in_250', keyframes: [...fadeXml.matchAll(/<field name="time offset" value="(\d+)"[\s\S]*?<field name="color" value="([^"]+)"/g)].map(m => ({ms: Number(m[1]), argb: m[2].split(',').map(Number)})),
  // Function data byte 0 = 2 (transition), byte 2 = 0 (linear); see export.
  functionData: field(fadeXml, 'data')};
const fadeCollections = {}, unfocusedAlpha = {};
for (const tag of ['ui\\halox\\global_animations\\animation_collections\\basic_fade', 'ui\\halox\\scoreboard\\animations\\scoreboard_text', 'ui\\halox\\global_animations\\animation_collections\\standard_list_bitmaps']) {
  const xml = exportTag(tag, 'gui_widget_animation_collection_definition');
  fadeCollections[tag] = field(xml, 'transition-to')?.split(',')[0] || null;
  // Theater opens the list without a focused item, so collections with an
  // ambient-unfocused animation hold its constant color (standard_list_bitmaps:
  // sidebar\invisible, ARGB 0 - the row hilites never show).
  const ambient = field(xml, 'ambient-unfocused')?.split(',')[0];
  if (ambient) {
    const color = field(exportTag(ambient, 'gui_widget_animation_definition'), 'color animation')?.split(',')[0];
    const keys = [...exportTag(color, 'gui_widget_color_animation_definition').matchAll(/<field name="color" value="([^"]+)"/g)].map(m => m[1].split(',').map(Number));
    if (keys.length !== 1) throw Error(`${tag}: animated ambient-unfocused color is not reproduced`);
    unfocusedAlpha[tag] = keys[0][0];
  }
}

const skins = {score: skin('ui\\halox\\scoreboard\\scoreboard'), round_score: skin('ui\\halox\\scoreboard\\scoreboard_round_score')};
const bitmapTags = new Set();
for (const g of screen.groups) for (const b of g.bitmaps) bitmapTags.add(b.bitmap);
for (const s of Object.values(skins)) for (const b of s.bitmaps) if (['base_color', 'top_hilite', 'bottom_hilite', 'team_bar', 'dead'].includes(b.name)) bitmapTags.add(b.bitmap);
const bitmaps = Object.fromEntries([...bitmapTags].map(tag => [tag, bitmapSource(tag)]));
const emblemTags = new Set(Object.values(skins).flatMap(s => s.bitmaps.filter(b => b.flags.includes('render as player emblem')).map(b => b.bitmap)));
if (emblemTags.size !== 1) throw Error('Expected one player emblem bitmap');
const emblem = emblemAtlas([...emblemTags][0]);

const strings = {
  ...englishStrings('ui\\halox\\scoreboard\\scoreboard_strings', ['score', 'round_score']),
  // Title widget 0x2AB (tag_test 14098A2F2..14098A36B): screen mode 1, or mode 2
  // without the film branch, sets string id 0x803A4 "game"; the film-matched
  // native Icebox frame (tick 7214) shows this title during film playback.
  title: englishStrings('ui\\halox\\scoreboard\\scoreboard_strings', ['game']).game,
  // tag_test 0x141101D80: place index i -> string id 218+i (mp_<n>th_place).
  places: Object.values(englishStrings('multiplayer\\global_multiplayer_messages', [...Array(16)].map((_, i) => `mp_${i + 1}${i < 3 ? ['st', 'nd', 'rd'][i] : 'th'}_place`))),
  // Team rows: 1406035D0 looks up string id "<team>" (14033C440) in the
  // multiplayer globals universal team names list (+0x2C).
  teams: Object.values(englishStrings('multiplayer\\team_names', [...Array(8)].map((_, i) => String(i))))
};

// Scoreboard pixels before any old outputs are pruned.
const recordedEmblemsFile = path.join(out, 'recorded-scoreboard-emblems.json');
const recordedEmblems = fs.existsSync(recordedEmblemsFile) ? Object.values(JSON.parse(fs.readFileSync(recordedEmblemsFile, 'utf8')).profiles).map(p => p.file) : [];
for (const f of fs.readdirSync(out)) if (/^scoreboard-.*\.png$/.test(f) && ![...Object.values(bitmaps).flatMap(b => b.images.map(i => i.file)), emblem.file, ...recordedEmblems].includes(f)) fs.rmSync(path.join(out, f));

const document = {schema: 'halo3-native-scoreboard-screen/v2', source: 'H3EK tags via tool.exe export-tag-to-xml / export-bitmap-tga',
  screen, skins, tints, fade, fadeCollections, unfocusedAlpha, bitmaps, emblem, strings,
  // user_interface_render runs inside interface_and_hud after 1408A3DA0
  // (gamma2 off), into the R8G8B8A8_UNORM_SRGB display target (tag_test
  // 1408DB3D6 -> 1408DB486); the hardware sRGB-encodes the linear output.
  output: {target: 'display', encode: 'srgb', evidence: 'tag_test 1408DB3C1-1408DB4AE; see chud-simple.mjs'},
  font: {customFont: 'body text', slot: 1, retailPoints: 16, family: 'Conduit', evidence: 'halo3.dll RVA 0x20C85F size switch; 0x20C2A6 family switch'}};
// A shared bitmap refresh must not replace MCC's film strings, fonts or bounds
// with the older tag_test screen. MCC layout changes require a map export.
const output = currentLayout?.mccSource ? {...currentLayout, bitmaps, emblem} : document;
fs.writeFileSync(layoutFile, JSON.stringify(output, null, 1) + '\n');
fs.rmSync(work, {recursive: true, force: true});
console.log(JSON.stringify({groups: screen.groups.map(g => g.name), bitmaps: Object.values(bitmaps).flatMap(b => b.images.map(i => i.file)), emblem: emblem.file, strings}));
