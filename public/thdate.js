/* ปฏิทินเลือกวันที่ภาษาไทย แสดงปี พ.ศ. — ใช้แทน <input type="date"> ทุกช่องในหน้าโดยอัตโนมัติ
 *  - ช่องเดิมยังอยู่ (ซ่อนไว้) และเก็บค่าแบบ ค.ศ. YYYY-MM-DD เหมือนเดิม → ฟอร์ม/สคริปต์อื่นไม่ต้องแก้
 *  - แสดงผล "5 ธ.ค. 2569" · พิมพ์เองได้แบบ วว/ดด/ปปปป (พ.ศ.) · คีย์บอร์ด: ลูกศร Enter Esc
 */
(() => {
  'use strict';
  // โหมด SPA เปลี่ยนหน้าโดยไม่โหลดใหม่ → สคริปต์นี้ถูกเรียกซ้ำได้: ตัวสังเกตการณ์ตัวเดิมยังทำงาน แค่แปลงช่องในหน้าใหม่
  if (window.ThaiDate) { document.querySelectorAll('input[type="date"]').forEach(window.ThaiDate.attach); return; }
  const MONTH = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
  const MON = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  const DOW = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'];
  const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  const pad = n => String(n).padStart(2, '0');
  const iso = (y, m, d) => `${y}-${pad(m + 1)}-${pad(d)}`;
  const parseIso = v => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v || '');
    if (!m) return null;
    const d = new Date(+m[1], +m[2] - 1, +m[3]);
    return d.getMonth() === +m[2] - 1 ? d : null;
  };
  const todayIso = () => { const t = new Date(); return iso(t.getFullYear(), t.getMonth(), t.getDate()); };
  const showLong = v => { const d = parseIso(v); return d ? `${d.getDate()} ${MON[d.getMonth()]} ${d.getFullYear() + 543}` : ''; };
  const showNum = v => { const d = parseIso(v); return d ? `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear() + 543}` : ''; };
  /** ข้อความที่พิมพ์ (วว/ดด/ปปปป พ.ศ. หรือ ค.ศ.) → YYYY-MM-DD | '' | null (ไม่ถูกต้อง) */
  function parseTyped(t) {
    t = t.trim();
    if (!t) return '';
    const m = /^(\d{1,2})\s*[/.\-\s]\s*(\d{1,2})\s*[/.\-\s]\s*(\d{2,4})$/.exec(t);
    if (!m) return null;
    let y = +m[3];
    if (y < 100) y += 2500;            // 69 → 2569
    if (y > 2400) y -= 543;            // พ.ศ. → ค.ศ.
    const v = iso(y, +m[2] - 1, +m[1]);
    return parseIso(v) ? v : null;
  }

  let open = null;   // ปฏิทินที่เปิดอยู่ { inp, box, view }

  function close() {
    if (!open) return;
    open.box.remove();
    open.vis.setAttribute('aria-expanded', 'false');
    open = null;
  }

  function attach(inp) {
    if (inp.dataset.thdate) return;
    inp.dataset.thdate = '1';
    const vis = document.createElement('input');
    vis.type = 'text';
    vis.className = inp.className + ' th-date';
    vis.setAttribute('style', inp.getAttribute('style') || '');
    vis.placeholder = 'วว/ดด/ปปปป';
    vis.autocomplete = 'off';
    vis.inputMode = 'numeric';
    vis.setAttribute('aria-haspopup', 'dialog');
    vis.setAttribute('aria-expanded', 'false');
    vis.title = 'เลือกวันที่ (ปี พ.ศ.) — คลิกเพื่อเปิดปฏิทิน หรือพิมพ์ วว/ดด/ปปปป';
    if (inp.disabled) vis.disabled = true;
    const lab = inp.id && document.querySelector(`label[for="${CSS.escape(inp.id)}"]`);
    if (lab) { vis.id = inp.id + '_th'; lab.htmlFor = vis.id; }
    inp.type = 'hidden';
    inp.after(vis);

    const sync = () => { vis.value = document.activeElement === vis ? showNum(desc.get.call(inp)) : showLong(desc.get.call(inp)); };
    // ให้สคริปต์อื่นตั้ง/อ่าน .value ของช่องเดิมได้ตามปกติ และช่องที่แสดงเปลี่ยนตาม
    Object.defineProperty(inp, 'value', {
      configurable: true,
      get() { return desc.get.call(this); },
      set(v) { desc.set.call(this, v); sync(); },
    });
    const commit = v => {
      if (v !== '' && ((inp.min && v < inp.min) || (inp.max && v > inp.max))) return false;
      const changed = desc.get.call(inp) !== v;
      desc.set.call(inp, v); sync();
      if (changed) { inp.dispatchEvent(new Event('input', { bubbles: true })); inp.dispatchEvent(new Event('change', { bubbles: true })); }
      return true;
    };
    inp._thCommit = commit;
    sync();

    vis.addEventListener('focus', () => { vis.value = showNum(desc.get.call(inp)); });
    vis.addEventListener('click', () => (open && open.inp === inp ? close() : show(inp, vis)));
    vis.addEventListener('blur', () => {
      const v = parseTyped(vis.value);
      if (v === null || !commit(v)) { vis.classList.add('is-invalid'); setTimeout(() => vis.classList.remove('is-invalid'), 1200); }
      setTimeout(sync, 0);
    });
    vis.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (open && open.nav) return pick(iso(open.focus.getFullYear(), open.focus.getMonth(), open.focus.getDate()));
        const v = parseTyped(vis.value);
        if (v !== null && commit(v)) { close(); vis.value = showNum(v); }
      }
      else if (e.key === 'Escape' && open) { e.stopPropagation(); close(); }
      else if (e.key === 'ArrowDown' && !open) { e.preventDefault(); show(inp, vis); }
      else if (open && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown'].includes(e.key)) {
        e.preventDefault();
        const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
        const d = new Date(open.focus);
        if (step) d.setDate(d.getDate() + step); else d.setMonth(d.getMonth() + (e.key === 'PageUp' ? -1 : 1));
        open.focus = d; open.nav = true; open.view = new Date(d.getFullYear(), d.getMonth(), 1); draw();
      }
    });
  }

  function show(inp, vis) {
    close();
    const cur = parseIso(desc.get.call(inp)) || new Date();
    const box = document.createElement('div');
    box.className = 'th-cal shadow';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', 'เลือกวันที่');
    vis.after(box);
    open = { inp, vis, box, view: new Date(cur.getFullYear(), cur.getMonth(), 1), focus: new Date(cur) };
    vis.setAttribute('aria-expanded', 'true');
    box.addEventListener('mousedown', e => { if (e.target.tagName !== 'SELECT') e.preventDefault(); });   // ไม่ให้ช่องข้อความเสียโฟกัส
    box.addEventListener('click', onBoxClick);
    box.addEventListener('change', e => {
      const t = e.target;
      if (t.classList.contains('th-cal-m')) open.view.setMonth(+t.value);
      if (t.classList.contains('th-cal-y')) open.view.setFullYear(+t.value - 543);
      draw();
    });
    draw();
  }

  function place() {
    const r = open.vis.getBoundingClientRect(), b = open.box;
    const h = b.offsetHeight, w = b.offsetWidth;
    let top = r.bottom + 4, left = r.left;
    if (top + h > innerHeight - 8 && r.top - h - 4 > 8) top = r.top - h - 4;
    if (left + w > innerWidth - 8) left = Math.max(8, innerWidth - w - 8);
    b.style.top = top + 'px'; b.style.left = left + 'px';
  }

  function draw() {
    const { view, inp, box, focus } = open;
    const y = view.getFullYear(), m = view.getMonth();
    const sel = desc.get.call(inp), today = todayIso();
    const first = new Date(y, m, 1).getDay(), days = new Date(y, m + 1, 0).getDate();
    const yNow = new Date().getFullYear();
    const yMin = Math.min(y, inp.min ? +inp.min.slice(0, 4) : yNow - 15), yMax = Math.max(y, inp.max ? +inp.max.slice(0, 4) : yNow + 5);
    let years = '';
    for (let yy = yMax; yy >= yMin; yy--) years += `<option value="${yy + 543}"${yy === y ? ' selected' : ''}>${yy + 543}</option>`;
    let cells = '';
    for (let i = 0; i < first; i++) cells += '<span></span>';
    for (let d = 1; d <= days; d++) {
      const v = iso(y, m, d);
      const off = (inp.min && v < inp.min) || (inp.max && v > inp.max);
      const isF = focus.getFullYear() === y && focus.getMonth() === m && focus.getDate() === d;
      cells += `<button type="button" class="th-cal-d${v === sel ? ' sel' : ''}${v === today ? ' today' : ''}${isF ? ' focus' : ''}" data-v="${v}"${off ? ' disabled' : ''}
        aria-label="${d} ${MONTH[m]} ${y + 543}">${d}</button>`;
    }
    box.innerHTML = `<div class="th-cal-h">
        <button type="button" class="th-cal-nav" data-nav="-1" aria-label="เดือนก่อน">&#8249;</button>
        <select class="th-cal-m" aria-label="เดือน">${MONTH.map((n, i) => `<option value="${i}"${i === m ? ' selected' : ''}>${n}</option>`).join('')}</select>
        <select class="th-cal-y" aria-label="ปี พ.ศ.">${years}</select>
        <button type="button" class="th-cal-nav" data-nav="1" aria-label="เดือนถัดไป">&#8250;</button></div>
      <div class="th-cal-g">${DOW.map((d, i) => `<b class="${i === 0 ? 'sun' : ''}">${d}</b>`).join('')}${cells}</div>
      <div class="th-cal-f"><button type="button" data-act="today">วันนี้</button><button type="button" data-act="clear">ล้าง</button></div>`;
    place();
  }

  function pick(v) {
    const { inp, vis } = open;
    if (inp._thCommit(v)) { close(); if (document.activeElement === vis) vis.value = showNum(v); }
  }

  function onBoxClick(e) {
    const t = e.target.closest('button'); if (!t) return;
    if (t.dataset.nav) { open.view.setMonth(open.view.getMonth() + +t.dataset.nav); draw(); }
    else if (t.dataset.v) pick(t.dataset.v);
    else if (t.dataset.act === 'today') pick(todayIso());
    else if (t.dataset.act === 'clear') pick('');
  }

  document.addEventListener('mousedown', e => {
    if (open && !open.box.contains(e.target) && e.target !== open.vis) close();
  });
  addEventListener('resize', () => open && place());
  addEventListener('scroll', () => open && place(), true);

  const scan = root => (root.querySelectorAll ? root.querySelectorAll('input[type="date"]') : []).forEach(attach);
  scan(document);
  // ช่องวันที่ที่สร้างภายหลัง (เช่น ฟอร์มบันทึกการติดตามใน popup) ก็แปลงให้อัตโนมัติ
  new MutationObserver(ms => ms.forEach(m => m.addedNodes.forEach(n => {
    if (n.nodeType !== 1) return;
    if (n.matches && n.matches('input[type="date"]')) attach(n); else scan(n);
  }))).observe(document.body, { childList: true, subtree: true });
  window.ThaiDate = { attach };
})();
