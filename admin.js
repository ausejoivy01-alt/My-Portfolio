(function () {
  const $ = (id) => document.getElementById(id);
  const cfg = window.PORTFOLIO_CONFIG || {};
  const BUCKET = 'portfolio';

  if (!cfg.supabaseUrl || cfg.supabaseUrl.startsWith('YOUR-') || !window.supabase) {
    $('setup-warning').hidden = false;
    return;
  }
  const sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey);
  let editingId = null;
  let samples = [];

  function status(msg, kind) {
    const s = $('status');
    s.textContent = msg;
    s.className = 'notice' + (kind === 'error' ? ' notice-error' : '');
    s.hidden = !msg;
    if (msg) s.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
  const safeName = (name) => name.toLowerCase().replace(/[^a-z0-9.]+/g, '-').replace(/-+/g, '-').slice(-60);

  async function upload(file, folder) {
    const path = `${folder}/${Date.now()}-${safeName(file.name)}`;
    const { error } = await sb.storage.from(BUCKET).upload(path, file, { contentType: file.type, upsert: false });
    if (error) throw error;
    const { data } = sb.storage.from(BUCKET).getPublicUrl(path);
    return { url: data.publicUrl, path };
  }
  async function removeFile(path) { if (path) await sb.storage.from(BUCKET).remove([path]); }
  async function saveSetting(key, value) {
    const { error } = await sb.from('site_settings').upsert({ key, value, updated_at: new Date().toISOString() });
    if (error) throw error;
  }

  async function showView() {
    const { data } = await sb.auth.getSession();
    const loggedIn = !!data.session;
    $('login-view').hidden = loggedIn;
    $('app-view').hidden = !loggedIn;
    $('logout').hidden = !loggedIn;
    if (loggedIn) { loadSettings(); loadSamples(); }
  }

  $('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.submitter; btn.disabled = true;
    const { error } = await sb.auth.signInWithPassword({ email: $('login-email').value.trim(), password: $('login-password').value });
    btn.disabled = false;
    if (error) { alert('Login failed: ' + error.message); return; }
    showView();
  });
  $('logout').addEventListener('click', async () => { await sb.auth.signOut(); showView(); });

  async function loadSettings() {
    const { data } = await sb.from('site_settings').select('key,value');
    (data || []).forEach(({ key, value }) => {
      if (key === 'photo_url' && value) $('photo-preview').src = value;
      if (key === 'cv_url' && value) $('cv-current').href = value;
    });
  }

  $('photo-input').addEventListener('change', async (e) => {
    const file = e.target.files[0]; if (!file) return;
    try {
      status('Uploading photo…');
      const { url } = await upload(file, 'profile');
      await saveSetting('photo_url', url);
      $('photo-preview').src = url;
      status('Photo updated. Your site now shows the new photo.');
    } catch (err) { status('Photo upload failed: ' + err.message, 'error'); }
    e.target.value = '';
  });

  $('cv-input').addEventListener('change', async (e) => {
    const file = e.target.files[0]; if (!file) return;
    try {
      status('Uploading CV…');
      const { url } = await upload(file, 'cv');
      await saveSetting('cv_url', url);
      $('cv-current').href = url;
      status('CV updated. All "Download CV" buttons now use the new file.');
    } catch (err) { status('CV upload failed: ' + err.message, 'error'); }
    e.target.value = '';
  });

  async function loadSamples() {
    const { data, error } = await sb.from('work_samples').select('*')
      .order('sort_order', { ascending: true }).order('created_at', { ascending: false });
    if (error) { $('sample-list').innerHTML = ''; status('Could not load samples: ' + error.message, 'error'); return; }
    samples = data || [];
    renderList();
  }

  function renderList() {
    const list = $('sample-list');
    list.innerHTML = '';
    if (!samples.length) { list.innerHTML = '<p class="muted">No samples yet. Add your first one above.</p>'; return; }
    samples.forEach((s) => {
      const row = document.createElement('div'); row.className = 'sample-row';
      let thumb;
      if (s.file_url && (s.file_type || '').startsWith('image/')) {
        thumb = document.createElement('img'); thumb.src = s.file_url; thumb.alt = '';
      } else {
        thumb = document.createElement('div');
        thumb.textContent = s.file_url ? 'PDF' : (s.link_url ? 'LINK' : '—');
      }
      thumb.className = 'thumb';
      const info = document.createElement('div');
      const h = document.createElement('h3'); h.textContent = s.title;
      const p = document.createElement('p'); p.textContent = `${(s.category || 'Other').split('|').join(' · ')} · order ${s.sort_order}`;
      info.append(h, p);
      const acts = document.createElement('div'); acts.className = 'row-actions';
      const edit = document.createElement('button'); edit.textContent = 'Edit'; edit.onclick = () => startEdit(s);
      const del = document.createElement('button'); del.textContent = 'Delete'; del.className = 'danger'; del.onclick = () => removeSample(s);
      acts.append(edit, del);
      row.append(thumb, info, acts);
      list.appendChild(row);
    });
  }

  function resetForm() {
    editingId = null;
    $('sample-form').reset();
    $('s-order').value = 100;
    $('form-title').textContent = 'Add a work sample';
    $('s-save').textContent = 'Save sample';
    $('s-cancel').hidden = true;
  }

  function startEdit(s) {
    editingId = s.id;
    $('s-title').value = s.title || '';
    $('s-category').value = s.category || '';
    $('s-order').value = s.sort_order ?? 100;
    $('s-desc').value = s.description || '';
    $('s-link').value = s.link_url || '';
    $('s-file').value = '';
    $('form-title').textContent = 'Edit: ' + s.title;
    $('s-save').textContent = 'Save changes';
    $('s-cancel').hidden = false;
    $('sample-form').scrollIntoView({ behavior: 'smooth' });
  }
  $('s-cancel').addEventListener('click', resetForm);

  $('sample-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const file = $('s-file').files[0];
    const link = $('s-link').value.trim();
    if (!editingId && !file && !link) { status('Add a file or a link for this sample.', 'error'); return; }
    const btn = $('s-save'); btn.disabled = true;
    try {
      const row = {
        title: $('s-title').value.trim(),
        category: $('s-category').value.trim().replace(/\s*\|\s*/g, '|') || 'Other',
        description: $('s-desc').value.trim(),
        link_url: link || null,
        sort_order: parseInt($('s-order').value, 10) || 100,
      };
      const old = editingId ? samples.find((x) => x.id === editingId) : null;
      if (file) {
        status('Uploading file…');
        const up = await upload(file, 'samples');
        Object.assign(row, { file_url: up.url, file_path: up.path, file_type: file.type });
      }
      const q = editingId
        ? sb.from('work_samples').update(row).eq('id', editingId)
        : sb.from('work_samples').insert(row);
      const { error } = await q;
      if (error) throw error;
      if (file && old && old.file_path) await removeFile(old.file_path);
      status(editingId ? "Changes saved. They're live on your site." : "Sample added. It's live on your site.");
      resetForm();
      loadSamples();
    } catch (err) {
      status('Saving failed: ' + err.message, 'error');
    }
    btn.disabled = false;
  });

  async function removeSample(s) {
    if (!confirm(`Delete "${s.title}" from your portfolio?`)) return;
    const { error } = await sb.from('work_samples').delete().eq('id', s.id);
    if (error) { status('Delete failed: ' + error.message, 'error'); return; }
    await removeFile(s.file_path);
    status('Sample deleted.');
    if (editingId === s.id) resetForm();
    loadSamples();
  }

  showView();
})();
