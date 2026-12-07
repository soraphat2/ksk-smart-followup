/* หน้า "ตั้งค่าโรงพยาบาล" — แก้ค่าของโรงพยาบาลนี้แล้วส่งไปบันทึก (เซิร์ฟเวอร์ตรวจค่าทุกช่องอีกครั้ง) */
(() => {
  'use strict';
  const B = JSON.parse(document.getElementById('boot').textContent);
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const LAB_LABEL = { FBS: 'FBS / Glucose', HBA1C: 'HbA1c', CHOL: 'Cholesterol', TG: 'Triglyceride', HDL: 'HDL-C', LDL: 'LDL-C', CREA: 'Creatinine', EGFR: 'eGFR', BUN: 'BUN', URIC: 'Uric acid', MALB: 'Urine microalbumin', UPCR: 'UPCR' };
  let hxClinics = [];            // [[code, name]] จาก HOSxP
  let hxLabs = new Map();        // code => name

  async function api(url, opt = {}) {
    const r = await fetch(url, { credentials: 'same-origin', ...opt, headers: { 'X-CSRF-Token': B.csrf, ...(opt.body ? { 'Content-Type': 'application/json' } : {}), ...(opt.headers || {}) } });
    const d = await r.json().catch(() => ({}));
    if (d.login) { location.href = window.KSK_LOGIN_URL || 'login'; throw new Error(d.error); }
    if (!r.ok) throw new Error(d.error || ('HTTP ' + r.status));
    return d;
  }
  const msg = (t, kind = 'info') => { const m = $('stMsg'); if (m) { m.className = 'st-msg text-' + kind; m.innerHTML = t; } };

  /* ---------- คลินิก ---------- */
  function clinicOptions(sel) {
    const opts = hxClinics.map(([c, n]) => `<option value="${esc(c)}"${c === sel ? ' selected' : ''}>${esc(c)} — ${esc(n)}</option>`);
    if (sel && !hxClinics.some(([c]) => c === sel)) opts.unshift(`<option value="${esc(sel)}" selected>${esc(sel)}</option>`);
    return '<option value="">— เลือก —</option>' + opts.join('');
  }
  function clinicRow(c = { code: '', abbr: '', name: '', color: '#2f80ed' }) {
    const tr = document.createElement('tr');
    tr.innerHTML = `<td><select class="form-select form-select-sm c-code">${clinicOptions(c.code)}</select></td>
      <td><input class="form-control form-control-sm c-abbr" list="abbrList" maxlength="12" value="${esc(c.abbr)}"></td>
      <td><input class="form-control form-control-sm c-name" maxlength="100" value="${esc(c.name)}"></td>
      <td><input type="color" class="form-control form-control-sm form-control-color c-color" value="${esc(c.color || '#2f80ed')}"></td>
      <td><button type="button" class="btn btn-sm btn-outline-danger rm" title="ลบ"><i class="bi bi-x-lg"></i></button></td>`;
    tr.querySelector('.c-code').addEventListener('change', e => {
      const n = tr.querySelector('.c-name'); const hx = hxClinics.find(([k]) => k === e.target.value);
      if (hx && !n.value) n.value = hx[1];
      refreshHtClinics();
    });
    tr.querySelector('.c-abbr').addEventListener('input', refreshHtClinics);
    tr.querySelector('.rm').addEventListener('click', () => { tr.remove(); refreshHtClinics(); });
    $('clinicRows').appendChild(tr);
  }
  const abbrList = document.createElement('datalist'); abbrList.id = 'abbrList';
  abbrList.innerHTML = ['DM', 'HT', 'AS', 'COPD', 'CKD', 'TB', 'HIV', 'PSY'].map(x => `<option value="${x}">`).join('');
  document.body.appendChild(abbrList);
  const curClinics = () => [...$('clinicRows').children].map(tr => ({
    code: tr.querySelector('.c-code').value, abbr: tr.querySelector('.c-abbr').value.trim(),
    name: tr.querySelector('.c-name').value.trim(), color: tr.querySelector('.c-color').value,
  })).filter(c => c.code);
  function refreshHtClinics(sel) {
    const s = $('ht_clinic'), keep = sel ?? s.value;
    s.innerHTML = '<option value="">— เลือก —</option>' + curClinics().map(c => `<option value="${esc(c.code)}"${c.code === keep ? ' selected' : ''}>${esc(c.code)} ${esc(c.abbr)} — ${esc(c.name)}</option>`).join('');
  }

  /* ---------- LAB ---------- */
  function labRow(key, v) {
    const tr = document.createElement('tr'); tr.dataset.key = key;
    tr.innerHTML = `<td><input class="form-control form-control-sm l-label" maxlength="40" value="${esc(v.label || LAB_LABEL[key] || key)}"><div class="st-key">${esc(key)}</div></td>
      <td><input class="form-control form-control-sm l-unit" maxlength="20" value="${esc(v.unit || '')}"></td>
      <td><input class="form-control form-control-sm st-mono l-codes" value="${esc((v.codes || []).join(', '))}" placeholder="เช่น 2093, 3001"><div class="st-names l-names"></div></td>
      <td><button type="button" class="btn btn-sm btn-outline-primary add" title="เพิ่มรหัสจากช่องค้นหาด้านบน"><i class="bi bi-plus-lg"></i></button></td>`;
    const codes = tr.querySelector('.l-codes');
    const names = () => { tr.querySelector('.l-names').textContent = codes.value.split(',').map(x => x.trim()).filter(Boolean).map(c => hxLabs.get(c) ? `${c} ${hxLabs.get(c)}` : `${c} (ไม่พบใน HOSxP)`).join(' · '); };
    codes.addEventListener('input', names);
    tr.querySelector('.add').addEventListener('click', () => {
      const code = $('labSearch').value.split(' — ')[0].trim();
      if (!code) { $('labSearch').focus(); return; }
      const list = codes.value.split(',').map(x => x.trim()).filter(Boolean);
      if (!list.includes(code)) list.push(code);
      codes.value = list.join(', '); names();
    });
    tr._names = names;
    $('labRows').appendChild(tr);
  }

  /* ---------- ยาความดัน ---------- */
  function drugRow(icode, grp) {
    if ([...$('drugRows').children].some(tr => tr.querySelector('.d-icode').value === icode)) return;
    const tr = document.createElement('tr');
    tr.innerHTML = `<td><input class="form-control form-control-sm st-mono d-icode" maxlength="20" value="${esc(icode)}"></td>
      <td><input class="form-control form-control-sm d-grp" maxlength="40" value="${esc(grp)}"></td>
      <td><button type="button" class="btn btn-sm btn-outline-danger rm"><i class="bi bi-x-lg"></i></button></td>`;
    tr.querySelector('.rm').addEventListener('click', () => tr.remove());
    $('drugRows').appendChild(tr);
  }
  async function searchDrugs() {
    const q = $('drugQ').value.trim(); if (q.length < 2) return;
    $('drugResults').innerHTML = '<span class="st-hint">กำลังค้นหา...</span>';
    try {
      const d = await api('api/site/drugs?q=' + encodeURIComponent(q));
      $('drugResults').innerHTML = d.items.length ? d.items.map(x => `<button type="button" class="btn btn-sm btn-light st-pick" data-i="${esc(x.icode)}" data-n="${esc(x.name)}">+ ${esc(x.icode)} ${esc(x.name)}</button>`).join('') : '<span class="st-hint">ไม่พบ</span>';
    } catch (e) { $('drugResults').innerHTML = `<span class="text-danger">${esc(e.message)}</span>`; }
  }

  /* ---------- พื้นที่ ---------- */
  function unitRow(u = { code: '', name: '', tmb: '' }) {
    const tr = document.createElement('tr');
    tr.innerHTML = `<td><input class="form-control form-control-sm st-mono u-code" maxlength="10" value="${esc(u.code)}"></td>
      <td><input class="form-control form-control-sm u-name" maxlength="100" value="${esc(u.name)}"></td>
      <td><input class="form-control form-control-sm u-tmb" maxlength="60" value="${esc(u.tmb)}"></td>
      <td><button type="button" class="btn btn-sm btn-outline-danger rm"><i class="bi bi-x-lg"></i></button></td>`;
    tr.querySelector('.rm').addEventListener('click', () => tr.remove());
    $('unitRows').appendChild(tr);
  }
  const mapToText = m => Object.entries(m || {}).sort().flatMap(([t, a]) => a.map(x => `${t} = ${x.unit}${x.moo === '*' ? '' : ' : ' + x.moo.join(',')}`)).join('\n');
  function textToMap(txt) {
    const out = {}, bad = [];
    txt.split('\n').map(l => l.trim()).filter(Boolean).forEach((l, i) => {
      const m = /^(\d{2})\s*=\s*([A-Za-z0-9_-]{1,10})\s*(?::\s*([\d,\s]+))?$/.exec(l);
      if (!m) { bad.push(i + 1); return; }
      const moo = m[3] ? m[3].split(',').map(x => parseInt(x, 10)).filter(n => n >= 1 && n <= 99) : '*';
      (out[m[1]] ??= []).push({ unit: m[2], moo });
    });
    if (bad.length) throw new Error('รูปแบบการจับคู่ตำบลไม่ถูกต้อง บรรทัดที่ ' + bad.join(', '));
    return out;
  }

  /* ---------- เติมค่าลงฟอร์ม / อ่านค่าจากฟอร์ม ---------- */
  function fill(s) {
    $('h_name').value = s.hospital.name; $('h_short').value = s.hospital.shortName;
    $('clinicRows').innerHTML = ''; s.clinics.forEach(clinicRow);
    $('labRows').innerHTML = ''; B.labKeys.forEach(k => labRow(k, s.labs[k] || {}));
    [...$('labRows').children].forEach(tr => tr._names());
    $('ht_on').checked = !!s.htCheck.enabled; refreshHtClinics(s.htCheck.clinic); $('ht_icd').value = s.htCheck.icd || 'I10';
    $('drugRows').innerHTML = ''; Object.entries(s.htCheck.drugs || {}).forEach(([i, g]) => drugRow(i, g));
    const a = s.area;
    $('a_label').value = a.label; $('a_chw').value = a.chw; $('a_amp').value = a.amp; $('a_geo').value = a.geojson || '';
    $('a_lat').value = a.center[0]; $('a_lng').value = a.center[1]; $('a_zoom').value = a.zoom;
    $('unitRows').innerHTML = ''; a.units.forEach(unitRow);
    $('a_map').value = mapToText(a.map);
    $('f_target').value = s.followup.target; $('f_grace').value = s.defaults.grace;
    $('f_methods').value = s.followup.methods.join('\n'); $('f_results').value = s.followup.results.join('\n');
  }
  function collect() {
    const labs = {};
    [...$('labRows').children].forEach(tr => {
      labs[tr.dataset.key] = { label: tr.querySelector('.l-label').value, unit: tr.querySelector('.l-unit').value,
        codes: tr.querySelector('.l-codes').value.split(',').map(x => x.trim()).filter(Boolean) };
    });
    const drugs = {};
    [...$('drugRows').children].forEach(tr => { const i = tr.querySelector('.d-icode').value.trim(); if (i) drugs[i] = tr.querySelector('.d-grp').value.trim() || i; });
    return {
      hospital: { name: $('h_name').value, shortName: $('h_short').value },
      clinics: curClinics(), labs,
      htCheck: { enabled: $('ht_on').checked, clinic: $('ht_clinic').value, icd: $('ht_icd').value, drugs },
      area: {
        label: $('a_label').value, chw: $('a_chw').value, amp: $('a_amp').value, geojson: $('a_geo').value.trim(),
        center: [Number($('a_lat').value), Number($('a_lng').value)], zoom: Number($('a_zoom').value),
        units: [...$('unitRows').children].map(tr => ({ code: tr.querySelector('.u-code').value.trim(), name: tr.querySelector('.u-name').value.trim(), tmb: tr.querySelector('.u-tmb').value.trim() })).filter(u => u.code),
        map: textToMap($('a_map').value),
      },
      followup: { target: Number($('f_target').value), methods: $('f_methods').value.split('\n'), results: $('f_results').value.split('\n') },
      defaults: { grace: Number($('f_grace').value) },
    };
  }

  /* ---------- เริ่มต้น ---------- */
  $('stForm').addEventListener('submit', e => e.preventDefault());
  fill(B.site);
  $('addClinic')?.addEventListener('click', () => clinicRow());
  $('addUnit')?.addEventListener('click', () => unitRow());
  $('drugBtn')?.addEventListener('click', searchDrugs);
  $('drugQ')?.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); searchDrugs(); } });
  $('drugResults').addEventListener('click', e => {
    const b = e.target.closest('.st-pick'); if (!b) return;
    const n = b.dataset.n, g = (n.match(/^[A-Za-z]+/) || [n])[0];
    drugRow(b.dataset.i, g.charAt(0).toUpperCase() + g.slice(1).toLowerCase()); b.remove();
  });
  $('saveBtn')?.addEventListener('click', async () => {
    let site;
    try { site = collect(); } catch (e) { msg(esc(e.message), 'danger'); return; }
    $('saveBtn').disabled = true; msg('<i class="bi bi-hourglass-split"></i> กำลังบันทึก...');
    try { await api('api/site/save', { method: 'POST', body: JSON.stringify({ site }) }); msg('<i class="bi bi-check-circle-fill"></i> บันทึกแล้ว — หน้ารายงานใช้ค่าใหม่ทันที', 'success'); }
    catch (e) { msg('<i class="bi bi-x-circle-fill"></i> ' + esc(e.message), 'danger'); }
    finally { $('saveBtn').disabled = false; }
  });
  $('detectBtn')?.addEventListener('click', async () => {
    if (!confirm('เติมค่าที่เดาจาก HOSxP ทับค่าในฟอร์ม (ยังไม่บันทึกจนกว่าจะกด "บันทึก")?')) return;
    msg('<i class="bi bi-hourglass-split"></i> กำลังอ่าน HOSxP...');
    try { const d = await api('api/site/detect', { method: 'POST', body: '{}' }); fill(d.site); msg('เติมค่าที่เดาแล้ว — ตรวจแล้วกด "บันทึก"', 'warning'); }
    catch (e) { msg(esc(e.message), 'danger'); }
  });
  /* ---------- ผู้ดูแลระบบ ---------- */
  $('claimBtn')?.addEventListener('click', async () => {
    if (!confirm('ตั้งบัญชีนี้เป็นผู้ดูแลระบบคนแรกของโรงพยาบาลนี้?\n(บันทึกลง log — ผู้ดูแลเพิ่มผู้ดูแลคนอื่นได้ภายหลัง)')) return;
    try { await api('api/site/admin/claim', { method: 'POST', body: '{}' }); location.reload(); }
    catch (e) { alert(e.message); }
  });
  const pick = $('adminPick');
  if (pick) pick.insertAdjacentHTML('beforeend', (B.candidates || []).map(u =>
    `<option value="${esc(u.key)}" data-n="${esc(u.username)}">${esc(u.username)} — เข้าล่าสุด ${esc(String(u.last).slice(0, 10))}</option>`).join(''));
  const adminMsg = (t, k = 'danger') => { const m = $('adminMsg'); if (m) { m.className = 'small mt-1 text-' + k; m.textContent = t; } };
  $('adminAdd')?.addEventListener('click', async () => {
    const o = pick.selectedOptions[0];
    if (!o || !o.value) return adminMsg('เลือกผู้ใช้ก่อน');
    try { await api('api/site/admin/add', { method: 'POST', body: JSON.stringify({ key: o.value, name: o.dataset.n }) }); location.reload(); }
    catch (e) { adminMsg(e.message); }
  });
  $('adminRows')?.addEventListener('click', async e => {
    const b = e.target.closest('[data-admin-del]'); if (!b) return;
    if (!confirm('ลบสิทธิ์ผู้ดูแลของ ' + b.dataset.adminDel + ' ?')) return;
    try { await api('api/site/admin/remove', { method: 'POST', body: JSON.stringify({ key: b.dataset.adminDel }) }); location.reload(); }
    catch (err) { adminMsg(err.message); }
  });

  // รายการคลินิก/LAB จาก HOSxP (โหลดทีหลัง เพื่อให้หน้าเปิดเร็ว)
  api('api/site/lists').then(d => {
    hxClinics = d.clinics; hxLabs = new Map(d.labs);
    const cur = curClinics(); $('clinicRows').innerHTML = ''; cur.forEach(clinicRow); refreshHtClinics();
    $('labList').innerHTML = d.labs.map(([c, n]) => `<option value="${esc(c)} — ${esc(n)}">`).join('');
    [...$('labRows').children].forEach(tr => tr._names());
    if (!B.canEdit) $('stFields').disabled = true;
  }).catch(e => msg('โหลดรายการจาก HOSxP ไม่ได้: ' + esc(e.message), 'danger'));
})();
