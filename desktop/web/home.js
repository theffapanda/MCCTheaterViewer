(async function () {
  const $ = id => document.getElementById(id), native = window.MCCDesktop.native;
  let catalog, measuring = false, refreshAgain = false, pollTimer = 0;
  const mapLabel = name => window.Halo3MapNames ? window.Halo3MapNames.display(name) : name;
  const size = bytes => bytes >= 1073741824 ? (bytes / 1073741824).toFixed(2) + ' GiB' : (bytes / 1048576).toFixed(0) + ' MiB';
  const stateLabel = { full: 'Ready to use', preview: 'Lighting preview ready', preparing: 'Preparing', 'saved-prep-changed': 'Saved · rebuild needed', 'shared-source-changed': 'Saved · shared map changed', 'map-source-changed': 'Saved · map changed', 'saved-unknown': 'Saved · check needed', unprepared: 'Not prepared' };
  function metric(value, label) {
    const card = document.createElement('div'), number = document.createElement('strong'), caption = document.createElement('span');
    card.className = 'storage-metric'; number.textContent = value; caption.textContent = label; card.append(number, caption); return card;
  }
  async function showLibrary(given, preferred) {
    catalog = given || await native('catalog'); $('films').replaceChildren();
    for (const [id, folder] of [['more-movies', catalog.movies], ['more-maps', catalog.maps]]) { $(id + '-path').textContent = folder || 'Not chosen'; $(id).title = folder || ''; }
    $('coverage').textContent = `${catalog.embeddedMaps} multiplayer maps included. Ready offline.`;
    $('status').textContent = catalog.maps ? `${catalog.films.length} recordings found. Maps: ${catalog.maps}` : 'Choose your MCC halo3/maps folder to enable playback.';
    window.TheaterLauncher.render(catalog, preferred);
  }
  async function showStorage() {
    if (measuring) { refreshAgain = true; return; }
    measuring = true; $('refresh-storage').disabled = true;
    // Poll only while map preparation is changing storage; actions refresh directly.
    let preparing = false;
    clearTimeout(pollTimer);
    try {
      const [report, targets] = await Promise.all([native('map-storage-report'), native('theater-map-targets')]);
      // The host reports state "running" before it names the first map (LocalScenes.StartPrewarm).
      preparing = report.prewarmState === 'running' || !!report.preparingMap;
      const recordingCounts = new Map(targets.maps.map(map => [map.name.toLowerCase(), map.recordings]));
      const estimateLabel = report.projectionExact ? `Measured total for ${report.installedCount} current full scenes` : `Estimated full scenes for ${report.installedCount} installed maps`;
      $('storage-metrics').replaceChildren(
        metric(report.projectedBytes ? size(report.projectedBytes) : '—', estimateLabel),
        metric(size(report.retainedBytes), `${report.retainedEntries} saved scene versions on disk`),
        metric(size(report.generatedBytes), 'Scene preparation data now')
      );
      $('storage-budget').value = String(report.cacheBudgetBytes / 1048576);
      const source = report.projectionExact ? 'Every installed map has a current full scene.' : report.projectionSource === 'local' ? `Projected from ${report.measuredMaps} measured full scenes on this PC.` : 'Storage is estimated once three maps have full scenes.';
      const free = report.diskFreeBytes == null ? '' : ` ${size(report.diskFreeBytes)} free on this drive.`;
      $('storage-note').textContent = `Saved scenes with matching map data and a supported format are reused across viewer updates after file validation. Rebuild needed means the saved scene did not pass compatibility checks. Older saved scenes stay on disk until you clear them. File hashes are verified when opened. ${source}${free} Background preparation limit: ${size(report.cacheBudgetBytes)}.`;
      const storedMaps = report.maps.filter(map => map.versions > 0).length;
      $('ready-count').textContent = report.currentFullMaps;
      $('installed-count').textContent = ` / ${report.installedCount} maps`;
      $('ready-label').textContent = report.currentFullMaps ? 'Ready' : 'Not prepared';
      $('map-readiness').max = Math.max(1, report.installedCount);
      $('map-readiness').value = report.currentFullMaps;
      $('storage-summary').textContent = report.installedCount ? `${storedMaps} maps saved locally for faster opening.` : 'Choose your MCC map folder to prepare visuals.';
      $('storage-limit').hidden = !preparing && report.retainedBytes < report.cacheBudgetBytes;
      $('storage-limit').textContent = preparing ? (report.preparingMap ? `Preparing ${mapLabel(report.preparingMap)}` : 'Starting map preparation') : `Background limit reached · ${size(report.cacheBudgetBytes)}`;
      $('storage-status').textContent = report.installedCount ? `${report.prewarmMessage ? report.prewarmMessage + ' ' : ''}${storedMaps} of ${report.installedCount} maps have saved scenes; ${report.currentFullMaps} are ready for this viewer. ${report.retainedBytes >= report.cacheBudgetBytes ? 'The background preparation limit is full; opening a map still builds its current scene. ' : ''}${report.projectedBytes > report.cacheBudgetBytes ? 'The projected total exceeds the background preparation limit. ' : ''}${report.temporaryBytes + report.sharedTextureBytes ? `${size(report.temporaryBytes + report.sharedTextureBytes)} is shared texture or temporary data.` : ''}` : 'Choose your MCC halo3/maps folder to see installed maps.';
      const rows = report.maps.map(map => {
        const row = document.createElement('div'), name = document.createElement('strong'), state = document.createElement('span'), recordings = document.createElement('span'), used = document.createElement('span');
        row.className = 'map-row'; name.textContent = mapLabel(map.name); state.className = 'map-state ' + map.state; state.textContent = stateLabel[map.state] || map.state;
        const count = recordingCounts.get(map.name.toLowerCase()) || 0;
        recordings.textContent = count ? `${count} theater recording${count === 1 ? '' : 's'}` : 'No theater recordings';
        used.textContent = map.storedBytes ? `${size(map.storedBytes)} stored${map.versions > 1 ? ` · ${map.versions} versions` : ''}` : map.estimatedFullBytes ? `~${size(map.estimatedFullBytes)} to prepare` : 'No size measurement';
        row.append(name, state, recordings, used); return row;
      });
      $('storage-list').replaceChildren(...rows);
      $('preparation-targets').textContent = `${targets.maps.length} of ${report.installedCount} installed maps match recordings in the selected theater folder: ${targets.movies}.`;
      $('prepare-storage').disabled = targets.maps.length === 0 || preparing;
      $('stop-storage').disabled = !preparing;
      $('clear-storage').disabled = report.retainedEntries === 0;
    } catch (error) { $('storage-status').textContent = 'Unable to measure map storage: ' + error.message; $('storage-summary').textContent = $('storage-status').textContent; }
    finally {
      measuring = false; $('refresh-storage').disabled = false;
      if (refreshAgain) { refreshAgain = false; showStorage(); }
      else if (preparing) pollTimer = setTimeout(showStorage, 15000);
    }
  }
  $('pick').onclick = () => native('pick-film').catch(error => $('status').textContent = error.message);
  $('movies').onclick = () => native('pick-movies').then(async () => { await showLibrary(); showStorage(); }).catch(error => $('status').textContent = error.message);
  $('browse-maps').onclick = () => location.assign('maps.html');
  $('maps').onclick = () => native('pick-maps').then(async () => { await showLibrary(); showStorage(); }).catch(error => $('status').textContent = error.message);
  $('refresh-storage').onclick = showStorage;
  $('storage-budget').onchange = async event => {
    const select = event.currentTarget; select.disabled = true;
    try { await native('map-cache-budget', { mib: Number(select.value) }); await showStorage(); }
    catch (error) { $('storage-status').textContent = 'Unable to change map cache limit: ' + error.message; }
    finally { select.disabled = false; }
  };
  $('prepare-storage').onclick = async () => {
    $('prepare-storage').disabled = true;
    try { const result = await native('prepare-theater-maps'); $('storage-status').textContent = `Preparing ${result.count} theater maps, one at a time…`; setTimeout(showStorage, 1000); }
    catch (error) { $('storage-status').textContent = 'Unable to start map preparation: ' + error.message; $('prepare-storage').disabled = false; }
  };
  $('stop-storage').onclick = async () => {
    try { await native('stop-map-preparation'); $('storage-status').textContent = 'Stopping map preparation…'; setTimeout(showStorage, 1000); }
    catch (error) { $('storage-status').textContent = 'Unable to stop map preparation: ' + error.message; }
  };
  $('clear-storage').onclick = async () => {
    if (!confirm('Remove all saved prepared map scenes? They can be built again. Shared texture and temporary files will remain. Your recordings and installed game maps will remain.')) return;
    $('clear-storage').disabled = true;
    try {
      const result = await native('clear-prepared-maps');
      await showStorage();
      $('storage-status').textContent = `Removed ${result.removed} scene version${result.removed === 1 ? '' : 's'} (${size(result.removedBytes)}).${result.skipped ? ` ${result.skipped} in use by another viewer.` : ''}`;
    } catch (error) { $('storage-status').textContent = 'Unable to clear prepared maps: ' + error.message; $('clear-storage').disabled = false; }
  };
  // The header's More menu. Map preparation stays with its progress under "Manage maps".
  const more = $('more'), menu = $('more-menu'), menuItems = Array.from(menu.querySelectorAll('button'));
  function showMenu(open) { menu.hidden = !open; more.setAttribute('aria-expanded', String(open)); }
  more.onclick = event => { showMenu(menu.hidden); if (!menu.hidden && event.detail === 0) menuItems[0].focus(); };
  addEventListener('pointerdown', event => { if (!event.target.closest?.('.more')) showMenu(false); });
  // Leaving by Tab or to another window closes it too.
  menu.addEventListener('focusout', event => { if (!event.relatedTarget?.closest?.('.more')) showMenu(false); });
  more.parentElement.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !menu.hidden) { showMenu(false); more.focus(); return; }
    if (event.key === 'Tab') { showMenu(false); return; }
    const at = menuItems.indexOf(document.activeElement), last = menuItems.length - 1;
    const next = { ArrowDown: at < last ? at + 1 : 0, ArrowUp: at > 0 ? at - 1 : last, Home: 0, End: last }[event.key];
    if (next === undefined || (menu.hidden && !event.key.startsWith('Arrow'))) return;
    event.preventDefault(); showMenu(true); menuItems[next].focus();
  });
  function menuAction(id, action) {
    $(id).onclick = async () => { more.focus(); showMenu(false); try { await action(); } catch (error) { $('status').textContent = error.message; } };
  }
  menuAction('more-movies', () => $('movies').click());
  menuAction('more-maps', () => $('maps').click());
  menuAction('check-updates', () => native('check-updates'));
  menuAction('clear-replays', async () => { await native('clear-replay-cache'); $('status').textContent = 'Replay cache cleared. Your recordings were kept.'; });
  menuAction('clear-generated', async () => {
    if (!confirm('Delete saved map scenes, converted textures and unused unpacked files? They are built again when needed. Your recordings and installed game maps will remain.')) return;
    $('status').textContent = 'Deleting generated data…';
    const result = await native('clear-generated-data'); showStorage();
    $('status').textContent = `Deleted ${size(result.removedBytes)} of generated data. Files in use were kept.`;
  });
  // Files dropped anywhere on the page: the host opens one recording, or adds several to the library.
  const drop = $('drop-target'); let dropTimer = 0, dropBusy = false;
  const hasFiles = event => !!event.dataTransfer && Array.from(event.dataTransfer.types).includes('Files');
  function showDrop(state, title, detail, hideAfter) {
    clearTimeout(dropTimer); drop.className = 'drop-target ' + state; $('drop-title').textContent = title; $('drop-detail').textContent = detail; drop.hidden = false;
    if (hideAfter) dropTimer = setTimeout(() => { drop.hidden = true; }, hideAfter);
  }
  // A drag over the page repeats dragover even while the pointer rests, so silence means it ended without a leave event.
  function dragging(event) {
    if (!hasFiles(event)) return; event.preventDefault(); event.dataTransfer.dropEffect = dropBusy ? 'none' : 'copy';
    if (!dropBusy) showDrop('ready', 'Drop to open', 'One .mov recording opens in the viewer. Several are added to your library.', 1000);
  }
  addEventListener('dragenter', dragging); addEventListener('dragover', dragging);
  // No related target: the pointer left the page, not one element for another.
  addEventListener('dragleave', event => { if (!dropBusy && hasFiles(event) && !event.relatedTarget) drop.hidden = true; });
  addEventListener('drop', async event => {
    if (!hasFiles(event)) return; event.preventDefault(); if (dropBusy) return;
    const files = Array.from(event.dataTransfer.files); dropBusy = true;
    showDrop('busy', files.length === 1 ? 'Opening…' : 'Reading recordings…', files.length === 1 ? files[0].name : `${files.length} files`);
    try {
      const result = await native('open-dropped', { __files: files });
      if (!result) { drop.hidden = true; return; }
      await showLibrary(result.catalog, result.selected); showStorage();
      const plural = count => `${count} recording${count === 1 ? '' : 's'}`;
      const problems = [result.rejected.length ? `Not Halo 3 recordings: ${result.rejected.join(', ')}.` : '', result.notKept ? `${plural(result.notKept)} left out: the library keeps ${result.limit} from outside your theater folder.` : ''].filter(Boolean).join(' ');
      $('status').textContent = `Added ${plural(result.added)}. ${problems}`.trim();
      if (problems) showDrop('error', `Added ${plural(result.added)}`, problems, 6000); else drop.hidden = true;
      document.querySelector('.film[aria-pressed=true]')?.scrollIntoView({ block: 'center' });
    } catch (error) { $('status').textContent = error.message; showDrop('error', 'Could not open that', error.message, 6000); }
    finally { dropBusy = false; }
  });
  try { await showLibrary(); showStorage(); } catch (error) { $('status').textContent = error.message; showStorage(); }
})();
