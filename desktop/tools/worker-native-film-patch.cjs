'use strict';

// Native film executor slice 2 (gap story #1, 2026-10-28): the replicated unit
// dead flag as a film input record.
//
// Native evidence (halo3.dll sha256 b209d845..., image base 0x180000000):
// - The unit entity apply 0x1800877A4 first calls the shared object apply
//   0x180055B38 (update mask & 0x3FFF). There, mask bit 0 with state byte
//   +0x4F != 0 calls 0x1803771A8 (0x180055B63..0x180055B71), which kills the
//   unit through 0x18036EC80: unit +0x110 bit 2 (0x18036ED44) unless it is
//   already set (0x1803771F9).
// - The worker grammar already reads that group as objectFlagPresent /
//   objectFlag (mask bit 0; the full decode, else the compact c.deathInput the
//   death-audio inputs use); this keeps it in nativeFilmInputs as
//   'unit-dead-flag' {dead}, emitted before the record's physics input because
//   0x180055B38 runs before the unit groups.
// - damage_aftermath cannot carry the kill on a film: its reader 0x18008499C
//   never reads field34 bit 9, the 0x200 test at 0x180373AED.
function replaceOnce(source, before, after, label) {
  const first = source.indexOf(before);
  if (first < 0 || source.indexOf(before, first + before.length) >= 0)
    throw Error('Film worker native-film patch no longer matches generated source: ' + label);
  return source.slice(0, first) + after + source.slice(first + before.length);
}

function patchWorkerNativeFilm(input) {
  const eol = input.includes('\r\n') ? '\r\n' : '\n';
  let source = input.replaceAll('\r\n', '\n');
  if (source.includes("emit(context,'unit-dead-flag'")) return source.replaceAll('\n', eol);
  source = replaceOnce(source, 'commandContextId:decoded?.commandContextId??c.commandContextId,',
    'commandContextId:decoded?.commandContextId??c.commandContextId,deadFlag:(d=>d?.objectFlagPresent===true?!!d.objectFlag:undefined)(decoded??c.deathInput),', 'consume-call');
  source = replaceOnce(source, 'consume({kind,unitLifetime,datum,trackId,key,update,sourceBit,queue,item,inventory,playerSlot,parent,commandContextId,unitTagIndex,physicsInput}){',
    'consume({kind,unitLifetime,datum,trackId,key,update,sourceBit,queue,item,inventory,playerSlot,parent,commandContextId,unitTagIndex,physicsInput,deadFlag}){', 'consume-signature');
  source = replaceOnce(source, "if(physicsInput&&Object.keys(physicsInput).length)emit(context,'unit-physics-input'",
    "if(deadFlag!==undefined)emit(context,'unit-dead-flag',{dead:deadFlag});\n   if(physicsInput&&Object.keys(physicsInput).length)emit(context,'unit-physics-input'", 'dead-flag-emit');
  // 877A4 mask bit 26 copies four bytes into unit +0x294 (grenade counts, 0x180087A84..9C);
  // the grammar keeps them as inventory.grenades (unit.state26).
  source = replaceOnce(source, "if(Object.keys(selection).length)emit(context,'unit-selection',{selection});",
    "if(Object.keys(selection).length)emit(context,'unit-selection',{selection});\n   if(Array.isArray(inventory.grenades))emit(context,'unit-grenade-counts',{counts:[...inventory.grenades]});", 'grenade-counts-emit');
  return source.replaceAll('\n', eol);
}

module.exports = {patchWorkerNativeFilm};
