/* หน้าเข้าสู่ระบบ: แสดง/ซ่อนรหัสผ่าน + กันกดปุ่มซ้ำ */
(() => {
  'use strict';
  document.querySelectorAll('.bms-form').forEach(f => f.addEventListener('submit', () => {
    const b = f.querySelector('button'); b.disabled = true; b.innerHTML = '<i class="bi bi-hourglass-split"></i> กำลังตรวจสอบกับ HOSxP...';
  }));
  const pw = document.getElementById('pw'), tg = document.getElementById('pwToggle');
  if (!pw) return;
  tg.addEventListener('click', () => {
    const show = pw.type === 'password';
    pw.type = show ? 'text' : 'password';
    tg.innerHTML = show ? '<i class="bi bi-eye"></i>' : '<i class="bi bi-eye-slash"></i>';
    tg.setAttribute('aria-label', show ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน');
    pw.focus();
  });
  const form = document.getElementById('loginForm'), btn = document.getElementById('loginBtn');
  form.addEventListener('submit', e => {
    if (!form.username.value.trim() || !form.password.value) { e.preventDefault(); (form.username.value.trim() ? pw : form.username).focus(); return; }
    btn.disabled = true;
    btn.innerHTML = '<i class="bi bi-hourglass-split"></i> กำลังตรวจสอบ...';
  });
})();
