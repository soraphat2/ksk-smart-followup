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
import helpTpl from '../views/help.ejs?raw';
import pkg from '../package.json';
import { bmsCfg, loadConfig, sc, siteStore } from '../src/config';
import { BmsError, BmsExpired, BmsSession, exchangeMkt, openSession, setMktFallback, setMktProvider, validSessionId } from '../src/bms';
import { checkHosxpTables, hosxpAdminSql, hosxpTableDdl, logAccess, onLogFail, useFuDb } from '../src/db';
import { bmsSrc } from '../src/hossrc';
import { ctxFor } from '../src/sites';
import { listAdmins, roleOf, userKey } from '../src/roles';
import { buildReport } from '../src/report';
import { bmsFuDb } from './fudb';
import { dispatch, installFetch, parseQuery, setSpaCtx, SpaSession } from './server';

const TPL: Record<string, string> = { index: indexTpl, settings: settingsTpl, notice: noticeTpl, tables: tablesTpl, help: helpTpl };
const V = pkg.version;
const KEY = 'ksk-followup.bms';
const base = location.pathname.replace(/[^/]*$/, '');   // โฟลเดอร์ของแอป เช่น "/"
const href = (q = '') => base + q;

/* ---------- แสดงหน้า: render EJS → แทนที่เอกสาร → โหลดสคริปต์ของหน้าตามลำดับ ----------
 * เปลี่ยนหน้าโดยไม่โหลดใหม่: ไลบรารีจาก CDN ที่โหลดแล้วไม่โหลดซ้ำ · stylesheet เดิมใช้ต่อ (ไม่กระพริบ)
 * สคริปต์ของหน้าเอง (static/*.js) รันใหม่ทุกครั้ง — ทุกไฟล์ห่อด้วย IIFE จึงรันซ้ำได้
 */
const loadedLibs = new Set<string>();
const isLib = (src: string) => /^https?:\/\//i.test(src) && !src.startsWith(location.origin);
let renderSeq = 0;
async function show(view: string, locals: Record<string, unknown>) {
  const seq = ++renderSeq;
  const html = ejs.render(TPL[view], { V, SPA: true, csrf: '', ...locals });
  const doc = new DOMParser().parseFromString(html, 'text/html');
  document.title = doc.title;
  document.documentElement.lang = doc.documentElement.lang || 'th';
  const scripts: HTMLScriptElement[] = [];
  const isJs = (x: Element) => x.tagName === 'SCRIPT' && (!(x as HTMLScriptElement).type || /javascript/.test((x as HTMLScriptElement).type));
  const keepCss = new Map<string, Element>();
  document.head.querySelectorAll('link[rel="stylesheet"]').forEach(l => keepCss.set(l.getAttribute('href') || '', l));
  const adopt = (from: Element, to: Element) => {
    to.replaceChildren(...[...from.childNodes].map(n => {
      if (n.nodeType === 1 && (n as Element).matches('link[rel="stylesheet"]') && keepCss.has((n as Element).getAttribute('href') || ''))
        return keepCss.get((n as Element).getAttribute('href') || '')!;
      const x = document.importNode(n, true) as Element;
      if (x.nodeType === 1) {
        if (isJs(x)) scripts.push(x as HTMLScriptElement);
        x.querySelectorAll?.('script').forEach(sc2 => { if (isJs(sc2)) scripts.push(sc2 as HTMLScriptElement); });
      }
      return x;
    }));
  };
  // ล้างสถานะ modal ของหน้าก่อน (bootstrap ใส่ไว้ที่ body)
  for (const a of [...document.body.attributes]) document.body.removeAttribute(a.name);
  adopt(doc.head, document.head);
  for (const a of [...doc.body.attributes]) document.body.setAttribute(a.name, a.value);
  adopt(doc.body, document.body);
  window.scrollTo(0, 0);
  showLogWarn();
  showRo();
  for (const old of scripts) {          // สคริปต์ที่ใส่ด้วย DOM ไม่ทำงานเอง → สร้างใหม่ทีละตัว (รอให้โหลดเสร็จตามลำดับเดิม)
    if (seq !== renderSeq) return;      // ผู้ใช้เปลี่ยนหน้าอีกแล้ว
    const src = old.getAttribute('src') || '';
    if (src && isLib(src) && loadedLibs.has(src)) { old.remove(); continue; }
    const s = document.createElement('script');
    for (const a of [...old.attributes]) s.setAttribute(a.name, a.value);
    s.textContent = old.textContent;
    await new Promise<void>(ok => {
      if (!s.src) { old.replaceWith(s); return ok(); }
      s.onload = () => { if (isLib(src)) loadedLibs.add(src); ok(); };
      s.onerror = () => ok();
      old.replaceWith(s);
    });
  }
}
/** ป้ายสถานะ marketplace token (กลางขอบบน ทุกหน้า) — คลิกเพื่อดูรายละเอียด (ไม่มีค่า token) */
const badge = { short: '', detail: '', tone: 'warn' as 'warn' | 'ok', open: false };
function setBadge(tone: 'warn' | 'ok', short: string, detail: string) {
  Object.assign(badge, { tone, short, detail });
  document.getElementById('roBadge')?.remove();
  showRo();
}
function showRo() {
  if (!badge.short) return;
  let el = document.getElementById('roBadge') as HTMLButtonElement | null;
  if (!el) {
    el = document.createElement('button');
    el.id = 'roBadge'; el.type = 'button';
    el.addEventListener('click', () => { badge.open = !badge.open; el!.textContent = badge.open ? badge.detail : badge.short; });
    document.body.appendChild(el);
  }
  const ok = badge.tone === 'ok';
  el.style.cssText = `position:fixed;left:50%;top:6px;transform:translateX(-50%);z-index:2600;border:0;border-radius:${badge.open ? '12px' : '999px'};padding:4px 12px;`
    + `background:${ok ? '#e3f6ea' : '#fff4d6'};color:${ok ? '#14603a' : '#7a4b00'};font:500 13px Prompt,system-ui,sans-serif;box-shadow:0 2px 8px rgba(0,0,0,.15);`
    + 'cursor:pointer;max-width:min(900px,calc(100vw - 24px));text-align:left;white-space:normal';
  el.title = badge.detail;
  el.textContent = badge.open ? badge.detail : badge.short;
}
/** แถบเตือน log การเข้าถึง (PDPA) บันทึกไม่สำเร็จ */
const logWarn = { msg: '', dismissed: false, label: 'PDPA log' };
function warn(label: string, msg: string) {
  if (msg !== logWarn.msg) logWarn.dismissed = false;
  logWarn.label = label; logWarn.msg = msg; showLogWarn();
}
function showLogWarn() {
  if (!logWarn.msg || logWarn.dismissed) return;
  let el = document.getElementById('logWarn');
  if (!el) {
    el = document.createElement('div');
    el.id = 'logWarn';
    el.className = 'alert alert-warning alert-dismissible shadow mb-0';
    el.setAttribute('role', 'alert');
    el.style.cssText = 'position:fixed;left:16px;right:16px;bottom:16px;z-index:2500;max-width:760px;margin:auto;font-size:.9rem';
    el.innerHTML = '<i class="bi bi-exclamation-triangle-fill me-1"></i><b></b> <span></span><button type="button" class="btn-close" aria-label="ปิด"></button>';
    el.querySelector('button')!.addEventListener('click', () => { logWarn.dismissed = true; el!.remove(); });
    document.body.appendChild(el);
  }
  el.querySelector('b')!.textContent = logWarn.label + ':';
  el.querySelector('span')!.textContent = logWarn.msg;
}
/** แถบ "กำลังประมวลผล" ระหว่างเปลี่ยนตัวกรอง (หน้าเดิมยังอยู่ ไม่ขาวทั้งจอ) */
function busy(on: boolean) {
  let el = document.getElementById('spaBusy');
  if (!on) { el?.remove(); return; }
  if (el) return;
  el = document.createElement('div');
  el.id = 'spaBusy';
  el.setAttribute('role', 'status');
  el.style.cssText = 'position:fixed;inset:0;z-index:3000;background:rgba(238,243,248,.55);display:flex;align-items:flex-start;justify-content:center;padding-top:22vh;font:500 15px Prompt,system-ui,sans-serif;color:#1f2d3d';
  el.innerHTML = '<div style="background:#fff;border-radius:12px;padding:14px 22px;box-shadow:0 6px 24px rgba(15,40,80,.15)"><span style="display:inline-block;width:16px;height:16px;border:3px solid #cfe0f3;border-top-color:#2f80ed;border-radius:50%;vertical-align:-3px;margin-right:8px;animation:spaR 1s linear infinite"></span>กำลังประมวลผล…</div><style>@keyframes spaR{to{transform:rotate(360deg)}}</style>';
  document.body.appendChild(el);
}
const notice = (title: string, message: string, extra: Record<string, unknown> = {}) =>
  show('notice', { title, message, settingsLink: false, logoutForm: false, SITE: sc().SITE, ...extra });

/** ข้อมูลตรวจสอบการเปิดจาก HOSxP (เฉพาะ "ชื่อ" พารามิเตอร์ ไม่มีค่า) — แสดงบนจอ เพราะหน้าต่างใน HOSxP อาจเปิด F12 ไม่ได้ */
let launchInfo = '';
function needLaunch(msg = '') {
  return notice('เปิดระบบจาก HOSxP',
    (msg ? msg + ' — ' : '') + 'กรุณาเปิด KSK Smart Follow-up จาก HOSxP Dashboard → ส่วนเสริม Marketplace (ระบบจะได้รับ bms-session-id อัตโนมัติ)'
    + (launchInfo ? ' · ข้อมูลตรวจสอบ: ' + launchInfo : ''));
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

/* ---------- พารามิเตอร์ตอนเปิดจาก HOSxP ---------- */
const SID_KEYS = ['bms-session-id', 'bms_session_id'];
const TOKEN_KEYS = ['hxp_token', 'hxp-token', 'marketplace_token', 'marketplace-token', 'marketplaceToken', 'bms_access_token'];
const DROP_KEYS = new Set([...SID_KEYS, ...TOKEN_KEYS, 'vn', 'hn', 'an', 'cid', 'token', 'auth_key']);
interface Launch { sid: string | null; hxp: string; mkt: string; q: string; names: string[]; path: string }
function readLaunch(): Launch {
  const qs = new URLSearchParams(location.search);
  const hq = new URLSearchParams(location.hash.replace(/^#\??/, ''));
  const all = [...qs, ...hq];
  const get = (keys: string[]) => { for (const [k, v] of all) if (keys.includes(k) && v) return v; return null; };
  // ชื่อมาตรฐานก่อน ถ้าไม่มีลองชื่ออื่นที่มีคำว่า session และค่ามีรูปแบบ session id
  const sid = get(SID_KEYS) ?? all.find(([k, v]) => /session/i.test(k) && /^[A-Za-z0-9._~-]{6,200}$/.test(v) && !/^(hxp|mkt)_/.test(v))?.[1] ?? null;
  const toks = all.filter(([k, v]) => TOKEN_KEYS.includes(k) || /^(hxp|mkt)_/.test(v)).map(([, v]) => v);
  const keep = new URLSearchParams();
  for (const [k, v] of qs) if (!DROP_KEYS.has(k) && !/^(hxp|mkt)_/.test(v)) keep.append(k, v);   // ตัวกรองปกติ (ถ้ามี) ย้ายไปไว้ใน state
  return {
    sid,
    hxp: toks.find(v => v.startsWith('hxp_')) ?? '',
    mkt: toks.find(v => v.startsWith('mkt_')) ?? '',
    q: keep.toString() ? '?' + keep : '',
    names: [...new Set(all.map(([k]) => k))],
    path: location.pathname,
  };
}

/** marketplace access token (mkt_) — หน่วยความจำเท่านั้น หายเมื่อปิด/รีเฟรชแท็บ (เปิดใหม่จาก HOSxP เพื่อได้ token ใหม่) */
function mktSetup(l: Launch, sid: string) {
  const m = { tok: l.mkt, exp: 0, hxp: l.hxp, sid, pending: null as Promise<string | undefined> | null };
  if (!m.tok && !m.hxp) { setMktProvider(null); return; }
  const refresh = () => m.pending ??= (async () => {
    try {
      const g = await exchangeMkt(m.hxp, m.sid, (globalThis as any).__ENV__.BMS_MKT_TOKEN_URL || undefined);
      m.tok = g.token; m.exp = g.expiresAt;
      const rw = g.tables.filter(t => /write/i.test(t.accessType)).map(t => t.tableName);
      const exp = g.expiresAt ? new Date(g.expiresAt).toLocaleTimeString('th-TH') : '-';
      console.info('[ksk] ได้ marketplace token แล้ว · หมดอายุ', exp, '· ตารางที่เขียนได้:', rw.join(', ') || '(ไม่มี)');
      const need = ['missed_appt_followup', 'access_log'].map(x => tablePrefix() + x);
      const miss = need.filter(t => !rw.some(r => r.toLowerCase() === t));
      const grants = g.tables.length ? g.tables.map(t => `${t.tableName}=${t.accessType}`).join(', ') : '(token ไม่ได้ระบุ grantedTables)';
      const detail = `🔑 marketplace token (mkt_) หมดอายุ ${exp} · สิทธิ์ที่ได้รับ: ${grants} · ${launchInfo}`;
      if (miss.length && g.tables.length) setBadge('warn', `🔑 ได้ token แล้ว แต่ไม่มีสิทธิ์เขียน ${miss.join(', ')} — คลิกดูสิทธิ์`, detail);
      else setBadge('ok', `🔑 เชื่อม Marketplace แล้ว · เขียนได้ ${rw.length} ตาราง — คลิกดูสิทธิ์`, detail);
      return m.tok;
    } catch (e) {
      console.warn('[ksk]', e instanceof Error ? e.message : e);
      const em = (e instanceof Error ? e.message : String(e));
      warn('Marketplace', em + ' — ระบบอ่านข้อมูลได้ แต่ยังบันทึกไม่ได้');
      setBadge('warn', '🔒 ขอ marketplace token ไม่สำเร็จ — คลิกดูสาเหตุ', '🔒 ' + em + ' · ' + launchInfo);
      return m.tok || undefined;
    } finally { m.pending = null; }
  })();
  // ทางสำรอง (ดู setMktFallback ใน src/bms.ts) — ถ้าค่าเดิมใช้บันทึกได้ ส่งค่านั้นต่อทั้ง session (/api/sql และ /api/rest)
  let useRaw = false, tried = false;
  const raw = m.hxp;
  if (raw) setMktFallback({
    get: () => (tried && !useRaw ? undefined : raw),
    used: ok => {
      tried = true;
      console.info('[ksk] ทางสำรอง: ส่ง marketplace-token ค่าเดิมจาก HOSxP →', ok ? 'บันทึกได้' : 'ยังบันทึกไม่ได้');
      if (ok && !useRaw) {
        useRaw = true;
        setBadge('ok', '🔑 เชื่อม Marketplace แล้ว (ใช้ token จาก HOSxP โดยตรง) — คลิกดูรายละเอียด',
          '🔑 HOSxP API รับ marketplace-token ค่าที่ HOSxP ส่งมาโดยตรง (mkt_ ที่แลกจาก Marketplace ถูกปฏิเสธว่า no write access) · ' + launchInfo);
      } else if (!ok) {
        setBadge('warn', '🔑 HOSxP API ปฏิเสธการบันทึกทั้ง mkt_ และ token เดิม — คลิกดูรายละเอียด',
          '🔑 Marketplace ออก mkt_ ที่มีสิทธิ์ READWRITE แล้ว แต่ HOSxP API (bms_url) ตอบ "no write access" ทั้งกับ mkt_ และ token เดิมจาก HOSxP — ต้องให้ BMS ตรวจฝั่ง HOSxP API · ' + badge.detail.replace(/^🔑 /, ''));
      }
    },
  });
  setMktProvider(async (force = false) => {
    if (useRaw) return raw;
    const fresh = m.tok && (!m.exp || m.exp - Date.now() > 60_000);
    if (fresh && !force) return m.tok;
    if (m.hxp) return refresh();
    return m.tok || undefined;   // ได้ mkt_ มาตรงจาก HOSxP (ขอใหม่เองไม่ได้)
  });
  if (m.tok) setBadge('ok', '🔑 ได้ marketplace token (mkt_) จาก HOSxP — คลิกดูรายละเอียด', '🔑 ได้ mkt_ จาก HOSxP โดยตรง (ไม่ทราบรายการสิทธิ์) · ' + launchInfo);
  if (m.hxp) void refresh();   // แลกทันทีตอนเปิด → แสดงสิทธิ์ที่ได้รับบนจอ
}

const T0 = performance.now();
const tlog = (what: string) => console.info(`[ksk] ${what} @ ${((performance.now() - T0) / 1000).toFixed(2)} วิ`);
async function main() {
  loadConfig();
  installFetch(base);
  // 1) อ่านพารามิเตอร์ที่ HOSxP แนบมาตอนเปิด แล้ว "ล้าง URL ทันที" ก่อนทำอย่างอื่น
  //    (bms-session-id, token ของ Marketplace, vn/hn และตัวกรอง → ไม่ค้างใน URL / ประวัติเบราว์เซอร์ / log ของ proxy)
  const launch = readLaunch();
  launchInfo = `พารามิเตอร์ที่ได้รับ: ${launch.names.join(', ') || '(ไม่มี)'} · session: ${launch.sid ? 'มี' : 'ไม่มี'}`
    + ` · marketplace token: ${launch.mkt ? 'มี (mkt_)' : launch.hxp ? 'มี (hxp_)' : 'ไม่มี'} · v${V}`;
  const st0 = history.state && typeof history.state.q === 'string' ? history.state.q as string : null;   // F5: ตัวกรองเดิมของแท็บนี้
  history.replaceState({ q: st0 ?? launch.q }, '', base);
  console.info('[ksk] พารามิเตอร์ที่ได้จาก HOSxP:', launch.names.join(', ') || '(ไม่มี)',
    '· marketplace token:', launch.mkt ? 'มี (mkt_)' : launch.hxp ? 'มี API key (hxp_) → ขอ access token' : 'ไม่มี');

  let b = loadSession();
  let fresh = false;
  const sid = launch.sid;
  if (sid !== null) {
    if (!validSessionId(sid)) return needLaunch('bms-session-id ไม่ถูกต้อง');
    // marketplace token: เก็บในหน่วยความจำเท่านั้น · ส่งกับ /api/sql และ /api/rest ตามคู่มือ BMS (Bearer ยังเป็น bms_session_code)
    mktSetup(launch, sid);
    try {
      b = await openSession(sid);
      sessionStorage.setItem(KEY, JSON.stringify(b));
      fresh = true;
      tlog('เปิด session');
    } catch (e) {
      clearSession();
      if (e instanceof BmsExpired) return needLaunch(e.message);
      if (e instanceof BmsError && e.code === 403) return notice('ไม่มีสิทธิ์ใช้ระบบ', e.message);
      return notice('ติดต่อ HOSxP ไม่สำเร็จ', 'ติดต่อ HOSxP (BMS API) ไม่สำเร็จ: ' + (e instanceof Error ? e.message : String(e)));
    }
  }
  if (!b) return needLaunch();
  if (bmsCfg.allowPositions.length && !bmsCfg.allowPositions.some(p => p.trim().toLowerCase() === b!.position.toLowerCase()))
    return notice('ไม่มีสิทธิ์ใช้ระบบ', 'ตำแหน่งของบัญชีนี้ยังไม่ได้รับสิทธิ์ใช้ระบบ กรุณาติดต่อผู้ดูแลระบบ');

  // 2) ฐานบันทึกการติดตาม = ตาราง ksk_* ในฐาน HOSxP · ค่าของโรงพยาบาล · บทบาท
  const bms = b;
  useFuDb(bmsFuDb(bms));
  const src = bmsSrc(bms);
  const ctx = await ctxFor(bms.hospcode, src);
  tlog('ค่าตั้งโรงพยาบาล' + (ctx.auto ? ' (เดาจาก HOSxP)' : ''));
  const user = userOf(bms);
  const session: SpaSession = { user, bms, destroy(cb) { clearSession(); cb?.(); } };
  const fakeReq: any = { session, ip: '' };
  await siteStore.run(ctx, async () => {
    const role = await roleOf(fakeReq);
    tlog('บทบาท');
    const common = { SITE: ctx.SITE, siteAuto: ctx.auto, role, isAdmin: role === 'admin', user };
    setSpaCtx({ session, role, render: (view, locals) => { void show(view, { ...common, ...locals }); } });
    if (fresh) void logAccess(user.username, 'login', null, `bms ${bms.dialect} ${bms.version} spa`.slice(0, 255), '', bms.hospcode);

    // 3) เปลี่ยนหน้าภายในแอปโดยไม่โหลดใหม่ (ไม่มีเซิร์ฟเวอร์ให้จัดเส้นทาง → ใช้ ?page=)
    //    ค่าที่ดึงแล้ว (ค่าตั้งโรงพยาบาล, บทบาท, รายชื่อคลินิก/LAB, สถานะตาราง) อยู่ในหน่วยความจำ → เปลี่ยนตัวกรองเร็วขึ้นมาก
    const pageOf = (u: URL) => u.searchParams.get('page') || (/\/(settings|tables|help)$/.exec(u.pathname)?.[1] ?? '');
    const sameApp = (u: URL) => u.origin === location.origin && u.pathname.startsWith(base) && !/\/(static|assets)\//.test(u.pathname);
    const canonical = (u: URL) => {   // settings → ?page=settings (ลิงก์ในหน้าเขียนแบบสัมพัทธ์เหมือนโหมด Dedicated)
      const pg = pageOf(u);
      const q = new URLSearchParams(u.search); q.delete('page');
      if (pg) q.set('page', pg);
      const qs2 = q.toString();
      return href(qs2 ? '?' + qs2 : '');
    };
    // ตัวกรอง/หน้าปัจจุบันเก็บใน history.state (ไม่แสดงใน URL) — ปุ่มย้อนกลับ/F5 ยังใช้ได้
    let curQ = (history.state?.q as string) ?? '';
    const route = async (url: string, push: boolean) => {
      curQ = new URL(url, location.href).search;
      if (push) history.pushState({ q: curQ }, '', base); else history.replaceState({ q: curQ }, '', base);
      busy(true);
      try { await render(); } finally { busy(false); }
    };
    (window as any).KSK_QS = () => curQ;
    // บันทึก log การเข้าถึงไม่สำเร็จ → แจ้งผู้ใช้บนหน้าจอ (ไม่เงียบ) — แสดงต่อทุกหน้าจนกว่าผู้ใช้จะปิด
    onLogFail(msg => warn('PDPA log', msg));
    if (!launch.mkt && !launch.hxp && !badge.short)
      setBadge('warn', '🔒 อ่านอย่างเดียว (ข้อมูลถูกปิดบัง) — คลิกดูสาเหตุ',
        '🔒 ยังไม่ได้รับ marketplace token จาก HOSxP — ข้อมูลอ่อนไหว (ชื่อ ที่อยู่ เบอร์โทร) ถูกปิดบังโดยระบบ BMS และบันทึกข้อมูลไม่ได้ · ' + launchInfo);
    (window as any).KSK_RELOAD = () => void route(href(curQ), false);
    (window as any).KSK_LOGIN_URL = href('?page=login');
    addEventListener('popstate', e => void route(href((e.state?.q as string) ?? ''), false));

    document.addEventListener('click', e => {
      const a = (e.target as Element).closest?.('a[href]') as HTMLAnchorElement | null;
      if (!a || a.target === '_blank' || a.hasAttribute('download') || e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const raw = a.getAttribute('href') || '';
      if (raw.startsWith('#') || /^(javascript|mailto|tel):/i.test(raw)) return;
      const u = new URL(raw, location.origin + base);
      if (!sameApp(u)) return;
      e.preventDefault();
      if (u.searchParams.has('export')) {
        void (async () => {
          a.classList.add('disabled');
          try {
            const r = await buildReport(src, parseQuery(u.search), { ...user, role }, '');
            if (r.kind === 'csv') { download(r.filename, r.body); void logAccess(user.username, r.action, null, u.search.slice(0, 255), ''); }
          } catch (err) { alert('ส่งออกไม่สำเร็จ: ' + (err instanceof Error ? err.message : err)); }
          finally { a.classList.remove('disabled'); }
        })();
        return;
      }
      void route(canonical(u), true);
    }, true);
    document.addEventListener('submit', e => {
      const f = e.target as HTMLFormElement;
      if (/logout$/.test(f.getAttribute('action') || '')) {
        e.preventDefault();
        void logAccess(user.username, 'logout', null, 'spa', '');
        clearSession();
        void notice('ออกจากระบบแล้ว', 'เปิดใหม่ได้จาก HOSxP Dashboard → ส่วนเสริม Marketplace');
        return;
      }
      if ((f.method || 'get').toLowerCase() !== 'get' || e.defaultPrevented) return;
      const u = new URL(f.getAttribute('action') || href(curQ), location.origin + base);
      if (!sameApp(u)) return;
      e.preventDefault();
      const fd = new FormData(f);
      const sub = (e as SubmitEvent).submitter as HTMLButtonElement | null;
      if (sub?.name) fd.append(sub.name, sub.value);
      u.search = new URLSearchParams(fd as any).toString();
      void route(canonical(u), true);
    }, true);

    // 4) หน้า
    const render = async () => {
      const cur = new URL(href(curQ), location.origin);
      const page = pageOf(cur);
      try {
        if (page === 'login') { clearSession(); return needLaunch('session หมดอายุ'); }
        if (page === 'settings') { await dispatch('GET', '/settings', {}, {}); return; }
        if (page === 'help') { await dispatch('GET', '/help', {}, {}); return; }
        if (page === 'tables') {
          const [status, admins] = await Promise.all([checkHosxpTables(), listAdmins(bms.hospcode)]);
          return show('tables', { ...common, dialect: bms.dialect, status, admins, myKey: userKey(fakeReq), myName: bms.name,
            adminSql: hosxpAdminSql(tablePrefix(), bms.hospcode, userKey(fakeReq), bms.name),
            hospcode: bms.hospcode, ddl: { mysql: hosxpTableDdl('mysql', tablePrefix()), pg: hosxpTableDdl('pg', tablePrefix()) } });
        }
        if (!sc().CLINICS.size) {
          return notice('ยังไม่ได้ตั้งค่าคลินิก', 'ยังไม่มีคลินิกหลักของโรงพยาบาลนี้ — ผู้ดูแลระบบไปที่หน้า "ตั้งค่าโรงพยาบาล" เพื่อเลือกคลินิก', { settingsLink: true });
        }
        const t1 = performance.now();
        const r = await buildReport(src, parseQuery(cur.search), { ...user, role }, '');
        if (r.kind === 'csv') { download(r.filename, r.body); return; }
        console.info(`[ksk] รายงาน ${((performance.now() - t1) / 1000).toFixed(2)} วิ — ${String((r.vm as any).tmTip ?? '')}`);
        await show('index', { ...common, ...r.vm });
        tlog('แสดงหน้า');
      } catch (e) {
        if (e instanceof BmsExpired) { clearSession(); return needLaunch(e.message); }
        console.error(e);
        return notice('เกิดข้อผิดพลาด', e instanceof Error ? e.message : String(e));
      }
    };
    // URL แบบ /settings (ถ้า host ส่ง index.html ให้ทุกเส้นทาง) → ?page=settings (เก็บใน state)
    if (launch.path && launch.path !== base) curQ = new URL(canonical(new URL(launch.path + curQ, location.origin))).search || curQ;
    history.replaceState({ q: curQ }, '', base);
    await render();
  });
}
const tablePrefix = () => ((globalThis as any).__ENV__.FU_TABLE_PREFIX as string) ?? 'ksk_';

main().catch(e => { console.error(e); document.body.textContent = 'เริ่มระบบไม่สำเร็จ: ' + (e instanceof Error ? e.message : e); });
