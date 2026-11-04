'use strict';

// The source for the packaged film worker is absent from this checkout. Patch
// its audited flmh v10.1 reader until the worker generator is restored.
function patchWorkerInfiniteAmmo(input) {
  const eol = input.includes('\r\n') ? '\r\n' : '\n';
  let source = input.replaceAll('\r\n', '\n');
  const before = " const teamsEnabled=!!(bytes[start+0x104]&1);\n";
  const after = before +
    " // Base player weapon traits: map overrides+0x04, vitality+0x08,\n" +
    " // infinite-ammo setting at weapon-traits+0x06. Values are unchanged,\n" +
    " // disabled, enabled (reserve), and bottomless clip.\n" +
    " const infiniteAmmoSetting=bytes[start+0x142];\n" +
    " if(infiniteAmmoSetting>3)throw Error('Invalid base infinite-ammo setting');\n" +
    " const baseInfiniteAmmo=['unchanged','off','reserve','bottomless'][infiniteAmmoSetting];\n";
  // Repair a 2026-10-22 packaged worker in which re-running this patch after
  // the round-time-limit patch duplicated both inserted declarations.
  const inserted = after.slice(before.length);
  const doubled = inserted + " const roundTimeLimitMinutes=bytes[start+0x105];\n" + inserted;
  if (source.includes(doubled)) source = source.replace(doubled, inserted);
  // Other patches insert lines after `before`, so detect our own declaration.
  if (!source.includes(" const infiniteAmmoSetting=bytes[start+0x142];\n")) {
    const first = source.indexOf(before);
    if (first < 0 || source.indexOf(before, first + before.length) >= 0)
      throw Error('Film worker infinite-ammo patch no longer matches generated source');
    source = source.slice(0, first) + after + source.slice(first + before.length);
  }
  const oldReturn = " return {schema:'halo3-game-variant/v1',engineType,name,scoreLimit,teamsEnabled,noSidedRoles,source:{container:'flmh',fileOffset:start,nameFileOffset:start+0x14,scoreLimitFileOffset:scoreOffset===undefined?null:start+scoreOffset,teamsEnabledFileOffset:start+0x104,layout:'mcc-halo3-flmh-v10.1'}};";
  const newReturn = " return {schema:'halo3-game-variant/v1',engineType,name,scoreLimit,teamsEnabled,noSidedRoles,baseInfiniteAmmo,source:{container:'flmh',fileOffset:start,nameFileOffset:start+0x14,scoreLimitFileOffset:scoreOffset===undefined?null:start+scoreOffset,teamsEnabledFileOffset:start+0x104,infiniteAmmoFileOffset:start+0x142,layout:'mcc-halo3-flmh-v10.1'}};";
  // Later patches add fields to this return, so detect our own field only.
  if (!source.includes('infiniteAmmoFileOffset:start+0x142')) {
    const first = source.indexOf(oldReturn);
    if (first < 0 || source.indexOf(oldReturn, first + oldReturn.length) >= 0)
      throw Error('Film worker infinite-ammo return patch no longer matches generated source');
    source = source.slice(0, first) + newReturn + source.slice(first + oldReturn.length);
  }
  return source.replaceAll('\n', eol);
}

module.exports = {patchWorkerInfiniteAmmo};
