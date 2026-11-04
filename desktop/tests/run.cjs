'use strict';
// Explicit offline suite: never discover/launch every test-* file. Some are
// interactive viewer drivers, installed-game audits, or asset generators.
const fs = require('node:fs'), path = require('node:path');
const {spawnSync} = require('node:child_process');
const suites = require('./suites.json');
const tests = [...suites.offline];
const args = process.argv.slice(2);
// Browser/GPU checks have a separate opt-in; they require a working Edge GPU sandbox.
const gpuAt = args.indexOf('--gpu');
if (gpuAt >= 0) { args.splice(gpuAt, 1); tests.push(...suites.gpu); }
if (args.includes('--list')) { console.log(tests.join('\n')); process.exit(0); }
const reportAt = args.indexOf('--report');
if (args.length && !(args.length === 2 && reportAt === 0 && args[1] && !args[1].startsWith('--'))) {
  console.error('Usage: node desktop/tests/run.cjs [--gpu] [--list | --report report.json]'); process.exit(2);
}
const rows = [];
for (const test of tests) {
  const started = Date.now();
  const result = spawnSync(process.execPath, [path.join(__dirname, test)], {
    cwd: path.resolve(__dirname, '../..'), encoding: 'utf8', windowsHide: true,
    timeout: 120000, maxBuffer: 8 * 1024 * 1024,
  });
  const row = {test, passed: result.status === 0 && !result.error, exitCode: result.status,
    milliseconds: Date.now() - started, stdout: result.stdout ?? '', stderr: result.stderr ?? '', error: result.error?.message};
  rows.push(row); console.log(`${row.passed ? 'PASS' : 'FAIL'} ${test} (${row.milliseconds} ms)`);
  if (!row.passed) console.error(row.error || row.stderr || row.stdout);
}
const passed = rows.filter(row => row.passed).length;
if (reportAt >= 0) {
  const file = path.resolve(args[reportAt + 1]); fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, JSON.stringify({scope: 'Offline regression assertions; native image parity and live pacing unverified.', passed, total: rows.length, rows}, null, 2) + '\n');
}
console.log(`${passed}/${rows.length} offline regressions passed.`);
if (passed !== rows.length) process.exitCode = 1;
