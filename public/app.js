/* Smart Follow-up — สคริปต์ฝั่งเบราว์เซอร์ (ข้อมูลตั้งต้นอ่านจาก <script id="boot">) */
(() => {
'use strict';
const BOOT = JSON.parse(document.getElementById('boot').textContent);
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* เรียก API: แนบ CSRF token ทุก POST, เซสชันหมด -> ไปหน้า login */
async function api(path, opts = {}) {
  const res = await fetch(path, { credentials: 'same-origin', ...opts,
    headers: { 'X-CSRF-Token': BOOT.csrf, Accept: 'application/json', ...(opts.headers || {}) } });
  const d = await res.json().catch(() => ({ error: 'เซิร์ฟเวอร์ตอบกลับไม่ถูกต้อง' }));
  if (res.status === 401) { alert(d.error || 'กรุณาเข้าสู่ระบบใหม่'); location.href = window.KSK_LOGIN_URL || 'login'; throw new Error(d.error); }
  if (!res.ok || d.error) throw new Error(d.error || 'ทำรายการไม่สำเร็จ');
  return d;
}

/* ===== ตัวกรองด้านบน ===== */
const clUpd = () => { $('clOtherN').textContent = document.querySelectorAll('input.cl-other:checked').length; };
$('clAll').addEventListener('click', () => {
  const cbs = [...document.querySelectorAll('input[name="clinic[]"]')], all = cbs.every(c => c.checked);
  cbs.forEach(c => c.checked = !all); clUpd();
});
$('clMain').addEventListener('click', () => {
  document.querySelectorAll('input[name="clinic[]"]').forEach(c => c.checked = c.classList.contains('btn-check'));
  clUpd();
});
document.querySelectorAll('input.cl-other').forEach(c => c.addEventListener('change', clUpd));
$('clSearch').addEventListener('input', e => {
  const t = e.target.value.trim().toLowerCase();
  document.querySelectorAll('input.cl-other').forEach(c => c.closest('.cl-item').style.display = c.dataset.n.includes(t) ? '' : 'none');
});
['mdE', 'mdL', 'mdN'].forEach(id => $(id).addEventListener('change', e => {
  if (!$('mdE').checked && !$('mdL').checked && !$('mdN').checked) e.target.checked = true;   // ต้องเลือกอย่างน้อย 1 นิยาม
}));
$('dClear').addEventListener('click', () => { $('d1').value = ''; $('d2').value = ''; });

/* ===== กราฟ ===== */
Chart.defaults.font.family = "'Prompt', sans-serif";
const totalsPlugin = { id: 'totals', afterDatasetsDraw(chart) {
  const ctx = chart.ctx; ctx.save(); ctx.font = '500 11px Prompt'; ctx.fillStyle = '#14324a'; ctx.textAlign = 'center';
  chart.data.labels.forEach((_, i) => {
    let tot = 0, top = null;
    chart.data.datasets.forEach((ds, di) => {
      const v = ds.data[i] || 0; tot += v;
      const el = chart.getDatasetMeta(di).data[i];
      if (v > 0 && el && (top === null || el.y < top)) top = el.y;
    });
    if (tot > 0 && top !== null) ctx.fillText(tot.toLocaleString(), chart.getDatasetMeta(0).data[i].x, top - 5);
  });
  ctx.restore();
} };
Chart.getChart?.($('trend'))?.destroy();
new Chart($('trend'), {
  type: 'bar',
  data: { labels: BOOT.chart.labels, datasets: BOOT.chart.datasets },
  options: { responsive: true, maintainAspectRatio: false, layout: { padding: { top: 16 } },
    plugins: { legend: { position: 'top', align: 'end', labels: { boxWidth: 12, boxHeight: 12 } } },
    scales: { x: { stacked: true, grid: { display: false } }, y: { stacked: true, beginAtZero: true } } },
  plugins: [totalsPlugin]
});
Chart.getChart?.($('donut'))?.destroy();
new Chart($('donut'), {
  type: 'doughnut',
  data: {
    labels: ['ตรงนัด', 'มาก่อน', 'มาหลัง', 'ไม่มาตามนัด', 'ยังไม่ถึงกำหนด'],
    datasets: [{ data: BOOT.donut.data, backgroundColor: ['#1fa971', '#3b82f6', '#f59a3c', '#e5484d', '#c3c9d3'], borderWidth: 2 }]
  },
  options: { responsive: true, maintainAspectRatio: false, cutout: '62%', plugins: { legend: { display: false } } },
  plugins: [{ id: 'center', afterDraw(chart) {
    const a = chart.chartArea, ctx = chart.ctx, x = (a.left + a.right) / 2, y = (a.top + a.bottom) / 2;
    ctx.save(); ctx.textAlign = 'center'; ctx.fillStyle = '#14324a';
    ctx.font = '600 16px Prompt'; ctx.fillText(BOOT.donut.total.toLocaleString(), x, y);
    ctx.font = '12px Prompt'; ctx.fillStyle = '#6b7a8c'; ctx.fillText('นัด', x, y + 16); ctx.restore();
  } }]
});

/* ===== popup รายละเอียดผู้ป่วย ===== */
const ptModal = new bootstrap.Modal($('ptModal'));
const FU = BOOT.FU;
let curRow = null, fuChanged = false;
const todayStr = () => { const t = new Date(); return t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0'); };
const lsGet = k => { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };
const num = v => { const n = parseFloat(v); return isNaN(n) ? null : n; };
const thD = v => { const m = String(v || '').substring(0, 10).split('-'); return m.length < 3 ? '-' : `${m[2]}/${m[1]}/${parseInt(m[0], 10) + 543}`; };
const daysAgo = iso => Math.max(0, Math.floor((Date.now() - new Date(iso + 'T00:00:00').getTime()) / 86400000));
const show = x => (x === null || x === undefined || x === '') ? '-' : esc(x);

const FU_ICON = { 'โทรศัพท์': 'bi-telephone-fill text-primary', 'LINE': 'bi-chat-dots-fill text-success', 'SMS': 'bi-chat-text-fill text-info',
                  'เยี่ยมบ้าน/อสม.': 'bi-house-heart-fill text-danger', 'จดหมาย': 'bi-envelope-fill text-secondary' };
function fuSection(list, ready) {
  const cnt = list.length, done = Math.min(cnt, FU.target), pct = done / FU.target * 100;
  const opt = a => '<option value="">เลือก</option>' + a.map(x => `<option>${esc(x)}</option>`).join('');
  const rsCls = r => { const i = FU.results.indexOf(r); return i === 0 ? 'rs-ok' : (i === 1 || i === 2) ? 'rs-warn' : 'rs-bad'; };
  const hist = list.map((f, i) => `<tr>
      <td class="text-center">${i + 1}</td><td class="text-center text-nowrap">${esc(thD(f.followup_date))}</td>
      <td class="text-nowrap"><i class="bi ${FU_ICON[f.method] || 'bi-telephone'} me-1"></i>${esc(f.method)}</td>
      <td class="text-center"><span class="rs ${rsCls(f.result)}">${esc(f.result)}</span></td>
      <td class="text-center text-nowrap">${f.new_appt_date ? esc(thD(f.new_appt_date)) : '-'}</td>
      <td class="text-center">${esc(f.staff || '-')}${f.created_by ? `<div class="small text-muted">บันทึกโดย ${esc(f.created_by)}</div>` : ''}</td><td>${esc(f.note || '')}</td>
      <td class="text-center">${BOOT.isAdmin || f.created_by === BOOT.me
        ? `<button class="btn btn-sm btn-danger py-0 px-2" title="ลบ" data-fu-del="${esc(f.id)}"><i class="bi bi-trash3"></i></button>`
        : '<i class="bi bi-lock text-muted" title="ลบได้เฉพาะผู้บันทึกหรือผู้ดูแลระบบ"></i>'}</td></tr>`).join('');
  return `<div class="mp">
    <div class="mp-h mp-blue"><i class="bi bi-clipboard2-check"></i> การติดตามนัด
      <span class="badge-fu ${pct >= 100 ? 'full' : ''}">${done}/${FU.target} ครั้ง · ${pct.toFixed(2)}%</span>
      <div class="progress flex-fill ms-2" style="height:10px;background:rgba(255,255,255,.55)"><div class="progress-bar ${pct >= 100 ? 'bg-success' : ''}" style="width:${pct}%;${pct < 100 ? 'background:#2dd4a7' : ''}"></div></div></div>
    <div class="p-2">${cnt
      ? `<div class="table-responsive"><table class="table table-sm table-bordered"><thead><tr><th>#</th><th>วันที่ติดตาม</th><th>ช่องทาง</th><th>ผลการติดตาม</th><th>นัดใหม่</th><th>ผู้ติดตาม</th><th>หมายเหตุ</th><th>ลบ</th></tr></thead><tbody>${hist}</tbody></table></div>`
      : '<div class="text-muted small text-center py-2">ยังไม่มีบันทึกการติดตาม</div>'}</div>
    ${ready ? `<div class="fu-form">
      <div class="fw-semibold mb-2" style="color:#0f4c9a"><i class="bi bi-plus-circle-fill me-1"></i> บันทึกการติดตามนัด</div>
      <div class="d-flex flex-wrap gap-2 align-items-end">
        <div style="width:150px"><label>วันที่ติดตาม <b>*</b></label><input type="date" id="fuDate" class="form-control form-control-sm" value="${todayStr()}"></div>
        <div style="width:130px"><label>ช่องทาง <b>*</b></label><select id="fuMethod" class="form-select form-select-sm">${opt(FU.methods)}</select></div>
        <div style="width:190px"><label>ผลการติดตาม <b>*</b></label><select id="fuResult" class="form-select form-select-sm">${opt(FU.results)}</select></div>
        <div style="width:150px"><label>วันนัดใหม่</label><input type="date" id="fuNew" class="form-control form-control-sm"></div>
        <div style="width:120px"><label>ผู้ติดตาม</label><input id="fuStaff" maxlength="100" class="form-control form-control-sm" value="${esc(lsGet('fuStaff'))}"></div>
        <div class="flex-grow-1" style="min-width:130px"><label>หมายเหตุ</label><input id="fuNote" maxlength="500" class="form-control form-control-sm"></div>
        <button class="btn btn-save" data-fu-save><i class="bi bi-floppy me-1"></i> บันทึก</button>
      </div>
      <div class="fu-err" id="fuErr"></div></div>`
      : '<div class="fu-err m-2">ยังบันทึกการติดตามไม่ได้ (เชื่อมฐานข้อมูลการติดตามไม่สำเร็จ)</div>'}
  </div>`;
}

async function fuPost(action, data) {
  const d = await api('api/followup/' + action, { method: 'POST', body: new URLSearchParams({ hn: curRow.hn, fy: FU.fy, ...data }) });
  $('fuBox').innerHTML = fuSection(d.followups, FU.ready);
  fuChanged = true;
}
$('ptBody').addEventListener('click', async e => {
  const save = e.target.closest('[data-fu-save]'), del = e.target.closest('[data-fu-del]');
  try {
    if (save) {
      const g = id => $(id).value;
      if (!g('fuDate') || !g('fuMethod') || !g('fuResult')) throw new Error('กรุณากรอกข้อมูลให้ครบด้วย');
      lsSet('fuStaff', g('fuStaff'));
      save.disabled = true;
      await fuPost('add', { followup_date: g('fuDate'), method: g('fuMethod'), result: g('fuResult'),
                            new_appt_date: g('fuNew'), staff: g('fuStaff'), note: g('fuNote') });
    } else if (del && confirm('ลบบันทึกการติดตามนี้?')) {
      await fuPost('del', { id: del.dataset.fuDel });
    }
  } catch (err) {
    const el = $('fuErr');
    if (el) el.textContent = err.message; else alert(err.message);
    if (save) save.disabled = false;
  }
});
$('ptModal').addEventListener('hidden.bs.modal', () => {
  if (fuChanged) (window.KSK_RELOAD || (() => location.reload()))();   // รีเฟรชเพื่ออัปเดต KPI และแถบความคืบหน้า (SPA: ไม่โหลดหน้าใหม่ทั้งหมด)
});

const LAB = BOOT.labs;   // [[key, ชื่อ, หน่วย]] ตามที่ตั้งใน site.json
/* เกณฑ์ "ควรส่งต่อแพทย์ก่อนโทรตามนัด" — ปรับได้ตามนโยบาย */
const ALERT = { sbp: 180, dbp: 110, fbs: 300, hba1c: 10, egfrLt: 15, crea: 5 };

/* ส่วนตรวจเงื่อนไขคลินิกความดัน (HT) */
function htSection(ht) {
  if (!ht) return '';
  const hd = b => `<div class="mp-h mp-blue flex-wrap"><i class="bi bi-capsule"></i> ตรวจเงื่อนไขคลินิกความดัน (HT) — มารับบริการก่อนนัด ${b}
    <span class="small fw-normal ms-2" style="opacity:.9">ต้องมี ${esc(BOOT.htIcd)} (หลัก/ร่วม) และได้รับยา ${BOOT.htDrugs.map(esc).join(' / ')} อย่างใดอย่างหนึ่ง</span></div>`;
  if (!ht.appts.length) return `<div class="mp mb-3">${hd('')}<div class="text-muted small text-center p-3">ไม่พบการมารับบริการก่อนนัดของคลินิกความดันในช่วงที่เลือก</div></div>`;
  const badge = `<span class="badge-fu ${ht.n_pass === ht.n_early ? 'full' : ''}">ผ่าน ${ht.n_pass}/${ht.n_early} นัด</span>`;
  const rows = ht.appts.map(a => {
    const vs = a.visits.length ? a.visits : [null];
    return vs.map((v, i) => {
      const first = i === 0 ? `<td rowspan="${vs.length}" class="text-center text-nowrap">${thD(a.nextdate)}</td><td rowspan="${vs.length}" class="text-center text-nowrap">${thD(a.nv)}<div class="small text-muted">ก่อนนัด ${esc(a.days)} วัน</div></td>` : '';
      if (!v) return `<tr>${first}<td colspan="5" class="text-muted text-center">ไม่พบ visit ในวันที่มาจริง</td></tr>`;
      const dx = v.i10 ? `<span class="rs rs-ok">${esc(BOOT.htIcd)} (${esc(v.i10)})</span>` : `<span class="rs rs-bad">ไม่มี ${esc(BOOT.htIcd)}</span>`;
      const oth = v.others.length ? `<div class="small text-muted">${v.others.map(esc).join(', ')}</div>` : '';
      const dr = v.drugs.length ? v.drugs.map(d => `<span class="rs rs-ok" title="${esc(d.name)}">${esc(d.grp)}</span>`).join(' ') : '<span class="rs rs-bad">ไม่ได้รับยาที่กำหนด</span>';
      const res = v.pass ? '<span class="rs rs-ok"><i class="bi bi-check-lg"></i> ผ่านเงื่อนไข</span>'
                         : `<span class="rs rs-bad"><i class="bi bi-x-lg"></i> ไม่ผ่าน</span><div class="small" style="color:#b91c1c">${v.why.map(esc).join(' · ')}</div>`;
      return `<tr>${first}<td class="text-center">${esc(v.vn)}</td><td class="text-center">${v.ht ? '<i class="bi bi-check-lg text-success"></i>' : '<i class="bi bi-x-lg text-danger"></i>'}</td><td>${dx}${oth}</td><td>${dr}</td><td>${res}</td></tr>`;
    }).join('');
  }).join('');
  return `<div class="mp mb-3">${hd(badge)}<div class="table-responsive"><table class="table table-sm table-bordered mb-0">
    <thead><tr><th>วันนัด</th><th>มาจริง</th><th>VN</th><th>visit คลินิก HT</th><th>วินิจฉัย</th><th>ยาที่ได้รับ</th><th>ผล</th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
}

function renderDetail(d, row) {
  const v = d.vital, labs = d.labs || {}, c = d.contact;
  const alerts = [];
  if (v && (num(v.bps) >= ALERT.sbp || num(v.bpd) >= ALERT.dbp)) alerts.push(`ความดัน ${v.bps}/${v.bpd}`);
  const L = k => labs[k] ? num(labs[k].res) : null;
  if (L('FBS') !== null && L('FBS') >= ALERT.fbs) alerts.push(`FBS ${L('FBS')}`);
  if (L('HBA1C') !== null && L('HBA1C') >= ALERT.hba1c) alerts.push(`HbA1c ${L('HBA1C')}`);
  if (L('EGFR') !== null && L('EGFR') < ALERT.egfrLt) alerts.push(`eGFR ${L('EGFR')}`);
  if (L('CREA') !== null && L('CREA') >= ALERT.crea) alerts.push(`Creatinine ${L('CREA')}`);
  const visited = v && v.vstdate && String(v.vstdate).substring(0, 10) > row.last;

  let h = `<div class="row g-3 mb-3">
    <div class="col-6 col-lg-3"><div class="sc sc-blue"><i class="bi bi-hospital"></i><div><div class="t">คลินิก</div><div class="m">${esc(row.clinic)}</div><div class="s">${esc(row.clinicName)}</div></div></div></div>
    <div class="col-6 col-lg-3"><div class="sc sc-blue"><i class="bi bi-calendar3"></i><div><div class="t">นัดแรกที่ขาด</div><div class="m">${thD(row.first)}</div><div class="s">(${daysAgo(row.first)} วันที่แล้ว)</div></div></div></div>
    <div class="col-6 col-lg-3"><div class="sc sc-orange"><i class="bi bi-calendar-event"></i><div><div class="t">นัดล่าสุดที่ขาด</div><div class="m">${thD(row.last)}</div><div class="s">(${daysAgo(row.last)} วันที่แล้ว)</div></div></div></div>
    <div class="col-6 col-lg-3"><div class="sc sc-green"><i class="bi bi-arrow-left-right"></i><div><div class="t">มาก่อน / มาหลัง / ไม่มา</div><div class="s mt-1"><b>มาก่อน ${esc(row.early)}</b> | <b>มาหลัง ${esc(row.late)}</b> | <b>ไม่มา ${esc(row.noshow || 0)}</b> ครั้ง</div></div></div></div>
  </div>`;

  if (visited || alerts.length) {
    const col = visited && alerts.length ? 'col-md-6' : 'col-12';
    h += `<div class="row g-3 mb-3">
      ${visited ? `<div class="${col}"><div class="al al-ok"><i class="bi bi-check-circle-fill"></i><div><div class="tt">อาจมารับบริการเองแล้ว</div><div class="ss">พบการมารับบริการล่าสุดเมื่อ ${thD(v.vstdate)} (หลังนัดล่าสุดที่ขาด)</div></div></div></div>` : ''}
      ${alerts.length ? `<div class="${col}"><div class="al al-bad"><i class="bi bi-exclamation-circle-fill"></i><div><div class="tt">ค่าผิดปกติ ควรส่งต่อแพทย์</div><div class="ss">${alerts.map(esc).join(' · ')}</div></div></div></div>` : ''}
    </div>`;
  }

  if (BOOT.htAbbr && row.clinic === BOOT.htAbbr) h += htSection(d.ht);
  const VT = (ic, k, val, unit, cls) => `<div class="col-4"><div class="vt vt-${cls}"><div><i class="bi ${ic} me-1"></i><span class="k">${k}</span></div><div class="n">${show(val)}</div><div class="u">${unit}</div></div></div>`;
  const vital = !v ? '<div class="text-muted small text-center p-3">ไม่พบการบันทึกสัญญาณชีพ</div>'
    : `<div class="row g-2 p-2">
        ${VT('bi-heart-fill', 'ความดัน', (v.bps ?? '-') + '/' + (v.bpd ?? '-'), 'mmHg', 'blue')}
        ${VT('bi-activity', 'ชีพจร', v.pulse, 'ครั้ง/นาที', 'green')}
        ${VT('bi-wind', 'หายใจ', v.rr, 'ครั้ง/นาที', 'orange')}
        ${VT('bi-thermometer-half', 'อุณหภูมิ', v.temperature, '°C', 'green')}
        ${VT('bi-droplet-fill', 'SpO₂', v.spo2, '%', 'blue')}
        ${VT('bi-speedometer2', 'น้ำหนัก', v.bw, 'กก.', 'orange')}
        ${VT('bi-rulers', 'ส่วนสูง', v.height, 'ซม.', 'blue')}
        ${VT('bi-person-fill', 'BMI', v.bmi, 'กก./ม²', 'green')}
        ${VT('bi-arrows-expand', 'รอบเอว', v.waist, 'ซม.', 'orange')}</div>`;
  h += `<div class="row g-3 mb-3">
    <div class="col-lg-8"><div id="fuBox">${fuSection(d.followups || [], FU.ready && d.fu_ready !== false)}</div></div>
    <div class="col-lg-4"><div class="mp" style="border-color:#bfe8d1"><div class="mp-h mp-green"><i class="bi bi-heart-pulse-fill"></i> สัญญาณชีพ (ล่าสุด)${v ? ` <span class="small fw-normal ms-1">${thD(v.vstdate)}</span>` : ''}</div>${vital}</div></div>
  </div>`;

  const labDates = Object.values(labs).map(x => String(x.dt || '').substring(0, 10)).filter(Boolean).sort();
  const labRows = LAB.filter(x => labs[x[0]]).map(x => {
    const r = labs[x[0]];
    return `<tr><td class="fw-semibold">${x[1]}</td><td>${esc(r.res)} <span class="text-muted small">${x[2]}</span></td><td class="text-center">${thD(r.dt)}</td></tr>`;
  }).join('');
  const lab = `<div class="mp"><div class="mp-h mp-blue"><i class="bi bi-eyedropper"></i> ผล LAB ${labDates.length ? `(ล่าสุด ${thD(labDates[labDates.length - 1])})` : ''}</div>
    ${labRows ? `<table class="table table-sm table-bordered mb-0"><thead><tr><th>รายการ</th><th>ผล</th><th>วันที่</th></tr></thead><tbody>${labRows}</tbody></table>`
              : '<div class="text-muted small text-center p-3">ไม่พบผล LAB</div>'}</div>`;

  let contact;
  if (!c) contact = '<div class="mp"><div class="mp-h mp-blue"><i class="bi bi-telephone-fill"></i> ข้อมูลติดต่อ</div><div class="text-muted small text-center p-3">ไม่พบข้อมูลผู้ป่วย</div></div>';
  else {
    const rows = (c.channels || []).map(x => x.valid
      ? `<div class="ph-row"><div class="lb">${esc(x.label)}</div><div><i class="bi bi-telephone-fill text-primary me-1"></i><span class="fw-semibold text-success">${esc(x.value)}</span></div><a class="call" href="tel:${esc(x.value)}"><i class="bi bi-telephone-fill"></i></a></div>`
      : `<div class="ph-row bad"><div class="lb">${esc(x.label)}</div><div><i class="bi bi-person-fill me-1"></i><span class="fw-semibold" style="color:#b91c1c">${esc(x.value)}</span><div class="small" style="color:#b91c1c">เบอร์ไม่ถูกต้อง</div></div><i class="bi bi-exclamation-triangle-fill ms-auto" style="color:#e5484d;font-size:1.4rem"></i></div>`).join('');
    contact = `<div class="mp"><div class="mp-h mp-blue"><i class="bi bi-telephone-fill"></i> ข้อมูลติดต่อ</div>
      <div class="row g-2 p-2">
        <div class="col-lg-6"><table class="table table-sm table-bordered kv mb-0"><tbody>
          <tr><th>ชื่อ-สกุล</th><td>${esc(c.name)}</td></tr>
          <tr><th>เพศ / อายุ</th><td>${c.sex == 1 ? 'ชาย' : c.sex == 2 ? 'หญิง' : '-'} / ${show(c.age_y)} ปี</td></tr>
          <tr><th>ที่อยู่</th><td>${show(c.address)}</td></tr>
          <tr><th>อีเมล</th><td>${show(c.email)}</td></tr>
          <tr><th>ผู้ติดต่อ</th><td>${show(c.informname)}${c.informrelation ? ' (' + esc(c.informrelation) + ')' : ''}</td></tr>
          <tr><th>LINE OA</th><td>${c.n_line_token > 0 ? '<i class="bi bi-chat-dots-fill text-success me-1"></i>มี token' : 'ไม่มี'}</td></tr>
        </tbody></table></div>
        <div class="col-lg-6"><div style="border:1px solid #cfe0f3;border-radius:8px;overflow:hidden;height:100%">
          <div class="fw-semibold px-3 py-2" style="background:#e3efff;color:#0f4c9a"><i class="bi bi-telephone-fill me-1"></i> ช่องทางติดต่อ / เบอร์โทร</div>
          ${rows || '<div class="text-muted small p-3">ไม่มีเบอร์ติดต่อ</div>'}
          <div class="small text-muted px-3 py-2">เบอร์ที่ซ้ำกันรวมเป็นช่องทางเดียว · ข้อมูลญาติในระบบมี ${esc(c.n_relative)} แถว</div>
        </div></div>
      </div></div>`;
  }
  h += `<div class="row g-3"><div class="col-lg-5">${lab}</div><div class="col-lg-7">${contact}</div></div>`;
  return h;
}

document.querySelector('#tbl tbody').addEventListener('click', async e => {
  const tr = e.target.closest('tr.clickable');
  if (!tr) return;
  const row = tr.dataset;
  $('ptTitle').textContent = 'รายละเอียดผู้ป่วย : ' + (row.name || '');
  $('ptSub').textContent = '(HN : ' + row.hn + ')';
  const body = $('ptBody');
  body.innerHTML = '<div class="text-center text-muted py-5"><div class="spinner-border spinner-border-sm me-2"></div>กำลังโหลด...</div>';
  ptModal.show();
  try {
    curRow = row;
    const qs = new URLSearchParams(window.KSK_QS ? window.KSK_QS() : location.search);   // ส่งตัวกรองปัจจุบัน (ช่วงวันที่/เกณฑ์วัน) ไปด้วย
    const form = new URLSearchParams();
    for (const k of ['grace', 'd1', 'd2']) if (qs.has(k)) form.set(k, qs.get(k));
    form.set('hn', row.hn); form.set('fy', FU.fy); form.set('ht', BOOT.htAbbr && row.clinic === BOOT.htAbbr ? '1' : '0');
    const d = await api('api/detail', { method: 'POST', body: form });   // HN ส่งใน body ไม่อยู่ใน URL
    body.innerHTML = renderDetail(d, row);
  } catch (err) {
    body.innerHTML = '<div class="alert alert-danger">โหลดข้อมูลไม่สำเร็จ: ' + esc(err.message) + '</div>';
  }
});

/* ===== แผนที่สรุปยอดรายหน่วยบริการ ===== */
const RPM = BOOT.RPM;
let rpMap = null, rpEdit = false, rpPending = null, rpPoly = null;
const rpLayer = {};
const rpMax = Math.max(1, ...RPM.units.map(u => u.n_hn));
const rpColor = n => n === 0 ? '#9aa8b6' : n >= rpMax * .66 ? '#e5484d' : n >= rpMax * .33 ? '#f59a3c' : '#2f80ed';
const rpIcon = u => {
  const s = Math.round(Math.max(36, Math.min(80, 28 + Math.sqrt(u.n_hn) * 7)));
  return L.divIcon({ className: '', iconSize: [s, s], iconAnchor: [s / 2, s / 2],
    html: `<div class="rp-pin" style="width:${s}px;height:${s}px;background:${rpColor(u.n_hn)};${u.approx ? 'border-style:dashed;' : ''}">${u.n_hn}</div>` });
};
const rpPopup = u => {
  const cl = Object.entries(u.clinic || {}).map(([k, v]) => `<span class="badge bg-secondary me-1">${esc(k)} ${v}</span>`).join('') || '-';
  return `<div style="min-width:190px"><b>${esc(u.name)}</b><div class="small text-muted">ต.${esc(u.tmb)}</div>
    <div class="mt-1">ผู้ป่วยขาดนัด <b>${u.n_hn}</b> ราย (${u.appt} นัด)</div><div class="small my-1">${cl}</div>
    <div class="small">ยังไม่ได้ติดตาม <b>${u.fu_none}</b> ราย</div>
    <div class="small mt-1 text-primary"><i class="bi bi-hand-index-thumb"></i> คลิกหมุดเพื่อดูรายชื่อ</div>
    ${u.approx ? '<div class="small mt-1" style="color:#a16207">ตำแหน่งโดยประมาณ (กลางตำบล) — เปิด "ปรับตำแหน่งหมุด" แล้วลากไปที่ตั้งจริงเพื่อบันทึก</div>' : ''}</div>`;
};
const rpTmbTotals = () => { const t = {}; RPM.units.forEach(u => t[u.tmb] = (t[u.tmb] || 0) + u.n_hn); return t; };
/* จุดกึ่งกลางพื้นที่ (shoelace) ของวงนอกที่ใหญ่ที่สุด -> [lat, lng] */
function rpCentroid(geom) {
  const rings = geom.type === 'Polygon' ? [geom.coordinates[0]] : geom.coordinates.map(p => p[0]);
  const ring = rings.reduce((b, r) => r.length > b.length ? r : b, []);
  let a = 0, cx = 0, cy = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [x1, y1] = ring[j], [x2, y2] = ring[i], f = x1 * y2 - x2 * y1;
    a += f; cx += (x1 + x2) * f; cy += (y1 + y2) * f;
  }
  a /= 2;
  return a ? [cy / (6 * a), cx / (6 * a)] : [ring[0][1], ring[0][0]];
}
function rpDefaultPos() {
  if (!RPM.tmbGeo) return;
  const byTmb = {};
  RPM.units.forEach(u => (byTmb[u.tmb] = byTmb[u.tmb] || []).push(u));
  RPM.tmbGeo.features.forEach(f => {
    const us = byTmb[f.properties.tmbname]; if (!us) return;
    const c = rpCentroid(f.geometry);
    us.forEach((u, i) => {
      if (u.lat === null) { u.lat = c[0]; u.lng = c[1] + (i - (us.length - 1) / 2) * 0.02; u.approx = true; }
    });
  });
}
function rpDrawPoly() {
  if (!RPM.tmbGeo) { const w = $('rpPolyWrap'); if (w) w.style.display = 'none'; return; }
  const tot = rpTmbTotals(), mx = Math.max(1, ...Object.values(tot));
  rpPoly = L.geoJSON(RPM.tmbGeo, {
    style: f => { const n = tot[f.properties.tmbname] || 0;
      return { color: '#0f4c9a', weight: 1.5, fillColor: n ? '#e5484d' : '#9aa8b6', fillOpacity: n ? 0.12 + 0.43 * n / mx : 0.08 }; },
    onEachFeature: (f, l) => l.bindTooltip(`ต.${esc(f.properties.tmbname)}: ${tot[f.properties.tmbname] || 0} ราย`, { sticky: true })
  }).addTo(rpMap);
  rpPoly.bringToBack();
  const sw = $('rpPolyOn');
  if (sw) sw.addEventListener('change', () => { sw.checked ? (rpPoly.addTo(rpMap), rpPoly.bringToBack()) : rpPoly.remove(); });
}
async function rpSave(u, lat, lng) {
  await api('api/rpstgeo', { method: 'POST', body: new URLSearchParams({ code: u.code, lat, lng }) });
  u.lat = lat; u.lng = lng; u.approx = false;
}
function rpPlace(u) {
  if (rpLayer[u.code]) rpLayer[u.code].remove();
  const m = L.marker([u.lat, u.lng], { icon: rpIcon(u), draggable: rpEdit, title: u.name }).addTo(rpMap)
    .bindTooltip(() => rpPopup(u), { direction: 'top', offset: [0, -8] });
  m.on('click', () => rpShowList(u));
  m.on('dragend', async () => {
    const p = m.getLatLng();
    try { await rpSave(u, p.lat, p.lng); m.setIcon(rpIcon(u)); rpRenderList(); } catch (err) { alert(err.message); }
  });
  rpLayer[u.code] = m;
}
function rpFit() {
  if (rpPoly) { rpMap.fitBounds(rpPoly.getBounds(), { padding: [20, 20] }); return; }
  const pts = RPM.units.filter(u => u.lat !== null).map(u => [u.lat, u.lng]);
  if (pts.length) rpMap.fitBounds(pts, { padding: [60, 60], maxZoom: 13 });
}
function rpRenderList() {
  const rows = [...RPM.units].sort((a, b) => b.n_hn - a.n_hn).map(u => `<tr class="rp-row ${rpPending === u.code ? 'pending' : ''}" data-code="${esc(u.code)}">
    <td>${esc(u.name)}${u.lat === null ? ' <span class="badge bg-warning text-dark">ยังไม่ปักหมุด</span>' : u.approx ? ' <span class="badge bg-info text-dark">ตำแหน่งประมาณ</span>' : ''}</td>
    <td class="text-end fw-semibold">${u.n_hn}</td><td class="text-end">${u.appt}</td><td class="text-end">${u.fu_none}</td></tr>`).join('');
  const tot = RPM.units.reduce((s, u) => s + u.n_hn, 0);
  const unplaced = RPM.units.filter(u => u.lat === null).length, approx = RPM.units.filter(u => u.approx).length;
  $('rpList').innerHTML = rows +
    `<tr class="fw-semibold" style="background:#eef4fc"><td>รวมใน${esc(BOOT.area.label)}</td><td class="text-end">${tot}</td><td></td><td></td></tr>`;
  let note = `นอก${esc(BOOT.area.label)} <a href="#" data-grp="OUT"><b>${RPM.outside}</b> ราย</a> · ไม่ทราบที่อยู่/จับคู่ไม่ได้ <a href="#" data-grp="UNK"><b>${RPM.unknown}</b> ราย</a>`;
  if (!RPM.tmbGeo) note += '<div class="mt-1" style="color:#a16207"><i class="bi bi-info-circle"></i> ยังไม่ได้ตั้งไฟล์เขตตำบล (GeoJSON) — วางไฟล์ในโฟลเดอร์ data/ แล้วระบุชื่อใน site.json → area.geojson</div>';
  if (approx) note += `<div class="mt-1" style="color:#a16207"><i class="bi bi-info-circle"></i> ${approx} หน่วยวางไว้กลางตำบลโดยประมาณ — เปิด "ปรับตำแหน่งหมุด" แล้วลากไปที่ตั้งจริงเพื่อบันทึก</div>`;
  if (unplaced) note += `<div class="mt-1" style="color:#a16207"><i class="bi bi-info-circle"></i> ${RPM.canSave
      ? 'มี ' + unplaced + ' หน่วยที่ยังไม่ปักหมุด — กดชื่อหน่วยในตาราง แล้วคลิกตำแหน่งบนแผนที่'
      : 'ยังปักหมุดไม่ได้ (เชื่อมฐานข้อมูลบันทึกพิกัดไม่สำเร็จ)'}</div>`;
  if (rpPending) note += `<div class="mt-1 fw-semibold" style="color:#0f4c9a">กำลังวาง: ${esc(RPM.units.find(u => u.code === rpPending).name)} — คลิกบนแผนที่</div>`;
  $('rpNote').innerHTML = note;
}
function rpInit() {
  if (!rpMap) {
    rpMap = L.map('rpstMap').setView(BOOT.area.center, BOOT.area.zoom);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '© OpenStreetMap contributors', referrerPolicy: 'strict-origin-when-cross-origin' }).addTo(rpMap);
    rpDefaultPos();
    rpDrawPoly();
    RPM.units.filter(u => u.lat !== null).forEach(rpPlace);
    rpMap.on('click', async e => {
      if (!rpPending) return;
      const u = RPM.units.find(x => x.code === rpPending);
      try { await rpSave(u, e.latlng.lat, e.latlng.lng); rpPending = null; rpPlace(u); rpShowList(u); }
      catch (err) { alert(err.message); }
      rpRenderList();
    });
    $('rpList').addEventListener('click', e => {
      const tr = e.target.closest('tr.rp-row'); if (!tr) return;
      const u = RPM.units.find(x => x.code === tr.dataset.code);
      if (u.lat === null) { if (RPM.canSave) { rpPending = u.code; rpRenderList(); } }
      else { rpPending = null; rpMap.flyTo([u.lat, u.lng], Math.max(rpMap.getZoom(), 12)); rpShowList(u); rpRenderList(); }
    });
    const ed = $('rpEdit');
    if (ed) ed.addEventListener('change', () => {
      rpEdit = ed.checked;
      Object.values(rpLayer).forEach(m => rpEdit ? m.dragging.enable() : m.dragging.disable());
    });
    rpRenderList();
  }
  rpMap.invalidateSize();
  rpFit();
}

/* ===== รายชื่อผู้ป่วยตามหมุด + ส่งออก Excel ===== */
let rpCur = null;
const rpFuCls = n => n === 0 ? 'rs-bad' : n < FU.target ? 'rs-warn' : 'rs-ok';
function rpShowList(g) {
  rpCur = g;
  $('rpPtQ').value = '';
  $('rpPtNone').checked = false;
  const panel = $('rpPtPanel');
  panel.style.display = '';
  rpRenderPts();
  panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}
function rpPtRows() {
  if (!rpCur) return [];
  const t = $('rpPtQ').value.trim().toLowerCase();
  const none = $('rpPtNone').checked;
  return rpCur.pts.filter(p => (!none || p.fu === 0) && (p.hn + ' ' + p.name).toLowerCase().includes(t));
}
function rpRenderPts() {
  if (!rpCur) return;
  const rows = rpPtRows(), all = rpCur.pts, nNone = all.filter(p => p.fu === 0).length;
  $('rpPtTitle').textContent = `รายชื่อผู้ป่วยขาดนัด : ${rpCur.name} (${all.length} ราย)`;
  $('rpPtBody').innerHTML = rows.map((p, i) => `<tr>
    <td class="text-muted">${i + 1}</td><td>${esc(p.hn)}</td><td>${esc(p.name)}</td><td>${esc(p.clinics)}</td>
    <td class="text-center">${show(p.moo)}</td>
    <td class="text-nowrap">${p.phone ? `<a href="tel:${esc(p.phone)}"><i class="bi bi-telephone-fill me-1"></i>${esc(p.phone)}</a>` : '<span class="text-muted">-</span>'}</td>
    <td class="text-center">${p.n_miss}</td><td class="text-nowrap">${thD(p.last)}</td>
    <td class="text-center"><span class="rs ${rpFuCls(p.fu)}">${Math.min(p.fu, FU.target)}/${FU.target}</span></td></tr>`).join('')
    || '<tr><td colspan="9" class="text-center text-muted py-3">ไม่พบรายชื่อ</td></tr>';
  $('rpPtFoot').textContent = `แสดง ${rows.length} จาก ${all.length} ราย · ยังไม่ได้ติดตาม ${nNone} ราย (เรียงยังไม่ได้ติดตามก่อน แล้วตามจำนวนนัดที่ขาด)`;
}
const rpXlsRows = pts => pts.map((p, i) => ({
  'ลำดับ': i + 1, 'HN': p.hn, 'ชื่อ-สกุล': p.name, 'คลินิก': p.clinics, 'หมู่ที่': p.moo,
  'เบอร์โทร': p.phone, 'ขาดนัด (นัด)': p.n_miss, 'นัดล่าสุดที่ขาด': thD(p.last), 'ติดตามแล้ว (ครั้ง)': p.fu }));
function rpSheet(wb, name, pts) {
  const ws = XLSX.utils.json_to_sheet(rpXlsRows(pts));
  ws['!cols'] = [6, 11, 28, 12, 8, 14, 12, 16, 14].map(w => ({ wch: w }));
  const base = name.replace(/[\\\/\?\*\[\]:]/g, '').substring(0, 28) || 'Sheet';
  let n = base, k = 2;
  while (wb.SheetNames.includes(n)) n = base + '_' + k++;
  XLSX.utils.book_append_sheet(wb, ws, n);
}
function rpSaveXls(wb, label) {
  const d = new Date(), ds = d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
  XLSX.writeFile(wb, `ขาดนัด_${label}_FY${FU.fy}_${ds}.xlsx`);
}
$('rpPtQ').addEventListener('input', rpRenderPts);
$('rpPtNone').addEventListener('change', rpRenderPts);
$('rpPtClose').addEventListener('click', () => { $('rpPtPanel').style.display = 'none'; rpCur = null; });
$('rpPtXls').addEventListener('click', () => {
  if (typeof XLSX === 'undefined') return alert('โหลดไลบรารี Excel ไม่สำเร็จ (ตรวจการเชื่อมต่ออินเทอร์เน็ต)');
  const rows = rpPtRows(); if (!rows.length) return alert('ไม่มีรายชื่อให้ส่งออก');
  const wb = XLSX.utils.book_new(); rpSheet(wb, 'รายชื่อ', rows);
  rpSaveXls(wb, rpCur.name.replace(/[\\\/:*?"<>|()]/g, '').trim());
});
$('rpAllXls').addEventListener('click', () => {
  if (typeof XLSX === 'undefined') return alert('โหลดไลบรารี Excel ไม่สำเร็จ (ตรวจการเชื่อมต่ออินเทอร์เน็ต)');
  const wb = XLSX.utils.book_new();
  RPM.units.filter(u => u.pts.length).forEach(u => rpSheet(wb, u.name, u.pts));
  if (RPM.outsidePts.length) rpSheet(wb, 'นอกเขต', RPM.outsidePts);
  if (RPM.unknownPts.length) rpSheet(wb, 'ไม่ทราบที่อยู่', RPM.unknownPts);
  if (!wb.SheetNames.length) return alert('ไม่มีรายชื่อให้ส่งออก');
  rpSaveXls(wb, 'ทุกหน่วย');
});
$('rpNote').addEventListener('click', e => {
  const a = e.target.closest('[data-grp]'); if (!a) return;
  e.preventDefault();
  rpShowList(a.dataset.grp === 'OUT' ? { name: 'นอก' + BOOT.area.label, pts: RPM.outsidePts }
                                      : { name: 'ไม่ทราบที่อยู่/จับคู่ไม่ได้', pts: RPM.unknownPts });
});
$('mapModal').addEventListener('shown.bs.modal', rpInit);

/* ===== ตารางรายชื่อ: กรอง + แบ่งหน้า ===== */
const PAGE_SIZE = 20;
let fuMode = 'all', page = 1;
let allRows = [...document.querySelectorAll('#tbl tbody tr.clickable')].map((tr, i) => (
  { tr, i, txt: tr.textContent.toLowerCase(), fu: parseInt(tr.dataset.fu || '0', 10) }));
const origRows = allRows.slice();

/* ===== เรียงตามคอลัมน์ (คลิกหัวตาราง: น้อย→มาก → มาก→น้อย → ลำดับเดิม) ===== */
const SORT_KEY = {
  clinic: r => r.tr.dataset.clinic, hn: r => r.tr.dataset.hn, name: r => r.tr.dataset.name,
  early: r => +r.tr.dataset.early, late: r => +r.tr.dataset.late, noshow: r => +r.tr.dataset.noshow, fu: r => r.fu,
  first: r => r.tr.dataset.first, last: r => r.tr.dataset.last, lv: r => r.tr.dataset.lv,
};
const thColl = new Intl.Collator('th', { numeric: true, sensitivity: 'base' });
let sortBy = '', sortDir = 0;
function cmpVal(a, b) {
  const ea = a === '' || a === undefined || a === null, eb = b === '' || b === undefined || b === null;
  if (ea || eb) return ea === eb ? 0 : ea ? 1 : -1;            // ค่าว่างไว้ท้ายเสมอ
  return typeof a === 'number' && typeof b === 'number' ? a - b : thColl.compare(String(a), String(b));
}
function applySort() {
  if (!sortDir) allRows = origRows.slice();
  else {
    const f = SORT_KEY[sortBy];
    allRows = origRows.slice().sort((x, y) => {
      const vx = f(x), vy = f(y), ex = vx === '' , ey = vy === '';
      if (ex || ey) return ex === ey ? x.i - y.i : ex ? 1 : -1;
      return (cmpVal(vx, vy) * sortDir) || x.i - y.i;
    });
  }
  const tb = document.querySelector('#tbl tbody');
  allRows.forEach(r => tb.appendChild(r.tr));
  document.querySelectorAll('#tbl th.th-sort').forEach(th => {
    const on = th.dataset.sort === sortBy && sortDir;
    th.classList.toggle('asc', !!on && sortDir > 0); th.classList.toggle('desc', !!on && sortDir < 0);
    th.setAttribute('aria-sort', on ? (sortDir > 0 ? 'ascending' : 'descending') : 'none');
  });
}
document.querySelectorAll('#tbl th.th-sort').forEach(th => {
  th.tabIndex = 0; th.title = 'คลิกเพื่อเรียงลำดับ';
  const go = () => {
    if (sortBy !== th.dataset.sort) { sortBy = th.dataset.sort; sortDir = 1; }
    else sortDir = sortDir === 1 ? -1 : sortDir === -1 ? 0 : 1;
    applySort(); page = 1; render();
  };
  th.addEventListener('click', go);
  th.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
});
function matchedRows() {
  const t = $('q').value.trim().toLowerCase();
  return allRows.filter(r => {
    const okFu = fuMode === 'all' || (fuMode === 'none' && r.fu === 0) || (fuMode === 'part' && r.fu > 0 && r.fu < FU.target) || (fuMode === 'done' && r.fu >= FU.target);
    return okFu && r.txt.includes(t);
  });
}
function renderPager(total, pages) {
  const from = total ? (page - 1) * PAGE_SIZE + 1 : 0, to = Math.min(page * PAGE_SIZE, total);
  const nums = [];
  for (let p = 1; p <= pages; p++) if (p === 1 || p === pages || Math.abs(p - page) <= 2) nums.push(p);
  let items = `<li class="page-item ${page === 1 ? 'disabled' : ''}"><a class="page-link" data-p="${page - 1}">ก่อนหน้า</a></li>`;
  let prev = 0;
  nums.forEach(p => {
    if (p - prev > 1) items += '<li class="page-item disabled"><span class="page-link">…</span></li>';
    items += `<li class="page-item ${p === page ? 'active' : ''}"><a class="page-link" data-p="${p}">${p}</a></li>`;
    prev = p;
  });
  items += `<li class="page-item ${page === pages ? 'disabled' : ''}"><a class="page-link" data-p="${page + 1}">ถัดไป</a></li>`;
  $('pager').innerHTML =
    `<div class="small text-muted">${total ? `แสดง ${from.toLocaleString()}–${to.toLocaleString()} จาก ${total.toLocaleString()} รายการ` : 'ไม่พบรายการที่ตรงกับตัวกรอง'}</div>` +
    (pages > 1 ? `<ul class="pagination pagination-sm mb-0">${items}</ul>` : '');
}
function render() {
  const m = matchedRows(), pages = Math.max(1, Math.ceil(m.length / PAGE_SIZE));
  if (page > pages) page = pages;
  const start = (page - 1) * PAGE_SIZE;
  allRows.forEach(r => r.tr.style.display = 'none');
  m.slice(start, start + PAGE_SIZE).forEach((r, i) => { r.tr.style.display = 'table-row'; r.tr.cells[0].textContent = start + i + 1; });
  renderPager(m.length, pages);
}
$('q').addEventListener('input', () => { page = 1; render(); });
document.querySelectorAll('.pillf').forEach(b => b.addEventListener('click', () => {
  document.querySelectorAll('.pillf').forEach(x => x.classList.remove('active'));
  b.classList.add('active'); fuMode = b.dataset.f; page = 1; render();
}));
$('pager').addEventListener('click', e => {
  const a = e.target.closest('[data-p]');
  if (!a || a.closest('.disabled')) return;
  page = parseInt(a.dataset.p, 10); render();
  $('tbl').scrollIntoView({ block: 'start', behavior: 'smooth' });
});

/* ===== ตัวกรองความเสี่ยงตามค่า LAB / สัญญาณชีพ ===== */
const RK = BOOT.RK;
const rkUnit = k => (RK.labs.concat(RK.vitals).find(x => x[0] === k) || [])[2] || '';
function rkSync(row) {
  const ri = row.querySelector('[name="ri[]"]').value, ro = row.querySelector('[name="ro[]"]').value;
  row.querySelector('.rk-code').style.display = ri === 'LAB' ? '' : 'none';
  row.querySelectorAll('.rk-b').forEach(e => e.style.display = ro === 'between' ? '' : 'none');
  row.querySelector('.rk-unit').textContent = ri === 'LAB' ? '' : rkUnit(ri);
}
function rkAdd(d) {
  d = d || {};
  const row = document.createElement('div');
  row.className = 'rk-row d-flex flex-wrap gap-2 align-items-center mb-1';
  const grp = (t, a) => `<optgroup label="${esc(t)}">${a.map(x => `<option value="${esc(x[0])}">${esc(x[1])}</option>`).join('')}</optgroup>`;
  row.innerHTML = `<select name="ri[]" class="form-select form-select-sm" style="width:230px">${grp('LAB', RK.labs)}<option value="LAB">LAB อื่น (ระบุรหัส)</option>${grp('สัญญาณชีพ', RK.vitals)}</select>
    <input name="rc[]" list="labCodes" class="form-control form-control-sm rk-code" placeholder="รหัส lab_items_code" style="width:200px">
    <select name="ro[]" class="form-select form-select-sm" style="width:110px">${Object.entries(RK.ops).map(([k, v]) => `<option value="${esc(k)}">${esc(v)}</option>`).join('')}</select>
    <input name="ra[]" type="number" step="any" class="form-control form-control-sm" placeholder="ค่า" style="width:100px">
    <span class="rk-b small">ถึง</span><input name="rb[]" type="number" step="any" class="form-control form-control-sm rk-b" placeholder="ค่า" style="width:100px">
    <span class="small text-muted rk-unit"></span>
    <button type="button" class="btn btn-sm btn-outline-danger py-0 rk-del" title="ลบเงื่อนไข"><i class="bi bi-x-lg"></i></button>`;
  ['ri', 'rc', 'ro', 'ra', 'rb'].forEach(n => { if (d[n] !== undefined && d[n] !== null) row.querySelector('[name="' + n + '[]"]').value = d[n]; });
  row.addEventListener('change', () => rkSync(row));
  row.querySelector('.rk-del').addEventListener('click', () => row.remove());
  $('rkRows').appendChild(row);
  rkSync(row);
}
const RK_PRESETS = {
  egfr: [{ ri: 'EGFR', ro: 'lt', ra: 30 }], crea: [{ ri: 'CREA', ro: 'ge', ra: 2 }],
  a1c: [{ ri: 'HBA1C', ro: 'ge', ra: 9 }], fbs: [{ ri: 'FBS', ro: 'ge', ra: 250 }],
  bp: [{ ri: 'SBP', ro: 'ge', ra: 160 }, { ri: 'DBP', ro: 'ge', ra: 100 }]
};
$('rkAdd').addEventListener('click', () => rkAdd());
$('rkClear').addEventListener('click', () => { $('rkRows').innerHTML = ''; });
document.querySelectorAll('[data-rkp]').forEach(b => b.addEventListener('click', () => {
  RK_PRESETS[b.dataset.rkp].forEach(p => rkAdd(p));
  if (b.dataset.rkp === 'bp') document.querySelector('[name="rmode"]').value = 'any';
}));
RK.init.forEach(p => rkAdd(p));
$('fuRepQ').addEventListener('input', e => {
  const t = e.target.value.trim().toLowerCase();
  document.querySelectorAll('#fuRepTbl tbody tr').forEach(tr => tr.style.display = tr.textContent.toLowerCase().includes(t) ? '' : 'none');
});
render();
})();
