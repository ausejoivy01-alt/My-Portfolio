// Portfolio page behaviour: image viewer, filters, and loading your
// photo, CV and work samples from Supabase (if config.js is filled in).

(function () {
  const viewer = document.getElementById('viewer');
  const viewerImg = viewer.querySelector('img');

  // ---- Click an image to see it bigger
  document.addEventListener('click', (e) => {
    const img = e.target.closest('img.zoom');
    if (img) { viewerImg.src = img.src; viewerImg.alt = img.alt; viewer.hidden = false; }
  });
  viewer.addEventListener('click', () => { viewer.hidden = true; });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') viewer.hidden = true; });

  // ---- Filters (work for both built-in and uploaded samples)
  const filters = document.getElementById('filters');
  filters.addEventListener('click', (e) => {
    const btn = e.target.closest('.filter');
    if (!btn) return;
    filters.querySelectorAll('.filter').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    const f = btn.dataset.filter;
    document.querySelectorAll('#work-grid .work').forEach((w) => {
      w.hidden = !(f === 'all' || w.dataset.cat.split('|').includes(f));
    });
  });

  // ---- Load from Supabase
  const cfg = window.PORTFOLIO_CONFIG || {};
  const ready = cfg.supabaseUrl && !cfg.supabaseUrl.startsWith('YOUR-') && window.supabase;
  if (!ready) return; // not connected yet: the built-in samples stay

  const sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey);
  const ORDER = ['Operations', 'Safety', 'Digital Tools', 'Marketing'];

  (async () => {
    try {
      // Photo and CV
      const { data: settings } = await sb.from('site_settings').select('key,value');
      (settings || []).forEach(({ key, value }) => {
        if (!value) return;
        if (key === 'photo_url') document.getElementById('profile-photo').src = value;
        if (key === 'cv_url') document.querySelectorAll('.js-cv').forEach((a) => { a.href = value; a.target = '_blank'; });
      });

      // Work samples
      const { data: samples, error } = await sb
        .from('work_samples').select('*')
        .order('sort_order', { ascending: true })
        .order('created_at', { ascending: false });
      if (error || !samples || !samples.length) return;

      const grid = document.getElementById('work-grid');
      grid.innerHTML = '';
      samples.forEach((s) => grid.appendChild(card(s)));

      // Rebuild filter buttons from the categories you used
      const cats = [...new Set(samples.flatMap((s) => (s.category || 'Other').split('|')))]
        .sort((a, b) => (ORDER.indexOf(a) + 1 || 99) - (ORDER.indexOf(b) + 1 || 99));
      filters.innerHTML = '';
      ['all', ...cats].forEach((c, i) => {
        const b = document.createElement('button');
        b.className = 'filter' + (i === 0 ? ' active' : '');
        b.dataset.filter = c;
        b.textContent = c === 'all' ? 'All' : c;
        filters.appendChild(b);
      });
    } catch (err) {
      console.warn('Could not load from Supabase; showing built-in samples.', err);
    }
  })();

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    return n;
  }

  function card(s) {
    const art = el('article', 'work');
    art.dataset.cat = s.category || 'Other';
    const type = s.file_type || '';

    if (s.file_url && type.startsWith('image/')) {
      const img = el('img', 'zoom');
      img.src = s.file_url; img.alt = s.title; img.loading = 'lazy';
      art.appendChild(img);
    } else if (s.file_url) {
      const box = el('a', 'file-box');
      box.href = s.file_url; box.target = '_blank'; box.rel = 'noopener';
      box.appendChild(el('span', 'file-ext', type.includes('pdf') ? 'PDF' : 'FILE'));
      box.appendChild(el('span', '', 'Open file'));
      art.appendChild(box);
    }

    const body = el('div', 'work-body');
    body.appendChild(el('p', 'work-tag', (s.category || 'Other').split('|').join(' · ')));
    body.appendChild(el('h3', '', s.title));
    if (s.description) body.appendChild(el('p', '', s.description));
    if (s.link_url) {
      const a = el('a', 'link', 'View →');
      a.href = s.link_url; a.target = '_blank'; a.rel = 'noopener';
      body.appendChild(a);
    }
    art.appendChild(body);
    return art;
  }
})();
