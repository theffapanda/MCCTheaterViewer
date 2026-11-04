import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';

export async function digest(file) {
  const hash = crypto.createHash('sha256');
  const before = fs.statSync(file);
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  const after = fs.statSync(file);
  if (before.size !== after.size || before.mtimeMs !== after.mtimeMs)
    throw Error(`Input changed while hashing: ${file}`);
  return { path: path.resolve(file), bytes: after.size, sha256: hash.digest('hex') };
}

export function filmMap(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const header = Buffer.alloc(0x340);
    if (fs.readSync(fd, header, 0, header.length, 0) !== header.length || header.toString('ascii', 0, 4) !== '_blf')
      throw Error(`Invalid Theater film header: ${file}`);
    const map = header.toString('ascii', 0x2ec, 0x340).split('\0')[0].split(/[\\/]/).at(-1);
    if (!/^[a-zA-Z0-9_]+$/.test(map)) throw Error(`Invalid map identity: ${file}`);
    return map;
  } finally { fs.closeSync(fd); }
}

async function verify(record) {
  const actual = await digest(record.path);
  if (actual.sha256 !== record.sha256 || actual.bytes !== record.bytes)
    throw Error(`Pinned input changed: ${record.path}`);
  return actual;
}

function createOnce(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try { fs.writeFileSync(file, content, { flag: 'wx' }); }
  catch (error) {
    if (error.code !== 'EEXIST' || !fs.readFileSync(file).equals(Buffer.from(content))) throw error;
  }
}

// Copy films out of MCC's temporary cache. Replacement is always explicit;
// existing map/game hashes and unchanged film hashes are never regenerated.
export async function preserveReferences({ manifestPath, replacements = {}, reason = '' }) {
  manifestPath = path.resolve(manifestPath);
  const original = fs.readFileSync(manifestPath, 'utf8');
  const manifest = JSON.parse(original);
  if (Object.keys(replacements).length && !reason.trim()) throw Error('Replacement requires a reason');
  for (const id of Object.keys(replacements))
    if (!manifest.cases.some(c => c.id === id)) throw Error(`Unknown replacement case: ${id}`);
  for (const record of [manifest.game.buildTagFile, manifest.game.executable, manifest.game.halo3Module,
    ...manifest.cases.map(c => c.map)]) await verify(record);

  const root = path.dirname(manifestPath), changes = [];
  for (const item of manifest.cases) {
    const source = replacements[item.id] || item.film.path;
    const record = replacements[item.id] ? await digest(source) : await verify(item.film);
    const map = filmMap(source);
    if (map !== item.map.id || map !== item.film.headerMapId) throw Error(`Replacement map mismatch for ${item.id}: ${map}`);
    const target = path.join(root, 'reference-films', `${record.sha256}.mov`);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    try { fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
    await verify({ ...record, path: target });
    // A replacement changes capture identity, even if its filename looks similar.
    if (record.sha256 !== item.film.sha256) {
      changes.push({ caseId: item.id, oldFilm: item.film, newFilm: record, reason, priorCapturesReusable: false });
      item.proposedReference = { ...item.proposedReference, participant: null, graphicsSettings: null,
        fovDegrees: null, exposureState: null, status: 'capture-pending' };
    }
    item.film = { ...record, path: target, headerMapId: map, sourcePath: item.film.sourcePath || source };
  }
  const first = { executable: await digest(manifest.viewer.executable.path), assetArchive: await digest(manifest.viewer.assetArchive.path) };
  const second = { executable: await digest(manifest.viewer.executable.path), assetArchive: await digest(manifest.viewer.assetArchive.path) };
  if (JSON.stringify(first) !== JSON.stringify(second)) throw Error('Viewer package changed during verification');
  const stamp = new Date().toISOString();
  const previousSha256 = crypto.createHash('sha256').update(original).digest('hex');
  const snapshot = path.join(root, 'manifest-history', `${previousSha256}.json`);
  createOnce(snapshot, original);
  manifest.viewer = { ...second, refreshedAtUtc: stamp };
  manifest.referenceRevision = (manifest.referenceRevision || 1) + 1;
  manifest.revisionHistory = [...(manifest.revisionHistory || []), {
    revision: manifest.referenceRevision, atUtc: stamp, previousManifestSha256: previousSha256,
    previousManifestPath: snapshot, reason: reason || 'Preserve pinned films outside MCC temporary storage', changes
  }];
  // Detect concurrent edits before replacing the active manifest.
  if (fs.readFileSync(manifestPath, 'utf8') !== original) throw Error('Manifest changed concurrently; retry from the current revision');
  const temp = `${manifestPath}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
  fs.renameSync(temp, manifestPath);
  return { manifestPath, revision: manifest.referenceRevision, previousManifest: snapshot,
    replacements: changes.map(c => c.caseId), films: manifest.cases.map(c => ({ id: c.id, ...c.film })), viewer: manifest.viewer };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = process.argv.slice(2), replacements = {};
  let manifestPath, reason = '';
  for (let i = 0; i < args.length; i += 2) {
    if (!args[i + 1]) throw Error(`Missing value for ${args[i]}`);
    if (args[i] === '--manifest') manifestPath = args[i + 1];
    else if (args[i] === '--reason') reason = args[i + 1];
    else if (args[i] === '--replace') {
      const index = args[i + 1].indexOf('=');
      if (index < 1) throw Error('Use --replace case-id=film-path');
      replacements[args[i + 1].slice(0, index)] = args[i + 1].slice(index + 1);
    } else throw Error(`Unknown option ${args[i]}`);
  }
  if (!manifestPath) throw Error('--manifest is required');
  console.log(JSON.stringify(await preserveReferences({ manifestPath, replacements, reason }), null, 2));
}
