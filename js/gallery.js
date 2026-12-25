// Home page gallery: album filters, even rows of photos, and a full-screen viewer.
{
  const section = document.getElementById('gallery');
  const filters = section.querySelector('.filters');
  const list = section.querySelector('.shots');
  const more = section.querySelector('.more');
  const viewer = document.querySelector('.viewer');
  const stage = viewer.querySelector('.stage');

  const VIDEOS = 'Videos';
  const items = globalThis.GALLERY_ITEMS || [];
  let filter = 'All';
  let expanded = false;
  let current = 0;

  const isVideo = (item) => item.kind !== 'photo';
  const shown = () => items.filter((item) => filter === 'All' || (filter === VIDEOS ? isVideo(item) : item.album === filter));
  const make = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  };

  function drawFilters() {
    const albums = [...new Set(items.map((item) => item.album))];
    const names = ['All', ...albums, ...(items.some(isVideo) ? [VIDEOS] : [])];
    if (!names.includes(filter)) filter = 'All';
    filters.replaceChildren(...names.map((name) => {
      const button = make('button', { type: 'button', textContent: name });
      button.setAttribute('aria-pressed', String(name === filter));
      button.addEventListener('click', () => {
        filter = name;
        expanded = false;
        for (const other of filters.children) other.setAttribute('aria-pressed', String(other === button));
        drawShots();
      });
      return button;
    }));
  }

  // Fill each row until its photos reach the target height, then stretch the row to the full width.
  function rowsFor(ratios, width, gap, target) {
    const rows = [];
    let row = [];
    const heightOf = (cells) => (width - gap * (cells.length - 1)) / cells.reduce((sum, cell) => sum + cell.ratio, 0);
    ratios.forEach((ratio, index) => {
      row.push({ index, ratio });
      if (heightOf(row) <= target) { rows.push({ cells: row, height: heightOf(row) }); row = []; }
    });
    if (row.length) rows.push({ cells: row, height: Math.min(heightOf(row), target * 1.15) });
    return rows;
  }

  function drawShots() {
    const visible = shown();
    const width = list.clientWidth;
    if (!width) return;
    const small = width < 700;
    const gap = small ? 10 : 14;
    const ratios = visible.map((item) => Math.min(2.2, Math.max(0.72, item.width / item.height)));
    const rows = rowsFor(ratios, width, gap, small ? 200 : width < 1000 ? 240 : 290);
    const limit = expanded ? rows.length : small ? 6 : width < 1000 ? 4 : 3;

    list.replaceChildren(...rows.slice(0, limit).flatMap(({ cells, height }) => cells.map(({ index, ratio }) => {
      const item = visible[index];
      const frame = make('span', { className: 'frame' }, make('img', { src: item.thumb, alt: item.alt, loading: 'lazy' }));
      frame.style.height = `${height}px`;
      if (isVideo(item)) frame.append(make('span', { className: 'play' }));
      const button = make('button', { className: 'shot', type: 'button' }, frame, make('span', { className: 'title', textContent: item.title }));
      button.addEventListener('click', () => open(index));
      const cell = make('li', {}, button);
      cell.style.width = `${Math.floor(height * ratio * 100) / 100 - 0.01}px`;
      return cell;
    })));
    if (!visible.length) list.append(make('li', { className: 'empty', textContent: 'New photos are on their way. Check back after Sunday.' }));
    more.hidden = rows.length <= limit;
    more.textContent = `Show all ${visible.length}`;
  }

  function show(index) {
    const visible = shown();
    current = (index + visible.length) % visible.length;
    const item = visible[current];
    let media;
    if (item.kind === 'youtube') {
      // The church's YouTube videos don't allow playing inside other sites, so open them on YouTube.
      const label = make('span', { className: 'button button-yellow', textContent: 'Watch on YouTube' });
      media = make('a', { className: 'watch', href: `https://www.youtube.com/watch?v=${item.youtube}`, target: '_blank', rel: 'noopener' }, make('img', { src: item.thumb, alt: item.alt }), label);
    } else {
      media = make('img', { src: item.src, alt: item.alt });
    }
    stage.replaceChildren(media);
    const date = item.date ? new Date(`${item.date}T12:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
    viewer.querySelector('strong').textContent = item.title;
    viewer.querySelector('figcaption span').textContent = [item.album, date].filter(Boolean).join(', ');
    for (const name of ['.previous', '.next']) viewer.querySelector(name).hidden = visible.length < 2;
  }

  function open(index) {
    show(index);
    viewer.showModal();
    document.documentElement.style.overflow = 'hidden';
  }

  viewer.querySelector('.close').addEventListener('click', () => viewer.close());
  viewer.querySelector('.previous').addEventListener('click', () => show(current - 1));
  viewer.querySelector('.next').addEventListener('click', () => show(current + 1));
  viewer.addEventListener('click', (event) => { if (event.target === viewer) viewer.close(); });
  viewer.addEventListener('close', () => { stage.replaceChildren(); document.documentElement.style.overflow = ''; });
  viewer.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowLeft') show(current - 1);
    if (event.key === 'ArrowRight') show(current + 1);
  });
  more.addEventListener('click', () => { expanded = true; drawShots(); });

  let lastWidth = 0;
  const watcher = new ResizeObserver(() => {
    if (list.clientWidth !== lastWidth) { lastWidth = list.clientWidth; drawShots(); }
  });

  drawFilters();
  watcher.observe(list);
}
