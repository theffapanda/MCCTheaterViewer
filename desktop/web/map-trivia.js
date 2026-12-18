// The one panel over the stage while a film opens: what is opening, one status line and a Halo 3 multiplayer fact. It is up on the
// loading cover and after it until the detailed 3D view first appears (in the same place on the empty stage of a first-person or
// follow view, a small card over the basic map of the orbit view). While it is up (html.map-opening, map-trivia.css) the other
// loading texts are hidden: the cover's own lines, the stage badge, the 3D view's note and the status beside the timeline.
// The first fact is about the map being opened when there is one. Every fact was checked against a source on 2026-12-15
// (Halopedia, Microsoft / Xbox news, GamesRadar, Giant Bomb) or against the map file names in map-names.js. Add only facts
// checked the same way.
(function () {
  const FACTS = [
    // [internal map name or null, text]
    ['lockout', 'Blackout is a remake of Lockout from Halo 2. Its map file is still named \u201clockout\u201d.'],
    ['midship', 'Heretic is a remake of Midship from Halo 2. Its map file is still named \u201cmidship\u201d.'],
    ['chillout', 'Cold Storage is a remake of Chill Out from Halo: Combat Evolved. Bungie gave it away for free on Bungie Day, July 7, 2008.'],
    ['chillout', 'During development, Cold Storage had the codename \u201cSmuggler\u201d.'],
    ['sidewinder', 'Avalanche was inspired by Sidewinder from Halo: Combat Evolved, and its map file is named \u201csidewinder\u201d.'],
    ['zanzibar', 'Last Resort is a remake of Zanzibar from Halo 2. Its map file is still named \u201czanzibar\u201d.'],
    ['riverworld', 'Valhalla is widely seen as the successor to Blood Gulch. Its map file is named \u201criverworld\u201d.'],
    ['riverworld', 'Valhalla returned in Halo 4 as a remake called Ragnarok.'],
    ['riverworld', 'Valhalla was one of three maps in the Halo 3 beta of May 2007.'],
    ['snowbound', 'Snowbound was one of three maps in the Halo 3 beta of May 2007.'],
    ['deadlock', 'High Ground was one of three maps in the Halo 3 beta of May 2007. Its map file is named \u201cdeadlock\u201d.'],
    ['shrine', 'The Elephant on Sandtrap is far too heavy to flip. Manage it anyway and the game\u2019s flip prompt ends with \u201cwait, what?\u201d'],
    ['shrine', 'Sandtrap\u2019s map file is named \u201cshrine\u201d.'],
    ['cyberdyne', 'The Pit\u2019s map file is named \u201ccyberdyne\u201d.'],
    ['chill', 'Narrows\u2019 map file is named \u201cchill\u201d. Cold Storage has the similar name \u201cchillout\u201d.'],
    ['salvation', 'Epitaph\u2019s map file is named \u201csalvation\u201d.'],
    ['warehouse', 'Foundry came out with Standoff and Rat\u2019s Nest in the Heroic Map Pack on December 11, 2007.'],
    ['warehouse', 'Early Grifball courts were built in Forge on Foundry.'],
    ['bunkerworld', 'Standoff came out with Foundry and Rat\u2019s Nest in the Heroic Map Pack on December 11, 2007.'],
    ['armory', 'Rat\u2019s Nest came out with Foundry and Standoff in the Heroic Map Pack on December 11, 2007.'],
    ['ghosttown', 'Ghost Town came out with Avalanche and Blackout in the Legendary Map Pack on April 15, 2008.'],
    ['descent', 'Assembly, Orbital and Sandbox first came with the limited edition of Halo Wars. Assembly\u2019s map file is named \u201cdescent\u201d.'],
    ['spacecamp', 'Assembly, Orbital and Sandbox first came with the limited edition of Halo Wars. Orbital\u2019s map file is named \u201cspacecamp\u201d.'],
    ['sandbox', 'Sandbox first came with the limited edition of Halo Wars, together with Assembly and Orbital.'],
    ['sandbox', 'The Crypt below Sandbox became a home for Grifball courts.'],
    ['fortress', 'Citadel, Heretic and Longshore were the last maps released for Halo 3 on Xbox 360. They came with Halo 3: ODST.'],
    ['docks', 'Citadel, Heretic and Longshore were the last maps released for Halo 3 on Xbox 360. They came with Halo 3: ODST.'],
    ['s3d_waterfall', 'Waterfall comes from the canceled Halo Online. It joined Halo 3 in The Master Chief Collection in 2021.'],
    ['s3d_edge', 'Edge comes from the canceled Halo Online. It was planned for an earlier season, then held back for more work.'],
    ['s3d_turf', 'Icebox is a snowy remake of Turf from Halo 2, set in the Russian city of Tyumen. It comes from the canceled Halo Online.'],
    [null, 'Halo 3 made about $170 million in the US on its first day, September 25, 2007.'],
    [null, 'One million people played Halo 3 online on launch day, the busiest day Xbox Live had seen until then.'],
    [null, 'The public Halo 3 beta ran from May 16 to June 10, 2007. Marked copies of Crackdown were one way in.'],
    [null, 'The Mongoose was planned for Halo 2 but cut, partly because it overlapped with the Warthog and the Ghost.'],
    [null, 'Grifball began as a joke about Grif in Red vs. Blue. Players built it in Halo 3\u2019s Forge, and it became an official playlist.'],
    [null, 'A Steaktacular is a matchmade Slayer win by 20 kills or more.'],
    [null, 'Five kills without dying is a Killing Spree. Ten is a Killing Frenzy.'],
    [null, 'A Killionaire takes ten kills, each within 4 seconds of the last.'],
    [null, 'A Halo 3 film is not a video. It records what happened in the match, which is why you can watch it from any angle.']
  ];
  const SHOW_MS = 9000, HANDOVER_MS = 500, SEEN_KEY = 'mcc-map-trivia-seen';
  const read = () => { try { const v = JSON.parse(localStorage.getItem(SEEN_KEY)); return Array.isArray(v) ? v : []; } catch { return []; } };
  const remember = seen => { try { localStorage.setItem(SEEN_KEY, JSON.stringify(seen)); } catch { /* facts may repeat then */ } };
  // A random fact not shown since the pool last ran out; `map` limits the pool to that map's facts.
  function pick(map = null, random = Math.random) {
    const pool = FACTS.map((f, i) => i).filter(i => map === null || FACTS[i][0] === map);
    if (!pool.length) return null;
    let seen = read(), fresh = pool.filter(i => !seen.includes(FACTS[i][1]));
    if (!fresh.length) { const last = seen[seen.length - 1], texts = new Set(pool.map(i => FACTS[i][1])); seen = seen.filter(t => !texts.has(t)); fresh = pool.filter(i => FACTS[i][1] !== last); if (!fresh.length) fresh = pool; }
    const fact = FACTS[fresh[Math.floor(random() * fresh.length)]];
    remember([...seen, fact[1]]); return fact;
  }
  // cover: the loading cover; empty: no picture on the stage yet; map: the basic map shows behind; null: nothing to fill.
  function phase({ coverShown, animatedMode, basicMap, presentation, failed }) {
    if (failed) return null;
    if (coverShown) return 'cover';
    if (!animatedMode || presentation?.visualsError) return null;
    return basicMap ? 'map' : 'empty';
  }
  // The status line: the cover's text (reading the film), then the first preparation's step, then the 3D view's load.
  const statusLine = ({ phase, coverText, mapStep }) => phase === 'cover' ? coverText : mapStep ? 'First time on this map \u00b7 ' + mapStep : 'Loading 3D view';
  window.HaloMapTrivia = { FACTS, pick, phase, statusLine, stop() { } };
  const stage = document.getElementById('stage'), cover = document.getElementById('loading');
  if (!stage || !cover) return;
  const box = document.createElement('div'), title = document.createElement('strong'), status = document.createElement('div'), text = document.createElement('p'), root = document.documentElement;
  box.id = 'mapTrivia'; box.hidden = true; status.className = 'map-trivia-status'; box.append(title, status, text); stage.append(box);
  const id = new URLSearchParams(location.search).get('film'), started = performance.now();
  let shownAt = null, done = false;
  function next(map) {
    const fact = pick(map) ?? pick();
    text.textContent = fact[1]; shownAt = performance.now();
    text.classList.remove('map-trivia-in'); void text.offsetWidth; text.classList.add('map-trivia-in');
  }
  const put = (el, value) => { if (el.textContent !== value) el.textContent = value; };
  function stop() { done = true; clearInterval(timer); box.remove(); root.classList.remove('map-opening'); }
  function tick() {
    if (done) return;
    const presentation = window.HaloAnimatedPresentation, coverShown = !cover.classList.contains('hidden');
    // The detailed view is up: the panel is over for this page. The host's window covers the stage a few frames after the page
    // says so; until then the panel stays exactly as it is, or the labels it hides show on the empty stage for a moment.
    if (!coverShown && presentation?.visible) { clearInterval(timer); setTimeout(stop, HANDOVER_MS); return; }
    const now = phase({ coverShown, animatedMode: stage.classList.contains('animated-mode'), basicMap: stage.classList.contains('animated-fallback'), presentation,
      failed: stage.classList.contains('detailed-view-failed') || /could not be prepared/.test(stage.dataset.mapNote ?? '') });
    root.classList.toggle('map-opening', !!now);
    if (!now) { box.hidden = true; return; }
    put(title, cover.firstElementChild.textContent);
    put(status, statusLine({ phase: now, coverText: cover.lastElementChild.textContent, mapStep: stage.dataset.mapStep }));
    box.dataset.phase = now; const wasHidden = box.hidden; box.hidden = false;
    if (shownAt === null) {
      // The film list names the map a moment after the page starts; without it the first fact is any.
      const map = window.HaloLibrary?.catalogFilm?.(id)?.map;
      if (map || performance.now() - started >= 800) next(map ? String(map).toLowerCase() : null);
    } else if (!wasHidden && performance.now() - shownAt >= SHOW_MS) next(null);
  }
  const timer = setInterval(tick, 200);
  window.HaloMapTrivia.stop = stop;
  tick();
})();
