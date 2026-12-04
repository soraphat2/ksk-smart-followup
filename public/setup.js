/* หน้าติดตั้งครั้งแรก */
(() => {
'use strict';
const BOOT = JSON.parse(document.getElementById('boot').textContent);
const $ = id => document.getElementById(id);
const v = id => $(id).value.trim();
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const S = { code: '', step: 1, hx: null, fuOk: false, clinics: [], selected: new Map(), labItems: [], drugs: new Map() };

async function api(path, body) {
  const res = await fetch('setup/api/' + path, { method: 'POST', credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-Setup-Code': S.code }, body: JSON.stringify(body || {}) });
  const d = await res.json().catch(() => ({ error: 'เซิร์ฟเวอร์ตอบกลับไม่ถูกต้อง' }));
  if (!res.ok || d.error) throw new Error(d.error || 'ทำรายการไม่สำเร็จ');
  return d;
}
const msg = (el, text, ok) => { el.className = 'su-msg ' + (ok ? 'ok' : 'err'); el.textContent = text; };
const busy = async (btn, fn) => {
  const html = btn.innerHTML; btn.disabled = true; btn.innerHTML = '<span class="spinner-border spinner-border-sm"></span> กำลังทำงาน...';
  try { return await fn(); } finally { btn.disabled = false; btn.innerHTML = html; }
};
const alertBox = (type, html) => `<div class="alert alert-${type} py-2 small mb-2">${html}</div>`;

/* ---------- ขั้นตอน ---------- */
function go(n) {
  S.step = n;
  document.querySelectorAll('[data-step]').forEach(s => s.hidden = String(s.dataset.step) !== String(n));
  document.querySelectorAll('#steps li').forEach(li => {
    const k = +li.dataset.s;
    li.classList.toggle('active', k === n); li.classList.toggle('done', typeof n === 'number' ? k < n : true);
  });
  if (n === 7) renderSummary();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
document.addEventListener('click', e => {
  if (e.target.closest('[data-next]')) go(S.step + 1);
  if (e.target.closest('[data-prev]')) go(S.step - 1);
});
const nextBtn = step => document.querySelector(`[data-step="${step}"] [data-next]`);

/* ---------- 1. รหัสติดตั้ง ---------- */
async function checkCode() {
  const code = v('code').toUpperCase();
  try {
    const res = await fetch('setup/api/code', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) });
    const d = await res.json();
    if (!res.ok) throw new Error(d.error);
    S.code = code; go(2); $('hx_host').focus();
  } catch (err) { msg($('codeMsg'), err.message, false); }
}
$('codeBtn').addEventListener('click', checkCode);
$('code').addEventListener('keydown', e => { if (e.key === 'Enter') checkCode(); });

/* ---------- 2. HOSxP ---------- */
const hxSrc = () => document.querySelector('[name=hxsrc]:checked').value;
const hxConf = () => hxSrc() === 'bms' ? { source: 'bms', sid: v('hx_sid') }
  : { source: 'mysql', host: v('hx_host'), port: v('hx_port'), database: v('hx_db'), user: v('hx_user'), password: $('hx_pass').value };
document.querySelectorAll('[name=hxsrc]').forEach(r => r.addEventListener('change', () => {
  const bms = hxSrc() === 'bms';
  $('hxBms').hidden = !bms; $('hxMysql').hidden = bms; $('hxSqlBtn').hidden = bms; $('hxSql').classList.remove('show');
  $('auBms').hidden = !bms; $('auPw').hidden = bms;
  $('adNote').innerHTML = bms ? 'ใช้เข้าระบบดูแล/ตั้งค่าเมื่อไม่ได้เปิดจาก HOSxP · การอ่านข้อมูลผู้ป่วยต้องเปิดจาก HOSxP (หรือตั้ง MySQL สำรองใน <code>config/settings.json</code>)'
    : 'ใช้เข้าระบบได้แม้ HOSxP ติดต่อไม่ได้ · เพิ่มบัญชีภายหลังด้วย <code>npm run add-user</code>';
  $('hxResult').innerHTML = ''; S.hx = null; nextBtn(2).disabled = true;
  (bms ? $('hx_sid') : $('hx_host')).focus();
}));
$('hx_sid').addEventListener('input', () => { nextBtn(2).disabled = true; });
const HX_TABLES = ['oapp', 'ovst', 'clinic', 'clinic_visit', 'patient', 'patient_line_token', 'patient_relation_address', 'thaiaddress',
  'opdscreen', 'ovstdiag', 'opitemrece', 'drugitems', 'lab_head', 'lab_order', 'lab_items'];
function hxSql() {
  const u = v('hx_user') || 'followup_ro', db = v('hx_db') || 'hos';
  const ip = S.hx?.seenAs ? S.hx.seenAs.split('@')[1] : 'IP_เครื่องที่รันระบบ';
  $('hxSqlText').textContent = `-- รันบน server HOSxP ด้วยบัญชีผู้ดูแล (เปลี่ยนรหัสผ่าน)
CREATE USER '${u}'@'${ip}' IDENTIFIED BY 'ตั้งรหัสผ่านภาษาอังกฤษยาว-12ตัวขึ้นไป';
${HX_TABLES.map(t => `GRANT SELECT ON ${db}.${t} TO '${u}'@'${ip}';`).join('\n')}
-- login ด้วยบัญชี HOSxP: ให้อ่านเฉพาะคอลัมน์ที่ใช้ตรวจ
GRANT SELECT (loginname, passweb, name, account_disable, groupname) ON ${db}.opduser TO '${u}'@'${ip}';
FLUSH PRIVILEGES;`;
}
['hx_user', 'hx_db'].forEach(id => $(id).addEventListener('input', () => { hxSql(); nextBtn(2).disabled = true; }));
['hx_host', 'hx_port', 'hx_pass'].forEach(id => $(id).addEventListener('input', () => { nextBtn(2).disabled = true; }));
hxSql();
$('hxTest').addEventListener('click', () => busy($('hxTest'), async () => {
  const out = $('hxResult');
  try {
    const d = await api('test-hosxp', hxConf());
    S.hx = d; S.clinics = d.clinics || []; S.labItems = d.labItems || [];
    const rows = d.tables.map(t => `<tr><td><code>${esc(t.t)}</code></td><td>${esc(t.use)}</td>
      <td>${t.ok ? '<span class="text-success"><i class="bi bi-check-circle-fill"></i> อ่านได้</span>'
                 : `<span class="${t.required ? 'text-danger' : 'text-warning'}"><i class="bi bi-${t.required ? 'x-circle-fill' : 'exclamation-triangle-fill'}"></i> ${t.required ? 'จำเป็น' : 'ไม่บังคับ'}</span> <span class="small text-muted">${esc(t.error || '')}</span>`}</td></tr>`).join('');
    const okMsg = d.source === 'bms'
      ? `<i class="bi bi-check-circle-fill"></i> เชื่อมต่อ BMS API สำเร็จ · ฐาน ${d.dialect === 'pg' ? 'PostgreSQL' : 'MySQL/MariaDB'} ${esc(d.version)} · ผู้ใช้ <b>${esc(d.seenAs)}</b> · รหัสสถานพยาบาล <b>${esc(d.hospcode || '-')}</b>`
      : `<i class="bi bi-check-circle-fill"></i> เชื่อมต่อสำเร็จ · MySQL/MariaDB ${esc(d.version)} · server เห็นเครื่องนี้เป็น <code>${esc(d.seenAs)}</code>`;
    if (d.hospcode) $('auHcode').textContent = d.hospcode;
    out.innerHTML = (d.ok ? alertBox('success', okMsg)
        : alertBox('danger', `<i class="bi bi-x-circle-fill"></i> เชื่อมต่อได้ แต่อ่านตารางที่จำเป็นไม่ได้: ${d.missing.map(esc).join(', ')} — ${d.source === 'bms' ? 'ตารางเหล่านี้อาจอยู่ในรายการต้องห้ามของ BMS API' : 'ให้สิทธิ์ SELECT เพิ่ม'}`))
      + (/tis620|latin1/i.test(d.charset) ? alertBox('info', `<i class="bi bi-info-circle"></i> server ตั้งชุดตัวอักษรเป็น <code>${esc(d.charset)}</code> — ระบบรองรับแล้ว (สั่ง SET NAMES ให้อัตโนมัติ)`) : '')
      + (d.hospital?.name ? alertBox('light', `<i class="bi bi-hospital"></i> พบชื่อโรงพยาบาลใน HOSxP: <b>${esc(d.hospital.name)}</b>${d.hospital.code ? ` (${esc(d.hospital.code)})` : ''}`) : '')
      + `<div class="table-responsive"><table class="table table-sm su-tbl-res"><thead><tr><th>ตาราง</th><th>ใช้ทำอะไร</th><th>สถานะ</th></tr></thead><tbody>${rows}</tbody></table></div>`;
    nextBtn(2).disabled = !d.ok;
    hxSql();
    if (d.ok) {
      if (!v('fu_host') && d.source !== 'bms') $('fu_host').value = v('hx_host');
      if (!v('st_name') && d.hospital?.name) { $('st_name').value = d.hospital.name; $('st_short').value = d.hospital.name.replace(/^โรงพยาบาล/, 'รพ.'); }
      renderClinics(); renderLabs(); fuSql();
    }
  } catch (err) { out.innerHTML = alertBox('danger', `<i class="bi bi-x-circle-fill"></i> ${esc(err.message)}`); nextBtn(2).disabled = true; }
}));

/* ---------- 3. ฐานบันทึกการติดตาม ---------- */
const fuMode = () => document.querySelector('[name=fumode]:checked').value;
const fuConf = () => ({ host: v('fu_host'), port: v('fu_port'), database: v('fu_db'), user: v('fu_user'), password: $('fu_pass').value, prefix: v('fu_prefix') });
document.querySelectorAll('[name=fumode]').forEach(r => r.addEventListener('change', () => {
  if (fuMode() === 'hos') { $('fu_host').value = v('hx_host'); $('fu_port').value = v('hx_port'); $('fu_db').value = v('hx_db') || 'hos'; $('fu_prefix').value = 'ksk_fu_'; $('fu_auto').checked = false; }
  else { $('fu_db').value = 'ksk_followup'; $('fu_prefix').value = ''; $('fu_auto').checked = true; }
  S.fuOk = false; nextBtn(3).disabled = true; fuSql();
}));
['fu_host', 'fu_port', 'fu_db', 'fu_user', 'fu_pass', 'fu_prefix', 'fu_auto'].forEach(id => $(id).addEventListener('input', () => { S.fuOk = false; nextBtn(3).disabled = true; fuSql(); }));
function fuSql() {
  const u = v('fu_user') || 'followup_app', db = v('fu_db') || 'ksk_followup', p = v('fu_prefix');
  const ip = S.fuSeen || (S.hx?.seenAs ? S.hx.seenAs.split('@')[1] : 'IP_เครื่องที่รันระบบ');
  const ddl = BOOT.ddl.map(x => x.split('{P}').join(p) + ';').join('\n\n');
  const names = ['missed_appt_followup', 'rpst_geo', 'app_users', 'access_log'].map(t => p + t);
  let sql;
  if (fuMode() === 'separate') {
    sql = `-- รันบน server ที่จะเก็บข้อมูล ด้วยบัญชีผู้ดูแล (เปลี่ยนรหัสผ่าน)
CREATE DATABASE IF NOT EXISTS ${db} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER '${u}'@'${ip}' IDENTIFIED BY 'ตั้งรหัสผ่านภาษาอังกฤษยาว-12ตัวขึ้นไป';
GRANT SELECT, INSERT, UPDATE, DELETE${$('fu_auto').checked ? ', CREATE, ALTER, INDEX' : ''} ON ${db}.* TO '${u}'@'${ip}';
FLUSH PRIVILEGES;`;
  } else {
    sql = `-- รันบน server HOSxP ด้วยบัญชีผู้ดูแล — สิทธิ์เขียนเฉพาะ 4 ตาราง (ตารางอื่นของ HOSxP ยังอ่านอย่างเดียว)
GRANT SELECT, INSERT, UPDATE, DELETE ON ${db}.${names[0]} TO '${u}'@'${ip}';
GRANT SELECT, INSERT, UPDATE ON ${db}.${names[1]} TO '${u}'@'${ip}';
GRANT SELECT, INSERT, UPDATE ON ${db}.${names[2]} TO '${u}'@'${ip}';
GRANT SELECT, INSERT ON ${db}.${names[3]} TO '${u}'@'${ip}';   -- log: เพิ่มได้อย่างเดียว ลบ/แก้ไม่ได้
FLUSH PRIVILEGES;`;
  }
  if (!$('fu_auto').checked) sql += `\n\n-- สร้างตาราง (เมื่อไม่ให้ระบบสร้างเอง) — รันก่อนคำสั่ง GRANT ด้านบน\nUSE ${db};\n\n${ddl}`;
  $('fuSqlText').textContent = sql;
}
function fuTableView(rows, mode) {
  return `<div class="table-responsive"><table class="table table-sm su-tbl-res"><thead><tr><th>ตาราง</th><th>ใช้ทำอะไร</th><th>สถานะ</th></tr></thead><tbody>${rows.map(r => {
    let st;
    if (mode === 'create') st = r.ok ? '<span class="text-success"><i class="bi bi-check-circle-fill"></i> พร้อมใช้งาน</span>' : `<span class="text-danger"><i class="bi bi-x-circle-fill"></i> ${esc(r.error)}</span>`;
    else st = r.exists ? `<span class="text-success"><i class="bi bi-check-circle-fill"></i> มีแล้ว</span> <span class="small text-muted">(${Number(r.rows).toLocaleString()} แถว${r.rows ? ' — ใช้ข้อมูลเดิมต่อ' : ''})</span>`
      : r.error ? `<span class="text-danger"><i class="bi bi-x-circle-fill"></i> ${esc(r.error)}</span>` : '<span class="text-muted"><i class="bi bi-dash-circle"></i> ยังไม่มี</span>';
    return `<tr><td><code>${esc(r.table)}</code></td><td>${esc(r.label)}</td><td>${st}</td></tr>`;
  }).join('')}</tbody></table></div>`;
}
$('fuTest').addEventListener('click', () => busy($('fuTest'), async () => {
  const out = $('fuResult');
  try {
    const d = await api('test-fu', fuConf());
    S.fuSeen = d.seenAs ? d.seenAs.split('@')[1] : ''; fuSql();
    const all = d.tables.every(t => t.exists);
    S.fuOk = all; nextBtn(3).disabled = !all;
    out.innerHTML = alertBox('success', `<i class="bi bi-check-circle-fill"></i> เชื่อมต่อสำเร็จ · ${esc(d.version)} · server เห็นเครื่องนี้เป็น <code>${esc(d.seenAs)}</code>`)
      + fuTableView(d.tables, 'test')
      + (all ? '' : alertBox('warning', $('fu_auto').checked ? 'ยังไม่มีตารางครบ — กด <b>สร้างตาราง</b>' : 'ยังไม่มีตารางครบ — ให้ผู้ดูแลฐานข้อมูลรันคำสั่ง SQL (ปุ่มด้านบน) แล้วทดสอบอีกครั้ง'));
  } catch (err) { out.innerHTML = alertBox('danger', `<i class="bi bi-x-circle-fill"></i> ${esc(err.message)}`); fuSql(); $('fuSql').classList.add('show'); }
}));
$('fuCreate').addEventListener('click', () => busy($('fuCreate'), async () => {
  const out = $('fuResult');
  try {
    const d = await api('create-tables', fuConf());
    S.fuOk = d.ok; nextBtn(3).disabled = !d.ok;
    out.innerHTML = (d.ok ? alertBox('success', '<i class="bi bi-check-circle-fill"></i> สร้าง/ตรวจตารางครบแล้ว')
      : alertBox('danger', '<i class="bi bi-x-circle-fill"></i> สร้างตารางบางตารางไม่สำเร็จ — ผู้ใช้อาจไม่มีสิทธิ์ CREATE ให้ผู้ดูแลฐานข้อมูลรันคำสั่ง SQL แทน')) + fuTableView(d.results, 'create');
  } catch (err) { out.innerHTML = alertBox('danger', `<i class="bi bi-x-circle-fill"></i> ${esc(err.message)}`); }
}));

/* ---------- 4. โรงพยาบาลและคลินิก ---------- */
const guessAbbr = nm => {
  const s = nm.toLowerCase();
  if (/เบาหวาน|\bdm\b/.test(s)) return 'DM';
  if (/ความดัน|\bht\b/.test(s)) return 'HT';
  if (/หอบหืด|asthma/.test(s)) return 'AS';
  if (/copd|ปอดอุดกั้น/.test(s)) return 'COPD';
  if (/ไต|ckd/.test(s)) return 'CKD';
  return nm.replace(/^คลินิก/, '').trim().slice(0, 10);
};
function renderClinics() {
  const t = v('clQ').toLowerCase();
  const list = S.clinics.filter(([c, n]) => (c + ' ' + n).toLowerCase().includes(t));
  $('clList').innerHTML = list.map(([c, n]) => `<label><input type="checkbox" class="form-check-input me-1" data-cl="${esc(c)}" ${S.selected.has(c) ? 'checked' : ''}> ${esc(n)} <span class="text-muted">(${esc(c)})</span></label>`).join('')
    || '<div class="text-muted small">ไม่พบคลินิก</div>';
  $('clCount').textContent = `ทั้งหมด ${S.clinics.length} คลินิก · เลือกแล้ว ${S.selected.size}`;
}
function renderSelected() {
  $('clSelTbl').querySelector('tbody').innerHTML = [...S.selected.values()].map(c => `<tr data-code="${esc(c.code)}">
    <td><code>${esc(c.code)}</code></td><td>${esc(c.name)}</td>
    <td><input class="form-control form-control-sm" data-f="abbr" maxlength="12" value="${esc(c.abbr)}"></td>
    <td><input type="color" class="form-control form-control-sm form-control-color" data-f="color" value="${esc(c.color)}"></td>
    <td><button class="btn btn-sm btn-outline-danger" data-rm title="เอาออก"><i class="bi bi-x-lg"></i></button></td></tr>`).join('')
    || '<tr><td colspan="5" class="text-muted small">ยังไม่ได้เลือกคลินิก</td></tr>';
  nextBtn(4).disabled = S.selected.size === 0;
  $('clCount').textContent = `ทั้งหมด ${S.clinics.length} คลินิก · เลือกแล้ว ${S.selected.size}`;
  const htSel = $('ht_clinic'), cur = htSel.value;
  htSel.innerHTML = [...S.selected.values()].map(c => `<option value="${esc(c.code)}">${esc(c.abbr)} — ${esc(c.name)}</option>`).join('');
  const htGuess = [...S.selected.values()].find(c => c.abbr === 'HT');
  htSel.value = !S.htTouched && htGuess ? htGuess.code : (S.selected.has(cur) ? cur : htSel.value);
}
$('clQ').addEventListener('input', renderClinics);
$('clList').addEventListener('change', e => {
  const cb = e.target.closest('[data-cl]'); if (!cb) return;
  const code = cb.dataset.cl, nm = (S.clinics.find(c => c[0] === code) || [code, code])[1];
  if (cb.checked) S.selected.set(code, { code, name: nm, abbr: guessAbbr(nm), color: BOOT.palette[S.selected.size % BOOT.palette.length] });
  else S.selected.delete(code);
  renderSelected(); renderClinics();
});
$('clSelTbl').addEventListener('input', e => {
  const tr = e.target.closest('tr[data-code]'); if (!tr) return;
  const c = S.selected.get(tr.dataset.code); c[e.target.dataset.f] = e.target.value;
  if (e.target.dataset.f === 'abbr') renderSelectedHtOnly();
});
function renderSelectedHtOnly() { const cur = $('ht_clinic').value; renderSelected(); $('ht_clinic').value = cur; }
$('clSelTbl').addEventListener('click', e => {
  const b = e.target.closest('[data-rm]'); if (!b) return;
  S.selected.delete(b.closest('tr').dataset.code); renderSelected(); renderClinics();
});

/* ---------- 5. LAB & ยา ---------- */
const LAB_HINT = {
  FBS: /\b(fbs|fasting\s*blood\s*sugar|fpg)\b|glucose(?!.*urine)/i, HBA1C: /hba1c|\ba1c\b/i,
  CHOL: /^(?!.*(hdl|ldl)).*chol/i, TG: /triglycer|\btg\b/i, HDL: /hdl/i, LDL: /ldl/i,
  CREA: /^(?!.*(urine|clearance|ratio)).*creatinine/i, EGFR: /e-?gfr|\bgfr\b/i, BUN: /\bbun\b|urea\s*nitrogen/i,
  URIC: /uric/i, MALB: /micro\s*-?\s*alb/i, UPCR: /upcr|protein.{0,6}creatinine.{0,6}ratio/i,
};
function renderLabs() {
  $('labCodes').innerHTML = S.labItems.map(([c, n]) => `<option value="${esc(c)}">${esc(n)}</option>`).join('');
  const tb = $('labTbl').querySelector('tbody');
  if (!tb.children.length) {
    tb.innerHTML = Object.entries(BOOT.labs).map(([k, l]) => `<tr data-k="${esc(k)}"><td class="fw-semibold">${esc(l.label)}${l.unit ? ` <span class="text-muted small">${esc(l.unit)}</span>` : ''}</td>
      <td><input class="form-control form-control-sm" data-lab="${esc(k)}" list="labCodes" placeholder="เช่น 3150, 3769"></td><td class="small text-muted" data-names></td></tr>`).join('');
  }
  updateLabNames();
}
function updateLabNames() {
  const map = new Map(S.labItems);
  document.querySelectorAll('[data-lab]').forEach(inp => {
    const codes = inp.value.split(',').map(x => x.trim()).filter(Boolean);
    inp.closest('tr').querySelector('[data-names]').innerHTML = codes.map(c => map.has(c) ? esc(map.get(c)) : `<span class="text-danger">${esc(c)} ไม่พบใน lab_items</span>`).join(' · ');
  });
}
$('labTbl').addEventListener('input', updateLabNames);
$('labSuggest').addEventListener('click', () => {
  let filled = 0;
  document.querySelectorAll('[data-lab]').forEach(inp => {
    if (inp.value.trim()) return;
    const re = LAB_HINT[inp.dataset.lab]; if (!re) return;
    const codes = S.labItems.filter(([, n]) => re.test(n)).slice(0, 6).map(([c]) => c);
    if (codes.length) { inp.value = codes.join(', '); filled++; }
  });
  updateLabNames();
  $('labSuggest').innerHTML = `<i class="bi bi-magic"></i> แนะนำแล้ว ${filled} รายการ — โปรดตรวจทานชื่อในคอลัมน์ขวา`;
});
$('ht_on').addEventListener('change', () => { $('htBox').hidden = !$('ht_on').checked; });
$('ht_clinic').addEventListener('change', () => { S.htTouched = true; });
let drugTimer = null;
$('drugQ').addEventListener('input', () => {
  clearTimeout(drugTimer);
  drugTimer = setTimeout(async () => {
    const q = v('drugQ');
    if (q.length < 2) { $('drugRes').innerHTML = ''; return; }
    try {
      const d = await api('search-drugs', { hosxp: hxConf(), q });
      $('drugRes').innerHTML = d.items.map(x => `<button type="button" data-icode="${esc(x.icode)}" data-name="${esc(x.name)}"><code>${esc(x.icode)}</code> ${esc(x.name)}</button>`).join('') || '<div class="small text-muted p-2">ไม่พบยา</div>';
    } catch (err) { $('drugRes').innerHTML = `<div class="small text-danger p-2">${esc(err.message)}</div>`; }
  }, 350);
});
$('drugRes').addEventListener('click', e => {
  const b = e.target.closest('[data-icode]'); if (!b) return;
  const grp = (b.dataset.name.match(/^[A-Za-z]+/) || [b.dataset.name.split(' ')[0]])[0];
  S.drugs.set(b.dataset.icode, { icode: b.dataset.icode, name: b.dataset.name, group: grp.charAt(0).toUpperCase() + grp.slice(1).toLowerCase() });
  renderDrugs();
});
function renderDrugs() {
  $('drugTbl').querySelector('tbody').innerHTML = [...S.drugs.values()].map(d => `<tr data-icode="${esc(d.icode)}"><td><code>${esc(d.icode)}</code></td><td>${esc(d.name)}</td>
    <td><input class="form-control form-control-sm" value="${esc(d.group)}" maxlength="40"></td>
    <td><button class="btn btn-sm btn-outline-danger" data-rmd><i class="bi bi-x-lg"></i></button></td></tr>`).join('');
}
$('drugTbl').addEventListener('input', e => { const tr = e.target.closest('tr'); S.drugs.get(tr.dataset.icode).group = e.target.value; });
$('drugTbl').addEventListener('click', e => { const b = e.target.closest('[data-rmd]'); if (!b) return; S.drugs.delete(b.closest('tr').dataset.icode); renderDrugs(); });

/* ---------- 6-7. การเข้าสู่ระบบ + สรุป ---------- */
$('au_hosxp').addEventListener('change', () => { $('auHxBox').hidden = !$('au_hosxp').checked; });
function payload() {
  const labs = {};
  document.querySelectorAll('[data-lab]').forEach(i => { labs[i.dataset.lab] = i.value; });
  return {
    hosxp: hxConf(),
    followup: { ...fuConf(), autoCreate: $('fu_auto').checked },
    site: {
      appName: v('st_app'), hospitalName: v('st_name'), hospitalCode: S.hx?.hospcode || S.hx?.hospital?.code || '', shortName: v('st_short'), footer: v('st_footer'),
      clinics: [...S.selected.values()].map(c => ({ code: c.code, abbr: c.abbr, name: c.name.replace(/^คลินิก/, '').trim() || c.name, color: c.color })),
      labs,
      htCheck: { enabled: $('ht_on').checked, clinic: $('ht_clinic').value, icd: v('ht_icd'), drugs: [...S.drugs.values()].map(d => ({ icode: d.icode, group: d.group })) },
      area: { label: v('ar_label'), chw: v('ar_chw'), amp: v('ar_amp') },
    },
    auth: hxSrc() === 'bms' ? { modes: ['bms', 'local'], allowPositions: v('au_pos') }
      : { modes: $('au_hosxp').checked ? ['hosxp', 'local'] : ['local'], allowGroups: v('au_groups'), allowUsers: v('au_users') },
    admin: { username: v('ad_user'), name: v('ad_name'), password: $('ad_pass').value },
  };
}
document.querySelector('[data-step="6"] [data-next]').addEventListener('click', e => {
  const m = $('adMsg');
  if (!/^[A-Za-z0-9._-]{3,50}$/.test(v('ad_user'))) { e.stopImmediatePropagation(); go(6); return msg(m, 'ชื่อผู้ใช้ผู้ดูแลใช้ได้เฉพาะ a-z 0-9 . _ - ยาว 3–50 ตัว', false); }
  if ($('ad_pass').value.length < 10) { e.stopImmediatePropagation(); go(6); return msg(m, 'รหัสผ่านผู้ดูแลต้องยาวอย่างน้อย 10 ตัว', false); }
  if ($('ad_pass').value !== $('ad_pass2').value) { e.stopImmediatePropagation(); go(6); return msg(m, 'ยืนยันรหัสผ่านไม่ตรงกัน', false); }
  m.textContent = '';
}, true);
function renderSummary() {
  const p = payload(), nLab = Object.values(p.site.labs).filter(x => x.trim()).length;
  const row = (k, val) => `<tr><th>${k}</th><td>${val}</td></tr>`;
  $('summary').innerHTML = `<table class="table table-sm kv-sum"><tbody>
    ${row('HOSxP', p.hosxp.source === 'bms' ? `BMS Session API · รหัสสถานพยาบาล <b>${esc(S.hx?.hospcode || '-')}</b> · ${S.hx?.dialect === 'pg' ? 'PostgreSQL' : 'MySQL/MariaDB'}`
      : `<code>${esc(p.hosxp.user)}@${esc(p.hosxp.host)}:${esc(p.hosxp.port)}/${esc(p.hosxp.database)}</code>`)}
    ${row('ที่เก็บบันทึกการติดตาม', `${fuMode() === 'separate' ? 'ฐานแยก' : 'ตารางในฐาน HOSxP'} — <code>${esc(p.followup.user)}@${esc(p.followup.host)}:${esc(p.followup.port)}/${esc(p.followup.database)}</code>${p.followup.prefix ? ` คำนำหน้า <code>${esc(p.followup.prefix)}</code>` : ''}`)}
    ${row('โรงพยาบาล', `${esc(p.site.hospitalName || '-')} (${esc(p.site.shortName || '-')})`)}
    ${row('คลินิกหลัก', p.site.clinics.map(c => `<span class="badge me-1" style="background:${esc(c.color)}">${esc(c.abbr)}</span>${esc(c.name)} <code>${esc(c.code)}</code>`).join('<br>'))}
    ${row('รหัส LAB', `${nLab} จาก ${Object.keys(p.site.labs).length} รายการ`)}
    ${row('ตรวจคลินิกความดัน', p.site.htCheck.enabled ? `เปิด — ${esc(p.site.htCheck.icd)} · ยา ${p.site.htCheck.drugs.length} รายการ` : 'ปิด')}
    ${row('การเข้าสู่ระบบ', p.auth.modes.includes('bms') ? `เปิดจาก HOSxP${p.auth.allowPositions ? ` (ตำแหน่ง: ${esc(p.auth.allowPositions)})` : ''} + บัญชีสำรอง <code>${esc(p.admin.username)}</code>` : (p.auth.modes.includes('hosxp') ? 'บัญชี HOSxP' + (p.auth.allowGroups ? ` (กลุ่ม: ${esc(p.auth.allowGroups)})` : '') + (p.auth.allowUsers ? ` (ผู้ใช้: ${esc(p.auth.allowUsers)})` : '') + ' + ' : '') + `บัญชีสำรอง <code>${esc(p.admin.username)}</code>`)}
  </tbody></table>`;
}
$('saveBtn').addEventListener('click', () => busy($('saveBtn'), async () => {
  try {
    const d = await api('save', payload());
    $('doneNote').textContent = d.portChanged ? 'มีการเปลี่ยนพอร์ต — รีสตาร์ทเซิร์ฟเวอร์เพื่อใช้พอร์ตใหม่' : 'ถ้าต้องการแก้ค่าภายหลัง แก้ไฟล์ใน config/ แล้วรีสตาร์ทเซิร์ฟเวอร์';
    go('done');
  } catch (err) { msg($('saveMsg'), err.message, false); }
}));

go(1);
})();
