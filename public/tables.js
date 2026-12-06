/* หน้า "ตารางที่ต้องสร้างเพิ่ม": สลับแท็บ PostgreSQL / MySQL · คัดลอก · ดาวน์โหลด .sql */
(() => {
  'use strict';
  const $ = s => document.querySelector(s);
  document.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => {
    document.querySelectorAll('[data-tab]').forEach(x => x.classList.toggle('active', x === b));
    document.querySelectorAll('[data-pane]').forEach(p => { p.hidden = p.dataset.pane !== b.dataset.tab; });
  }));
  const sql = k => $('#sql-' + k).textContent;
  document.querySelectorAll('[data-copy]').forEach(b => b.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(sql(b.dataset.copy)); }
    catch { const r = document.createRange(); r.selectNodeContents($('#sql-' + b.dataset.copy)); getSelection().removeAllRanges(); getSelection().addRange(r); document.execCommand('copy'); }
    const t = b.innerHTML; b.innerHTML = '<i class="bi bi-check2"></i> คัดลอกแล้ว'; setTimeout(() => { b.innerHTML = t; }, 1500);
  }));
  document.querySelectorAll('[data-dl]').forEach(b => b.addEventListener('click', () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([sql(b.dataset.dl)], { type: 'application/sql;charset=utf-8' }));
    a.download = `ksk-followup-tables-${b.dataset.dl === 'pg' ? 'postgresql' : 'mysql'}.sql`;
    document.body.appendChild(a); a.click(); a.remove();
  }));
})();
