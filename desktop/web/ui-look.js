// The refreshed interface (ui-modern.css) is the only look. Loaded without defer so the
// class applies before first paint.
(() => {
  const root = document.documentElement;
  root.classList.add('ui-modern');
  try { localStorage.removeItem('mcc-ui-look-v1'); } catch {}
  const byId = id => document.getElementById(id);

  // The look regroups Analysis, Appearance and View options into one toolbar dropdown per
  // group. The same controls move with their listeners and ids intact.
  const layerGroups = [
    ['Map', ['viewHeatmap', 'showSpawnPoints', 'showSpawnInfluence', 'respawnEstimates']],
    ['Players', ['playerLabels', 'viewVitals', 'xrayMode']],
    ['Timeline', ['showKD', 'showRockets', 'showSniper', 'showOvershield', 'showCamo']],
    ['Visuals', ['viewTracers', 'viewProjectiles', 'viewBlasts', 'viewRanges', 'detailedPlayers', 'firstPersonFov', 'scopeReview', 'googlyEyes', 'optionOneSceneRow', 'optionOneSceneNote', 'optionOneSceneExtras']]
  ];
  const rowSelector = '.option-one-toggle-row, .option-one-check-row, .field, .spawn-estimate-control, details:not(.option-one-menu)';
  const activeSelector = '.option-one-toggle-row button[aria-pressed="true"], .option-one-check-row input:checked';
  let split = null;
  function splitLayers() {
    const originals = ['optionOneAnalysis', 'optionOneAppearance', 'optionOneViewOptions'].map(byId);
    if (originals.some(menu => !menu)) return;
    if (!split) {
      const moves = [], menus = [], counts = [];
      for (const [name, ids] of layerGroups) {
        const menu = document.createElement('details'), summary = document.createElement('summary'), panel = document.createElement('div');
        const count = document.createElement('span'), caret = document.createElement('span');
        menu.className = 'option-one-menu m-layer-menu'; menu.id = 'mLayerMenu' + name;
        summary.setAttribute('aria-label', name); count.className = 'option-one-count'; caret.className = 'option-one-caret'; caret.textContent = '▾';
        summary.append(name + ' ', count, caret); panel.className = 'option-one-panel m-layer-pane';
        for (const id of ids) {
          const control = byId(id), row = control?.matches(rowSelector) ? control : control?.closest(rowSelector) || control;
          if (!row || row.closest('.m-layer-pane')) continue;
          moves.push([row, row.parentNode, row.nextSibling]); panel.append(row);
        }
        menu.append(summary, panel); originals[0].before(menu);
        menus.push(menu); counts.push([count, panel]);
      }
      const updateCount = () => {
        for (const [count, panel] of counts) { const n = panel.querySelectorAll(activeSelector).length; count.textContent = n ? String(n) : ''; }
      };
      const observer = new MutationObserver(updateCount);
      for (const menu of menus) {
        observer.observe(menu, { subtree: true, attributes: true, attributeFilter: ['aria-pressed'] });
        menu.addEventListener('change', updateCount);
      }
      updateCount();
      // toolbar-option-one.js only knows the original menus, so these close themselves and the rest.
      const allMenus = () => document.querySelectorAll('.option-one-menu');
      const onToggle = event => {
        const current = event.target;
        if (current.matches?.('.option-one-menu') && current.open) allMenus().forEach(other => { if (other !== current) other.open = false; });
      };
      const onPointer = event => { if (!menus.some(menu => menu.contains(event.target))) menus.forEach(menu => { menu.open = false; }); };
      const onKey = event => { if (event.key === 'Escape') menus.forEach(menu => { menu.open = false; }); };
      document.addEventListener('toggle', onToggle, true);
      document.addEventListener('pointerdown', onPointer);
      document.addEventListener('keydown', onKey);
      originals.forEach(menu => { menu.open = false; });
      split = { moves, menus, observer, listeners: [['toggle', onToggle, true], ['pointerdown', onPointer], ['keydown', onKey]] };
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    splitLayers();
    const expand = byId('scoreboardExpand'), hud = byId('objectiveHud');
    if (expand && hud) expand.addEventListener('click', () => {
      const open = hud.classList.toggle('m-expanded');
      expand.setAttribute('aria-expanded', String(open));
      expand.setAttribute('aria-label', open ? 'Show compact scoreboard' : 'Show full scoreboard');
      expand.title = expand.getAttribute('aria-label');
    });
  });
})();
