'use strict';

// The source for the packaged film worker is absent from this checkout. Patch
// its audited flmh v10.1 reader until the worker generator is restored.
// Miscellaneous options follow the teams flag byte: H3EK 1403753A0 returns
// variant+0x105 * 60 as the round time limit in seconds, and 1403C1190 reads
// the per-engine role bytes at the same variant-relative offsets this reader
// uses (variant+0x1b6/0x1b4/0x1b8), so variant+0x105 is film start+0x105.
function patchWorkerRoundTimeLimit(input) {
  const eol = input.includes('\r\n') ? '\r\n' : '\n';
  let source = input.replaceAll('\r\n', '\n');
  const before = " const teamsEnabled=!!(bytes[start+0x104]&1);\n";
  const after = before + " const roundTimeLimitMinutes=bytes[start+0x105];\n";
  if (!source.includes(" const roundTimeLimitMinutes=bytes[start+0x105];\n")) {
    const first = source.indexOf(before);
    if (first < 0 || source.indexOf(before, first + before.length) >= 0)
      throw Error('Film worker round-time-limit patch no longer matches generated source');
    source = source.slice(0, first) + after + source.slice(first + before.length);
  }
  const oldReturn = " return {schema:'halo3-game-variant/v1',engineType,name,scoreLimit,teamsEnabled,noSidedRoles,baseInfiniteAmmo,source:{container:'flmh',fileOffset:start,nameFileOffset:start+0x14,scoreLimitFileOffset:scoreOffset===undefined?null:start+scoreOffset,teamsEnabledFileOffset:start+0x104,infiniteAmmoFileOffset:start+0x142,layout:'mcc-halo3-flmh-v10.1'}};";
  const newReturn = " return {schema:'halo3-game-variant/v1',engineType,name,scoreLimit,teamsEnabled,noSidedRoles,baseInfiniteAmmo,roundTimeLimitMinutes,source:{container:'flmh',fileOffset:start,nameFileOffset:start+0x14,scoreLimitFileOffset:scoreOffset===undefined?null:start+scoreOffset,teamsEnabledFileOffset:start+0x104,roundTimeLimitFileOffset:start+0x105,infiniteAmmoFileOffset:start+0x142,layout:'mcc-halo3-flmh-v10.1'}};";
  // Later patches add fields to this return, so detect our own field only.
  if (!source.includes('roundTimeLimitFileOffset:start+0x105')) {
    const first = source.indexOf(oldReturn);
    if (first < 0 || source.indexOf(oldReturn, first + oldReturn.length) >= 0)
      throw Error('Film worker round-time-limit return patch no longer matches generated source');
    source = source.slice(0, first) + newReturn + source.slice(first + oldReturn.length);
  }
  return source.replaceAll('\n', eol);
}

module.exports = {patchWorkerRoundTimeLimit};
