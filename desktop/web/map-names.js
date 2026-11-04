// Cache file name -> in-game map name, from https://www.halopedia.org/Map_file.
// Internal names stay the keys for native calls; only labels shown to the user use these.
(function () {
  const names = {
    '005_intro': 'Arrival', '010_jungle': 'Sierra 117', '020_base': "Crow's Nest", '030_outskirts': 'Tsavo Highway',
    '040_voi': 'The Storm', '050_floodvoi': 'Floodgate', '070_waste': 'The Ark', '100_citadel': 'The Covenant',
    '110_hc': 'Cortana', '120_halo': 'Halo', '130_epilogue': 'Epilogue',
    construct: 'Construct', salvation: 'Epitaph', guardian: 'Guardian', deadlock: 'High Ground', isolation: 'Isolation',
    zanzibar: 'Last Resort', chill: 'Narrows', shrine: 'Sandtrap', snowbound: 'Snowbound', cyberdyne: 'The Pit',
    riverworld: 'Valhalla', warehouse: 'Foundry', armory: "Rat's Nest", bunkerworld: 'Standoff', sidewinder: 'Avalanche',
    lockout: 'Blackout', ghosttown: 'Ghost Town', chillout: 'Cold Storage', descent: 'Assembly', spacecamp: 'Orbital',
    sandbox: 'Sandbox', fortress: 'Citadel', docks: 'Longshore', midship: 'Heretic',
    s3d_waterfall: 'Waterfall', s3d_edge: 'Edge', s3d_turf: 'Icebox'
  };
  function display(name) {
    const key = String(name || '').replace(/\.map$/i, '').replace(/^REMOVED_/i, '').toLowerCase();
    return names[key] || (key ? key.charAt(0).toUpperCase() + key.slice(1) : String(name || ''));
  }
  window.Halo3MapNames = { names, display };
})();
