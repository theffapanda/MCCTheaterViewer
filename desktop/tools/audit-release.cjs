'use strict';
// Read-only inventory of repository candidates, local inputs and release downloads.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const {spawnSync} = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const policy = JSON.parse(fs.readFileSync(path.join(root, 'desktop/release.json')));
function git(args, input) {
  const result = spawnSync('git', args, {cwd: root, input, encoding: 'utf8', windowsHide: true, maxBuffer: 16 << 20});
  if (result.error || ![0, 1].includes(result.status)) throw Error(result.error?.message || result.stderr);
  return result.stdout.split('\0').filter(Boolean);
}
const tracked = git(['ls-files', '-z']);
const untracked = git(['ls-files', '--others', '--exclude-standard', '-z']);
const ignoredTracked = git(['check-ignore', '--no-index', '--stdin', '-z'], tracked.join('\0') + '\0');
const stagedOnly = process.argv.includes('--staged');
const unstaged = git(['diff', '--name-only', '-z']);
const candidates = [...new Set(stagedOnly ? tracked : [...tracked, ...untracked])].sort();
const errors = [], exists = name => fs.existsSync(path.join(root, name));
if (stagedOnly && untracked.length) errors.push(`${untracked.length} repository candidates are still untracked; review and stage or ignore them before committing.`);
if (stagedOnly && unstaged.length) errors.push(`${unstaged.length} tracked files differ from the index; checks on working files would not verify the staged snapshot.`);
const missingTracked = tracked.filter(name => !exists(name));
if (ignoredTracked.length) errors.push(`${ignoredTracked.length} ignored paths remain in the index; .gitignore cannot prevent those from being pushed.`);
if (missingTracked.length) errors.push(`${missingTracked.length} deleted local paths still exist in the index; stage their deletions.`);
const repositoryFiles = candidates.filter(exists);
function fileHash(name) {
  const fd = fs.openSync(path.join(root, name), 'r'), buffer = Buffer.alloc(1 << 20), hash = crypto.createHash('sha256');
  try { let count; while ((count = fs.readSync(fd, buffer, 0, buffer.length, null))) hash.update(buffer.subarray(0, count)); }
  finally { fs.closeSync(fd); }
  return hash.digest('hex');
}
const releaseIndexDrift = [];
for (const name of repositoryFiles) {
  if (policy.localOnlyRoots.some(prefix => name.startsWith(prefix)) ||
      name.startsWith(policy.localFixtureRoot) && name !== policy.localFixtureRoot + 'README.md' ||
      /\/(?:obj|bin|node_modules)\//.test(name)) errors.push('Local-only file included: ' + name);
}
for (const name of [...policy.requiredRepositoryAssets, ...policy.githubReleaseFiles]) {
  if (!exists(name)) { errors.push('Missing required input: ' + name); continue; }
  if (!candidates.includes(name)) errors.push('Required input excluded from GitHub: ' + name);
  if (/\.(?:zip|exe)$/.test(name)) {
    const fd = fs.openSync(path.join(root, name), 'r'), prefix = Buffer.alloc(128);
    try { fs.readSync(fd, prefix, 0, prefix.length, 0); } finally { fs.closeSync(fd); }
    if (prefix.toString().startsWith('version https://git-lfs.github.com/spec/')) errors.push('Hydrate Git LFS input: ' + name);
    else if (tracked.includes(name)) {
      // Sparse/skip-worktree flags can hide a changed binary from git add/status.
      const size = Number(git(['cat-file', '-s', ':' + name]).join(''));
      const pointer = size < 1024 ? git(['show', ':' + name]).join('') : '';
      const oid = /^oid sha256:([a-f0-9]{64})$/m.exec(pointer)?.[1];
      if (!oid) errors.push('Expected an LFS pointer in the index: ' + name);
      else if (oid !== fileHash(name)) {
        releaseIndexDrift.push(name);
        errors.push('Staged LFS identity differs from local release input: ' + name + ' (check skip-worktree flags before staging).');
      }
    }
  }
}
const fixtureManifest = JSON.parse(fs.readFileSync(path.join(root, policy.portableFixtureRoot, 'manifest.json')));
for (const fixture of fixtureManifest.files) {
  const name = policy.portableFixtureRoot + fixture.name;
  if (!exists(name) || !candidates.includes(name)) { errors.push('Missing/excluded portable fixture: ' + name); continue; }
  const bytes = fs.readFileSync(path.join(root, name));
  if (bytes.length !== fixture.bytes || crypto.createHash('sha256').update(bytes).digest('hex') !== fixture.sha256) errors.push('Portable fixture identity changed: ' + name);
}
const report = {project: policy.project, scope: stagedOnly ? 'Staged repository completeness and local identity; not a push or GitHub Release.' : 'Working-tree candidates and current index; not a push or GitHub Release.',
  repositoryFileCount: repositoryFiles.length, releaseFiles: policy.githubReleaseFiles,
  localOnlyRoots: [...policy.localOnlyRoots, policy.localFixtureRoot], ignoredTracked, missingTracked, releaseIndexDrift,
  untrackedCandidates: untracked, unstaged, repositoryFiles, errors};
if (process.argv.includes('--json')) console.log(JSON.stringify(report, null, 2));
else {
  console.log(`${policy.project}: ${repositoryFiles.length} repository candidate files, ${untracked.length} not yet staged.`);
  console.log('GitHub Release downloads:\n' + policy.githubReleaseFiles.map(name => '  ' + name).join('\n'));
  console.log(`${fixtureManifest.files.length} portable fixture identities checked. Local builder inputs remain excluded.`);
  for (const error of errors) console.error(error);
  if (ignoredTracked.length) console.error(ignoredTracked.join('\n'));
  if (missingTracked.length) console.error(missingTracked.join('\n'));
  if (!errors.length) console.log('Repository/release boundary checks pass.');
}
if (errors.length) process.exitCode = 1;
