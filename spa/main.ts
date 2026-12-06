/**
 * KSK Smart Follow-up — โหมด SPA (Shared pod ของ BMS Developer Portal / HOSxP Marketplace)
 *
 *  ไม่มีเซิร์ฟเวอร์ของระบบนี้: เบราว์เซอร์เรียก BMS API ตรงด้วย session ของผู้ใช้ที่เปิดจาก HOSxP
 *  ใช้โค้ดคำนวณ/หน้าจอชุดเดียวกับโหมด Dedicated (src/*, views/*.ejs, public/*.js)
 *  บันทึกการติดตาม หมุด ค่าตั้ง ผู้ดูแล log → ตาราง ksk_* ในฐาน HOSxP ของโรงพยาบาลเอง
 */
import './env';
import ejs from 'ejs/ejs.min.js';
import indexTpl from '../views/index.ejs?raw';
import settingsTpl from '../views/settings.ejs?raw';
import noticeTpl from '../views/notice.ejs?raw';
import tablesTpl from '../views/tables.ejs?raw';
import pkg from '../package.json';
import { bmsCfg, loadConfig, sc, siteStore } from '../src/config';
import { BmsError, BmsExpired, BmsSession, openSession, validSessionId } from '../src/bms';
import { checkHosxpTables, ensureFu, hosxpTableDdl, logAccess, useFuDb } from '../src/db';
import { bmsSrc } from '../src/hossrc';
import { ctxFor } from '../src/sites';
import { roleOf } from '../src/roles';
import { buildReport } from '../src/report';
import { bmsFuDb } from './fudb';
import { dispatch, installFetch, parseQuery, setSpaCtx, SpaSession } from './server';

const TPL: Record<string, string> = { index: indexTpl, settings: settingsTpl, notice: noticeTpl, tables: tablesTpl };
const V = pkg.version;
const KEY = 'ksk-followup.bms';
const base = location.pathname.replace(/[^/]*$/, '');   // โฟลเดอร์ของแอป เช่น "/"
const href = (q = '') => base + q;

/* ---------- แสดงหน้า: render EJS → แทนที่เอกสาร → โหลดสคริปต์ของหน้าตามลำดับ ---------- */
async function show(view: string, locals: Record<string, unknown>) {
  const html = ejs.render(TPL[view], { V, SPA: true, csrf: '', ...locals });
  const doc = new DOMParser().parseFromString(html, 'text/html');
  document.title = doc.title;
  document.documentElement.lang = doc.documentElement.lang || 'th';
  const scripts: HTMLScriptElement[] = [];
  const adopt = (from: Element, to: Element) => {
    to.replaceChildren(...[...from.childNodes].map(n => {
      const x = document.importNode(n, true) as Element;
      if (x.nodeType === 1) x.querySelectorAll?.('script').forEach(s => { if (!s.type || /javascript/.test(s.type)) scripts.push(s as HTMLScriptElement); });
      if (x.nodeType === 1 && x.tagName === 'SCRIPT' && (!(x as HTMLScriptElement).type || /javascript/.test((x as HTMLScriptElement).type))) scripts.push(x as HTMLScriptElement);
      return x;
    }));
  };
  adopt(doc.head, document.head);
  for (const a of [...doc.body.attributes]) document.body.setAttribute(a.name, a.value);
  adopt(doc.body, document.body);
  for (const old of scripts) {          // สคริปต์ที่ใส่ด้วย DOM ไม่ทำงานเอง → สร้างใหม่ทีละตัว (รอให้โหลดเสร็จตามลำดับเดิม)
    const s = document.createElement('script');
    for (const a of [...old.attributes]) s.setAttribute(a.name, a.value);
    s.textContent = old.textContent;
    await new Promise<void>(ok => {
      if (!s.src) { old.replaceWith(s); return ok(); }
      s.onload = s.onerror = () => ok();
      old.replaceWith(s);
    });
  }
}
const notice = (title: string, message: string, extra: Record<string, unknown> = {}) =>
  show('notice', { title, message, settingsLink: false, logoutForm: false, SITE: sc().SITE, ...extra });

function needLaunch(msg = '') {
  return notice('เปิดระบบจาก HOSxP',
    (msg ? msg + ' — ' : '') + 'กรุณาเปิด KSK Smart Follow-up จากเมนู Add-on ใน HOSxP (ระบบจะได้รับ bms-session-id อัตโนมัติ)');
}

/* ---------- session ของ HOSxP: เก็บใน sessionStorage (เฉพาะแท็บนี้ หายเมื่อปิดแท็บ) ---------- */
function loadSession(): BmsSession | null {
  try {
    const b = JSON.parse(sessionStorage.getItem(KEY) || 'null') as BmsSession | null;
    return b && b.url && b.token && (!b.exp || b.exp > Date.now()) ? b : null;
  } catch { return null; }
}
const clearSession = () => { try { sessionStorage.removeItem(KEY); } catch { /* ignore */ } };

const userOf = (b: BmsSession) => ({
  username: (`${b.doctorCode && !/^0+$/.test(b.doctorCode) ? b.doctorCode + ':' : ''}${b.name}` || 'hosxp-user').slice(0, 50),
  name: b.position ? `${b.name} (${b.position})` : b.name,
  source: 'bms' as const,
});

function download(name: string, body: string, type = 'text/csv;charset=utf-8') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([body], { type }));
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

async function main() {
  loadConfig();
  installFetch(base);
  const qs = new URLSearchParams(location.search);

  // 1) เปิดจาก HOSxP: ?bms-session-id=... → ขอ session แล้วลบออกจาก URL ทันที
  let b = loadSession();
  let fresh = false;
  const sid = qs.get('bms-session-id') ?? qs.get('bms_session_id');
  // marketplace-token (API key ของ Add-on ที่ HOSxP ส่งมา) — ใช้เขียนผ่าน /api/rest ถ้า session token ไม่ได้รับสิทธิ์
  const mp = qs.get('marketplace-token') ?? qs.get('marketplace_token') ?? undefined;
  for (const k of ['marketplace-token', 'marketplace_token', 'hxp_token']) qs.delete(k);
  if (sid !== null) {
    qs.delete('bms-session-id'); qs.delete('bms_session_id');
    history.replaceState(null, '', href(qs.toString() ? '?' + qs : ''));
    if (!validSessionId(sid)) return needLaunch('bms-session-id ไม่ถูกต้อง');
    try {
      b = { ...(await openSession(sid)), mpToken: mp };
      sessionStorage.setItem(KEY, JSON.stringify(b));
      fresh = true;
    } catch (e) {
      clearSession();
      if (e instanceof BmsExpired) return needLaunch(e.message);
      if (e instanceof BmsError && e.code === 403) return notice('ไม่มีสิทธิ์ใช้ระบบ', e.message);
      return notice('ติดต่อ HOSxP ไม่สำเร็จ', 'ติดต่อ HOSxP (BMS API) ไม่สำเร็จ: ' + (e instanceof Error ? e.message : String(e)));
    }
  }
  else if (mp) history.replaceState(null, '', href(qs.toString() ? '?' + qs : ''));
  if (b && mp && !b.mpToken) { b.mpToken = mp; sessionStorage.setItem(KEY, JSON.stringify(b)); }
  if (!b) return needLaunch();
  if (bmsCfg.allowPositions.length && !bmsCfg.allowPositions.some(p => p.trim().toLowerCase() === b!.position.toLowerCase()))
    return notice('ไม่มีสิทธิ์ใช้ระบบ', 'ตำแหน่งของบัญชีนี้ยังไม่ได้รับสิทธิ์ใช้ระบบ กรุณาติดต่อผู้ดูแลระบบ');

  // 2) ฐานบันทึกการติดตาม = ตาราง ksk_* ในฐาน HOSxP · ค่าของโรงพยาบาล · บทบาท
  const bms = b;
  useFuDb(bmsFuDb(bms));
  const src = bmsSrc(bms);
  const ctx = await ctxFor(bms.hospcode, src);
  const user = userOf(bms);
  const session: SpaSession = { user, bms, destroy(cb) { clearSession(); cb?.(); } };
  const fakeReq: any = { session, ip: '' };
  await siteStore.run(ctx, async () => {
    const role = await roleOf(fakeReq);
    const common = { SITE: ctx.SITE, siteAuto: ctx.auto, role, isAdmin: role === 'admin', user };
    setSpaCtx({ session, role, render: (view, locals) => { void show(view, { ...common, ...locals }); } });
    if (fresh) void logAccess(user.username, 'login', null, `bms ${bms.dialect} ${bms.version} spa`.slice(0, 255), '', bms.hospcode);

    // 3) ลิงก์/ฟอร์มภายในแอป (ไม่มีเซิร์ฟเวอร์ให้จัดเส้นทาง → ใช้ ?page=)
    document.addEventListener('click', e => {
      const a = (e.target as Element).closest?.('a[href]') as HTMLAnchorElement | null;
      if (!a || a.target === '_blank' || e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey) return;
      const u = new URL(a.getAttribute('href')!, location.href);
      if (u.origin !== location.origin) return;
      const page = u.pathname.slice(base.length);
      if (page === 'settings' || page === 'tables') { e.preventDefault(); location.href = href('?page=' + page); return; }
      if (u.searchParams.has('export')) {
        e.preventDefault();
        void (async () => {
          a.classList.add('disabled');
          try {
            const r = await buildReport(src, parseQuery(u.search), { ...user, role }, '');
            if (r.kind === 'csv') { download(r.filename, r.body); void logAccess(user.username, r.action, null, u.search.slice(0, 255), ''); }
          } catch (err) { alert('ส่งออกไม่สำเร็จ: ' + (err instanceof Error ? err.message : err)); }
          finally { a.classList.remove('disabled'); }
        })();
      }
    }, true);
    document.addEventListener('submit', e => {
      const f = e.target as HTMLFormElement;
      if (/logout$/.test(f.getAttribute('action') || '')) {
        e.preventDefault();
        void logAccess(user.username, 'logout', null, 'spa', '');
        clearSession();
        void notice('ออกจากระบบแล้ว', 'เปิดใหม่ได้จากเมนู Add-on ใน HOSxP');
      }
    }, true);

    // 4) หน้า
    const page = qs.get('page') || '';
    try {
      if (page === 'settings') { await dispatch('GET', '/settings', {}, {}); return; }
      if (page === 'tables') {
        const status = await checkHosxpTables();
        return show('tables', { ...common, dialect: bms.dialect, prefix: '', status,
          ddl: { mysql: hosxpTableDdl('mysql', tablePrefix()), pg: hosxpTableDdl('pg', tablePrefix()) } });
      }
      if (!sc().CLINICS.size) {
        return notice('ยังไม่ได้ตั้งค่าคลินิก', 'ยังไม่มีคลินิกหลักของโรงพยาบาลนี้ — ไปที่หน้า "ตั้งค่าโรงพยาบาล" เพื่อเลือกคลินิก', { settingsLink: true });
      }
      await ensureFu();
      const r = await buildReport(src, parseQuery(location.search), { ...user, role }, '');
      if (r.kind === 'csv') { download(r.filename, r.body); return; }
      await show('index', { ...common, ...r.vm });
    } catch (e) {
      if (e instanceof BmsExpired) { clearSession(); return needLaunch(e.message); }
      console.error(e);
      return notice('เกิดข้อผิดพลาด', e instanceof Error ? e.message : String(e));
    }
  });
}
const tablePrefix = () => ((globalThis as any).__ENV__.FU_TABLE_PREFIX as string) ?? 'ksk_';

main().catch(e => { console.error(e); document.body.textContent = 'เริ่มระบบไม่สำเร็จ: ' + (e instanceof Error ? e.message : e); });
