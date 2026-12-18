// Cinematic library selection. Playback and map preparation keep their existing routes.
(() => {
  const $ = id => document.getElementById(id);
  let selected = null, catalog = null;
  let remembered = '';
  try { remembered = sessionStorage.getItem('mcc-viewer-selected-film') || ''; } catch {}
  const mapLabel = name => window.Halo3MapNames?.display(name) || name;
  function modeLabel(film) {
    const variant = film.gameVariantName?.trim(), mode = film.gameType;
    return mode && variant && mode.toLocaleLowerCase() !== variant.toLocaleLowerCase()
      ? `${mode} · ${variant}` : variant || mode || 'Gametype unavailable';
  }
  function openFilm(film) { if (film?.canDecode) location.assign('index.html?film=' + encodeURIComponent(film.id)); }
  function select(film) {
    selected = film || null;
    $('hero-open').disabled = !film?.canDecode;
    $('hero-title').textContent = film ? mapLabel(film.map) : 'Your next perspective.';
    $('hero-meta').textContent = film ? `${modeLabel(film)} · ${(film.bytes / 1048576).toFixed(1)} MB · ${film.hasGeometry ? '3D map + player tracks' : 'Player tracks'}` : 'Choose a Halo 3 Theater recording to begin.';
    $('hero-filename').textContent = film?.reason || film?.name || '';
    const art = film && window.Halo3MapArtwork?.(film.map);
    $('scenery').style.backgroundImage = art ? `url("${art}")` : 'none';
    for (const card of $('films').querySelectorAll('.film')) {
      const active = card.dataset.filmId === film?.id;
      card.setAttribute('aria-pressed', String(active));
      const entry = catalog.films.find(item => item.id === card.dataset.filmId);
      card.querySelector('.film-state').textContent = active ? 'Selected' : entry.canDecode ? (entry.hasGeometry ? 'Ready' : 'Tracks only') : 'Unavailable';
    }
    remembered = film?.id || '';
    try { sessionStorage.setItem('mcc-viewer-selected-film', remembered); } catch {}
  }
  function text(tag, value, className) {
    const element = document.createElement(tag); element.textContent = value;
    if (className) element.className = className;
    return element;
  }
  function render(data, preferred) {
    catalog = data;
    $('recording-count').textContent = `${data.films.length} recording${data.films.length === 1 ? '' : 's'}`;
    $('films').replaceChildren();
    for (const film of data.films) {
      const card = document.createElement('button'); card.type = 'button'; card.className = 'film'; card.dataset.filmId = film.id; card.disabled = !film.canDecode;
      card.setAttribute('aria-pressed', 'false'); card.setAttribute('aria-label', `${mapLabel(film.map)}, ${modeLabel(film)}, ${film.name}${film.reason ? ', ' + film.reason : ''}`);
      const art = window.Halo3MapArtwork?.(film.map);
      if (art) { const image = document.createElement('img'); image.src = art; image.alt = ''; image.loading = 'lazy'; image.draggable = false; image.onerror = () => image.remove(); card.append(image); }
      const top = document.createElement('span'); top.className = 'film-top';
      top.append(text('em', '', 'film-state' + (film.canDecode ? '' : ' unavailable')), text('span', `${(film.bytes / 1048576).toFixed(1)} MB`, 'film-size'));
      const info = document.createElement('span'); info.className = 'film-info';
      info.append(text('strong', mapLabel(film.map)), text('span', modeLabel(film), 'film-gametype'));
      const modified = new Date(film.modified);
      if (!Number.isNaN(modified.getTime())) info.append(text('small', modified.toLocaleString(undefined, {dateStyle:'medium',timeStyle:'short'}), 'film-date'));
      info.append(text('span', film.name, 'film-name'));
      if (film.reason) info.append(text('span', film.reason, 'film-reason'));
      card.append(top, info); card.onclick = () => select(film); card.ondblclick = () => openFilm(film); $('films').append(card);
    }
    if (!data.films.length) $('films').append(text('p', 'Drop .mov recordings here, choose one, or select your Theater folder to begin.', 'empty-library'));
    select((preferred && data.films.find(film => film.id === preferred)) || data.films.find(film => film.id === remembered) || data.films.find(film => film.canDecode) || data.films[0]);
  }
  $('hero-open').onclick = () => openFilm(selected);
  $('open-recording').onclick = () => $('pick').click();
  $('library').onclick = () => $('library-title').scrollIntoView({block:'start'});
  $('more').onclick = () => window.MCCDesktop.native('show-menu').catch(error => $('status').textContent = error.message);
  window.TheaterLauncher = {render};
})();
