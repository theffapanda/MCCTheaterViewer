'use strict';
// Native end-of-game scoreboard inputs (halo3.dll b209d845...):
// - Engine-globals group 2 (3 bits, mask 0x4) is applied verbatim to
//   game_engine_globals+0xE118 (180203937..180203964); game_engine_in_round
//   (1800FC5C0) tests that word == 1. Keep it even after statborg finalizes.
// - All 11 statborg channels per player/team plus the group's flag bit: the
//   scoreboard sort and place criteria read entries 0,1,2,3,6,7 (tag_test
//   1403723E0, 14042A450); the score column is flag ? 1 : 1+0 (140604E20).
// - Variant +0x106 is the round count (1802E05D9) that selects the
//   round_score scoreboard group; +0x104 is the audited teams flag.
function patchWorkerScoreboard(input) {
  const eol = input.includes('\r\n') ? '\r\n' : '\n';
  let source = input.replaceAll('\r\n', '\n');
  const replaceOnce = (needle, replacement) => {
    if (source.includes(replacement)) return;
    const first = source.indexOf(needle);
    if (first < 0 || source.indexOf(needle, first + needle.length) >= 0)
      throw Error('Film worker scoreboard patch no longer matches generated source');
    source = source.slice(0, first) + replacement + source.slice(first + needle.length);
  };
  replaceOnce("    players: {}, teams: {}, timers: [], damageEvents: [],\n",
    "    players: {}, teams: {}, timers: [], damageEvents: [], roundStates: [], playerStats: {}, teamStats: {},\n");
  replaceOnce("  function consume(c, r, key, roster, units) {\n    if (data.finalized) return;\n",
    "  function consume(c, r, key, roster, units) {\n" +
    "    if (c.gameStateEntity !== undefined && c.gameStateEntity < 11 && c.gameState?.[2]) data.roundStates.push([...key, c.gameState[2].value, c.sourceBit]);\n" +
    "    if (data.finalized) return;\n");
  replaceOnce("          Object.assign(player(p.identifier), { score: g.signedChannels[0], kills: g.signedChannels[2], deaths: g.signedChannels[3] });\n",
    "          Object.assign(player(p.identifier), { score: g.signedChannels[0], kills: g.signedChannels[2], deaths: g.signedChannels[3] });\n" +
    "          (data.playerStats[p.identifier] ||= []).push([...key, ...g.signedChannels, g.flag]);\n");
  replaceOnce("        } else if (slot < 24 && g.signedChannels) (data.teams[slot - 16] ||= []).push([...key, g.signedChannels[0], c.sourceBit]);\n",
    "        } else if (slot < 24 && g.signedChannels) { (data.teams[slot - 16] ||= []).push([...key, g.signedChannels[0], c.sourceBit]); (data.teamStats[slot - 16] ||= []).push([...key, ...g.signedChannels, g.flag]); }\n");
  replaceOnce(" return {schema:'halo3-game-variant/v1',engineType,name,scoreLimit,teamsEnabled,noSidedRoles,baseInfiniteAmmo,",
    " return {schema:'halo3-game-variant/v1',engineType,name,scoreLimit,teamsEnabled,noSidedRoles,baseInfiniteAmmo,roundCount:bytes[start+0x106],");
  return source.replaceAll('\n', eol);
}
module.exports = {patchWorkerScoreboard};
