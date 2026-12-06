/**
 * "เซิร์ฟเวอร์ในเบราว์เซอร์" ของโหมด SPA
 *  - คำขอ fetch('api/...') จาก public/app.js, public/settings.js ถูกส่งเข้า handler ชุดเดียวกับโหมด Dedicated (src/api.ts, src/settings.ts)
 *  - req/res จำลองเท่าที่ handler ใช้ (query, body, session, status/json/send/render)
 */
import { api } from '../src/api';
import { settingsRouter } from '../src/settings';
import type { Handler, SpaRouter } from './shims/express';

export interface SpaSession { user?: { username: string; name: string; source: 'bms' }; bms?: any; destroy(cb?: () => void): void }
export interface SpaCtx { session: SpaSession; role: 'admin' | 'user'; render(view: string, locals: Record<string, unknown>): void }

let ctx: SpaCtx | null = null;
const settings = settingsRouter() as unknown as SpaRouter;
const MOUNTS: Array<[prefix: string, r: SpaRouter]> = [['/api', api as unknown as SpaRouter], ['', settings]];
export const setSpaCtx = (c: SpaCtx) => { ctx = c; };

/** แปลง query string แบบ express (qs): ซ้ำ/ลงท้าย [] → array */
export function parseQuery(search: string | URLSearchParams, brackets = true): Record<string, unknown> {
  const sp = typeof search === 'string' ? new URLSearchParams(search) : search;
  const o: Record<string, unknown> = {};
  for (const [k0, v] of sp) {
    const isArr = brackets && k0.endsWith('[]');
    const k = isArr ? k0.slice(0, -2) : k0;
    const cur = o[k];
    if (cur === undefined) o[k] = isArr ? [v] : v;
    else o[k] = Array.isArray(cur) ? [...cur, v] : [cur, v];
  }
  return o;
}

function parseBody(body: BodyInit | null | undefined, ctype: string): unknown {
  if (body == null) return {};
  if (body instanceof URLSearchParams) return parseQuery(body, false);
  if (body instanceof FormData) return parseQuery(new URLSearchParams(body as any), false);
  const s = String(body);
  if (/json/i.test(ctype) || /^\s*[{[]/.test(s)) { try { return JSON.parse(s || '{}'); } catch { return {}; } }
  return parseQuery(s, false);
}

function findRoute(method: string, path: string): Handler[] | null {
  for (const [prefix, r] of MOUNTS) {
    if (prefix && !path.startsWith(prefix + '/')) continue;
    const rest = path.slice(prefix.length);
    const hit = r.routes.find(x => x.method === method && x.path === rest);
    if (hit) return hit.handlers;
  }
  return null;
}

/** ส่งคำขอเข้า handler แล้วคืน Response เหมือน fetch จริง */
export function dispatch(method: string, path: string, query: Record<string, unknown>, body: unknown): Promise<Response> {
  return new Promise(resolve => {
    const json = (code: number, o: unknown) => resolve(new Response(JSON.stringify(o), { status: code, headers: { 'Content-Type': 'application/json' } }));
    if (!ctx) return json(401, { error: 'ยังไม่ได้เปิดระบบจาก HOSxP', login: true });
    const handlers = findRoute(method, path);
    if (!handlers) return json(404, { error: 'ไม่พบ ' + path });
    let code = 200, done = false;
    const c = ctx;
    const req: any = { method, path, url: path, originalUrl: path, query, body, session: c.session, role: c.role, ip: '', headers: {}, get: () => '' };
    const res: any = {
      locals: { role: c.role, isAdmin: c.role === 'admin' },
      status(n: number) { code = n; return res; },
      set() { return res; }, type() { return res; }, setHeader() { return res; },
      json(o: unknown) { if (!done) { done = true; json(code, o); } return res; },
      send(b: unknown) { if (!done) { done = true; resolve(new Response(typeof b === 'string' ? b : JSON.stringify(b), { status: code })); } return res; },
      render(view: string, locals: Record<string, unknown>) { if (!done) { done = true; c.render(view, { ...res.locals, ...locals }); resolve(new Response('', { status: code })); } return res; },
      redirect() { return res.json({ ok: true }); },
    };
    let i = 0;
    const next = (err?: unknown) => {
      if (done) return;
      if (err) { console.error('[spa]', err); return void res.status(500).json({ error: err instanceof Error ? err.message : String(err) }); }
      const h = handlers[i++];
      if (!h) return void res.status(404).json({ error: 'ไม่พบ ' + path });
      try { const p = h(req, res, next); if (p && typeof (p as Promise<unknown>).catch === 'function') (p as Promise<unknown>).catch(next); }
      catch (e) { next(e); }
    };
    next();
  });
}

/** ดักคำขอ fetch ไปยัง api/... ของแอปนี้ (คำขอไปที่อื่น เช่น BMS API / CDN ผ่านตามปกติ) */
export function installFetch(basePath: string) {
  const real = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const u = new URL(raw, location.href);
    if (u.origin === location.origin && u.pathname.startsWith(basePath + 'api/')) {
      const method = String(init.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
      const h = new Headers(init.headers || {});
      const path = '/' + u.pathname.slice(basePath.length);
      return dispatch(method, path, parseQuery(u.search), method === 'GET' ? {} : parseBody(init.body, h.get('Content-Type') || ''));
    }
    return real(input as RequestInfo, init);
  };
}
