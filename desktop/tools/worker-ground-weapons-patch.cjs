'use strict';

// Keep the packaged decoder's ground-weapon module in sync with its reviewed
// browser/CommonJS source. The worker generator is not in this checkout.
const fs = require('node:fs');
const path = require('node:path');

function patchWorkerGroundWeapons(input) {
  const eol = input.includes('\r\n') ? '\r\n' : '\n';
  const source = input.replaceAll('\r\n', '\n');
  const start = '"playback/ground-weapons.js": function(module, exports, require, __dirname) {\n';
  const end = '\n},\n"playback/environment.js": function(module, exports, require, __dirname) {';
  const first = source.indexOf(start);
  const last = source.indexOf(end, first + start.length);
  if (first < 0 || last < 0 || source.indexOf(start, first + start.length) >= 0)
    throw Error('Film worker ground-weapon module no longer matches generated source');
  const reviewed = fs.readFileSync(path.resolve(__dirname, '../web/ground-weapons.js'), 'utf8').replaceAll('\r\n', '\n').trimEnd();
  return (source.slice(0, first + start.length) + reviewed + '\n' + source.slice(last)).replaceAll('\n', eol);
}

module.exports = {patchWorkerGroundWeapons};
