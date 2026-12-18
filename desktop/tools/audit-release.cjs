'use strict';
// Read-only source allowlist and separate release-download verification.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const {spawnSync} = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const policy = JSON.parse(fs.readFileSync(path.join(root, 'desktop/release.json')));
function git(args, input, allowed = [0]) {
  const result = spawnSync('git', args, {cwd: root, input, encoding: 'utf8', windowsHide: true, maxBuffer: 16 << 20});
  if (result.error || !allowed.includes(result.status)) throw Error(result.error?.message || result.stderr);
  return result.stdout.split('\0').filter(Boolean);
}
const tracked = git(['ls-files', '-z']);
const untracked = git(['ls-files', '--others', '--exclude-standard', '-z']);
const ignoredTracked = tracked.length ? git(['check-ignore', '--no-index', '--stdin', '-z'], tracked.join('\0') + '\0', [0, 1]) : [];
const unstaged = git(['diff', '--name-only', '-z']);
const stagedOnly = process.argv.includes('--staged'), checkRelease = process.argv.includes('--release');
const candidates = [...new Set(stagedOnly ? tracked : [...tracked, ...untracked])].sort();
const required = [...policy.repositoryFiles, ...policy.requiredRepositoryAssets];
const exact = new Set(required), errors = [];
const exists = name => fs.existsSync(path.join(root, name));
const generatedScripts = new Set(policy.packagedGeneratedScripts.map(name => policy.runtimeSourceRoot + name));
const localOnlySources = new Set(policy.localOnlyRuntimeSources.map(name => policy.runtimeSourceRoot + name));
const allowed = name => exact.has(name) || name.startsWith(policy.runtimeSourceRoot) && policy.runtimeSourceExtensions.includes(path.extname(name)) && !generatedScripts.has(name) && !localOnlySources.has(name);
function fileHash(name) {
  const fd = fs.openSync(path.join(root, name), 'r'), buffer = Buffer.alloc(1 << 20), hash = crypto.createHash('sha256');
  try { let count; while ((count = fs.readSync(fd, buffer, 0, buffer.length, null))) hash.update(buffer.subarray(0, count)); }
  finally { fs.closeSync(fd); }
  return hash.digest('hex');
}
if (stagedOnly && untracked.length) errors.push(`${untracked.length} repository candidates are untracked.`);
if (stagedOnly && unstaged.length) errors.push(`${unstaged.length} tracked files differ from the staged snapshot.`);
if (ignoredTracked.length) errors.push(`${ignoredTracked.length} ignored paths remain tracked; remove them from the index, keeping the local files.`);
const excludedCandidates = candidates.filter(name => !allowed(name));
if (excludedCandidates.length) errors.push(`${excludedCandidates.length} files are outside the minimal source allowlist.`);
for (const name of candidates) if (!exists(name)) errors.push('Tracked file missing locally: ' + name);
for (const name of required) if (!exists(name) || !candidates.includes(name)) errors.push('Required source/build input missing or excluded: ' + name);
const manifestName = 'desktop/generated/assets-manifest.json';
if (exists(manifestName)) {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, manifestName)));
  for (const file of manifest.files) if (policy.runtimeSourceExtensions.includes(path.extname(file.name))) {
    const name = policy.runtimeSourceRoot + file.name;
    if (!generatedScripts.has(name) && (!exists(name) || !candidates.includes(name))) errors.push('Packaged runtime source omitted from checkout: ' + name);
  }
}
const archive = 'desktop/generated/assets.zip';
if (exists(archive)) {
  const fd = fs.openSync(path.join(root, archive), 'r'), prefix = Buffer.alloc(128);
  try { fs.readSync(fd, prefix, 0, prefix.length, 0); } finally { fs.closeSync(fd); }
  if (prefix.toString().startsWith('version https://git-lfs.github.com/spec/')) errors.push('Hydrate Git LFS input: ' + archive);
  else if (tracked.includes(archive)) {
    const size = Number(git(['cat-file', '-s', ':' + archive]).join(''));
    const pointer = size < 1024 ? git(['show', ':' + archive]).join('') : '';
    const oid = /^oid sha256:([a-f0-9]{64})$/m.exec(pointer)?.[1];
    const bytes = /^size (\d+)$/m.exec(pointer)?.[1];
    if (!oid) errors.push('Expected a staged Git LFS pointer for ' + archive);
    else if (oid !== fileHash(archive) || Number(bytes) !== fs.statSync(path.join(root, archive)).size) errors.push('Staged archive identity differs from the local build input.');
  }
}
// The version resource follows the embedded assets, near the end of the file.
function fileBuild(name) {
  const fd = fs.openSync(path.join(root, name), 'r'), size = fs.fstatSync(fd).size, tail = Buffer.alloc(Math.min(size, 1 << 18));
  try { fs.readSync(fd, tail, 0, tail.length, size - tail.length); } finally { fs.closeSync(fd); }
  const at = tail.lastIndexOf(Buffer.from('FileVersion\0', 'utf16le'));
  return at < 0 ? undefined : /^FileVersion\0+\d+\.\d+\.(\d+)\./.exec(tail.toString('utf16le', at, at + 80))?.[1];
}
function checkSums(checksumFile, expectedNames) {
  if (!exists(checksumFile)) { errors.push('Missing checksum file: ' + checksumFile); return; }
  const lines = fs.readFileSync(path.join(root, checksumFile), 'utf8').trim().split(/\r?\n/);
  const expected = new Set(expectedNames), seen = new Set();
  for (const line of lines) {
    const match = /^([a-f0-9]{64})  (.+)$/.exec(line);
    if (!match || !expected.has(match[2]) || seen.has(match[2])) { errors.push('Unexpected checksum entry in ' + checksumFile); continue; }
    seen.add(match[2]);
    const name = path.posix.join(path.posix.dirname(checksumFile), match[2]);
    if (!exists(name) || fileHash(name) !== match[1]) errors.push('Checksum mismatch: ' + name);
  }
  for (const name of expected) if (!seen.has(name)) errors.push('Missing checksum entry: ' + name);
}
checkSums('SHA256SUMS.txt', [archive, manifestName]);
// No assistant/tool traces ship: no tool folders, session notes, log files or co-author
// trailers in the repository files, the packed archive, or unpushed commit messages.
// Terms are split so this file does not match itself.
const traceTerms = ['cl' + 'aude', 'anth' + 'ropic', 'co-authored' + '-by', 'co' + 'dex'];
const traceText = new RegExp(`\\b(${traceTerms.join('|')})\\b`, 'i'); // word-bounded: base64 mesh data can spell anything
const traceName = new RegExp(`(^|/)(\\.(${traceTerms[0]}|${traceTerms[3]})/|(${traceTerms[0]}|agents)\\.md$)|\\.log$`, 'i');
const textName = /\.(cs|js|mjs|cjs|css|html|json|md|txt|csproj|ps1|xml)$/i; // not .gitignore: it names these paths to exclude them
const traceHit = (where, text) => { const m = traceText.exec(text); if (m) errors.push(`Assistant/tool trace in ${where}: "${text.slice(Math.max(0, m.index - 40), m.index + 40).replace(/\s+/g, ' ')}"`); };
for (const name of candidates) {
  if (traceName.test(name)) errors.push('Assistant/tool or log file in repository candidates: ' + name);
  else if (textName.test(name) && exists(name) && fs.statSync(path.join(root, name)).size < 64 << 20) traceHit(name, fs.readFileSync(path.join(root, name), 'utf8'));
}
for (const message of git(['log', '-z', '--format=%B', 'HEAD', '--not', '--remotes'], undefined, [0, 128])) traceHit('unpushed commit message', message);
if (exists(archive) && !errors.some(error => error.startsWith('Hydrate Git LFS'))) {
  const packed = require('./asset-archive.cjs').openArchive(path.join(root, archive));
  try {
    for (const [name, entry] of packed.entries) {
      if (traceName.test(name)) errors.push('Assistant/tool or log file in ' + archive + ': ' + name);
      else if (textName.test(name) && entry.bytes < 64 << 20) traceHit(archive + ':' + name, packed.read(name).toString('utf8'));
    }
  } finally { packed.close(); }
}
if (checkRelease) {
  for (const name of policy.githubReleaseFiles) if (!exists(name)) errors.push('Missing release download: ' + name);
  checkSums('desktop/dist/SHA256SUMS.txt', ['MCCTheaterViewer.Beta.exe']);
  // Installed viewers compare the EXE's build number with the release tag, so the two must agree.
  const program = 'desktop/dist/MCCTheaterViewer.Beta.exe';
  const wanted = /<ReleaseBuild>(\d+)<\/ReleaseBuild>/.exec(fs.readFileSync(path.join(root, 'desktop/framework/MCCTheaterViewer.Framework.csproj'), 'utf8'))?.[1];
  const built = exists(program) ? fileBuild(program) : undefined, tag = 'Build-' + String(wanted).padStart(2, '0');
  if (!wanted || built !== wanted) errors.push(`The EXE carries build number ${built ?? 'none'}, the project file ${wanted ?? 'none'}; rebuild it.`);
  if (git(['tag', '--list', tag]).length) errors.push(`${tag} is already tagged; raise ReleaseBuild in the project file and rebuild.`);
  else console.log('Publish this EXE under the tag ' + tag + '.');
}
const report = {project: policy.project, scope: stagedOnly ? 'Staged minimal source checkout; no publication.' : 'Minimal source candidates; no publication.',
  repositoryFileCount: candidates.length, releaseFiles: policy.githubReleaseFiles, releaseChecked: checkRelease,
  ignoredTracked, excludedCandidates, untrackedCandidates: untracked, unstaged, repositoryFiles: candidates, errors};
if (process.argv.includes('--json')) console.log(JSON.stringify(report, null, 2));
else {
  console.log(`${policy.project}: ${candidates.length} minimal source files; ${untracked.length} not yet staged.`);
  console.log('Separate GitHub Release downloads:\n' + policy.githubReleaseFiles.map(name => '  ' + name).join('\n'));
  for (const error of errors) console.error(error);
  if (!errors.length) console.log('Source/release boundary checks pass.');
}
if (errors.length) process.exitCode = 1;
