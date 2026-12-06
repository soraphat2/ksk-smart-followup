import './tz';
import fs from 'fs';
import path from 'node:path';
import express, { Express, NextFunction, Request, Response } from 'express';
import session from 'express-session';
import createMemoryStore from 'memorystore';
import helmet from 'helmet';
import { bmsCfg, cfg, DEFAULT_CTX, defaultSite, isConfigured, loadConfig, ROOT, sc, SITE, siteStore } from './config';
import { ctxFor, isMulti } from './sites';
import { attachRole } from './roles';
import { settingsRouter } from './settings';
import { ensureFu, initDb, logAccess } from './db';
import { auth, bmsLimiter, checkCsrf, csrfToken, loginWithBms, requireLogin } from './auth';
import { BmsError, BmsExpired } from './bms';
import { NeedBmsSession, srcFor } from './hossrc';
import { api } from './api';
import { buildReport } from './report';
import { createSetupCode, SETUP_CODE_FILE, setupRouter } from './setup';
import { errMsg } from './util';

const CDN = 'https://cdn.jsdelivr.net';

/** ค่าพื้นฐานของทุกแอปย่อย */
const ASSET_V = (() => { try { return String(JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version); } catch { return '0'; } })();
function baseApp(trustProxy: boolean | number, secure: boolean): Express {
  const app = express();
  app.set('query parser', 'extended');
  app.set('view engine', 'ejs');
  app.set('views', path.join(ROOT, 'views'));
  app.disable('x-powered-by');
  app.locals.V = ASSET_V;   // ต่อท้ายไฟล์ static (?v=) ให้เบราว์เซอร์โหลดไฟล์ใหม่ทุกครั้งที่อัปเดตเวอร์ชัน
  app.locals.SPA = false;   // หน้าเดียวกันใช้กับโหมด SPA (spa/main.ts ตั้งเป็น true)
  if (trustProxy !== false) app.set('trust proxy', trustProxy === true ? true : trustProxy);
  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        'default-src': ["'self'"],
        'script-src': ["'self'", CDN],
        'style-src': ["'self'", "'unsafe-inline'", CDN, 'https://fonts.googleapis.com'],
        'font-src': ["'self'", CDN, 'https://fonts.gstatic.com'],
        'img-src': ["'self'", 'data:', 'https://tile.openstreetmap.org', 'https://*.tile.openstreetmap.org'],
        'connect-src': ["'self'"],
        'frame-ancestors': ["'none'"],
        'upgrade-insecure-requests': secure ? [] : null,
      },
    },
    strictTransportSecurity: secure,
    // OpenStreetMap ต้องการ Referer (ไม่งั้นได้ภาพ "Access blocked") — ส่งเฉพาะชื่อเว็บ ไม่ส่ง path/query
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  }));
  app.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });   // ข้อมูลผู้ป่วย: ห้าม cache
  return app;
}

/** ข้อผิดพลาดจาก BMS API ในหน้าเว็บ → หน้าแจ้งเตือนที่อ่านเข้าใจ */
function bmsFail(req: express.Request, res: express.Response, next: express.NextFunction, e: unknown) {
  if (e instanceof BmsExpired) {
    void logAccess(req.session.user?.username, 'bms_expired', null, null, req.ip, req.session.bms?.hospcode ?? '');
    return req.session.destroy(() => res.redirect('login?e=bms'));
  }
  if (e instanceof NeedBmsSession) return res.status(409).render('notice', { title: 'ต้องเปิดจาก HOSxP', message: e.message, csrf: csrfToken(req) });
  if (e instanceof BmsError) {
    console.error('[bms]', e.message);
    return res.status(502).render('notice', { title: 'อ่านข้อมูลผ่าน BMS API ไม่สำเร็จ', message: e.message, csrf: csrfToken(req) });
  }
  next(e);
}

/** ไม่ให้ bms-session-id หลุดลง log */
const hideSid = (u: string) => u.replace(/((?:bms[-_]session[-_]id|marketplace[-_]token|hxp_token)=)[^&]*/gi, '$1***');
/** พารามิเตอร์ที่ HOSxP แนบมาตอนเปิด addon — ตัดออกจาก URL ทันที (token ห้ามค้างใน URL/ประวัติเบราว์เซอร์) */
const LAUNCH_PARAMS = ['bms-session-id', 'marketplace_token', 'marketplace-token', 'hxp_token', 'vn', 'hn', 'an'];

function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  console.error('[error]', req.method, hideSid(req.originalUrl), errMsg(err));
  if (res.headersSent) return;
  res.status(500).send('เกิดข้อผิดพลาดในการประมวลผล (ดูรายละเอียดใน log ของเซิร์ฟเวอร์)');
}

/* ---------- แอปหลัก (หลังตั้งค่าแล้ว) ---------- */
function buildMainApp(): Express {
  const app = baseApp(cfg.trustProxy, cfg.cookieSecure);
  const MemoryStore = createMemoryStore(session);
  app.use(session({
    name: 'ksk.sid',
    secret: cfg.sessionSecret,
    resave: false,
    saveUninitialized: false,
    rolling: true,
    store: new MemoryStore({ checkPeriod: 60 * 60 * 1000 }),
    proxy: cfg.trustProxy !== false ? true : undefined,   // อ่าน X-Forwarded-Proto เพื่อรู้ว่าเบราว์เซอร์ต่อแบบ https
    cookie: { httpOnly: true, sameSite: 'lax', secure: cfg.cookieSecure, maxAge: cfg.sessionHours * 3600 * 1000 },
  }));
  // COOKIE_SECURE=1 แต่คำขอไม่ใช่ https → เบราว์เซอร์จะไม่ได้ cookie (login ไม่ได้ / CSRF ไม่ผ่าน) — แจ้งใน log ครั้งเดียว
  let warned = false;
  app.use((req, _res, next) => {
    if (cfg.cookieSecure && !req.secure && !warned) {
      warned = true;
      console.warn(`⚠ COOKIE_SECURE=1 แต่ระบบเห็นคำขอเป็น ${req.protocol} (X-Forwarded-Proto=${req.get('x-forwarded-proto') ?? '-'}, TRUST_PROXY=${cfg.trustProxy}) — cookie session จะไม่ถูกส่ง: ${cfg.trustProxy === true ? 'proxy ส่ง X-Forwarded-Proto ไม่ใช่ https — ตั้ง COOKIE_SECURE=0' : 'ตั้ง TRUST_PROXY=true หรือ COOKIE_SECURE=0'}`);
    }
    next();
  });
  app.use(express.urlencoded({ extended: false, limit: '20kb' }));
  // หน้าก่อนเข้าสู่ระบบ: หลายโรงพยาบาลใช้ร่วมกัน → ไม่แสดงชื่อโรงพยาบาลใดโรงพยาบาลหนึ่ง
  app.use((req, res, next) => {
    res.locals.SITE = isMulti() ? { ...SITE, hospital: { ...SITE.hospital, name: 'สำหรับโรงพยาบาลที่ใช้ HOSxP' } } : SITE;
    next();
  });
  app.get('/setup', (_req, res) => res.redirect('login'));   // ตั้งค่าแล้ว: ปิดหน้าติดตั้ง

  // HOSxP เปิดระบบด้วย ?bms-session-id=... → เข้าสู่ระบบให้อัตโนมัติ แล้วตัด id ออกจาก URL ทันที
  app.get('*', (req, res, next) => {
    if (!bmsCfg.enabled || req.query['bms-session-id'] === undefined) return next();
    const u = new URL(req.originalUrl, 'http://x');
    const sid = u.searchParams.get('bms-session-id') ?? '';
    for (const k of LAUNCH_PARAMS) u.searchParams.delete(k);   // launch token ไม่ใช้เป็น credential และไม่เก็บ
    const qs = u.searchParams.toString();
    bmsLimiter(req, res, () => { void loginWithBms(req, res, sid.trim(), './' + (qs ? '?' + qs : '')); });
  });
  app.use(auth);
  app.use(requireLogin);
  // ค่าของโรงพยาบาลผู้ใช้ (รหัสจาก session ของ HOSxP ที่ตรวจกับ hosxp.net แล้ว — ผู้ใช้แก้เองไม่ได้)
  app.use(async (req, res, next) => {
    try {
      const b = req.session.bms;
      let src = null;
      try { src = srcFor(req); } catch { /* บัญชีสำรองที่อ่าน HOSxP ไม่ได้ */ }
      const ctx = await ctxFor(b ? b.hospcode : DEFAULT_CTX.hospcode, src);
      res.locals.SITE = ctx.SITE;
      res.locals.siteAuto = ctx.auto;
      siteStore.run(ctx, () => next());
    } catch (e) { bmsFail(req, res, next, e); }
  });
  app.use(attachRole);   // บทบาท: ผู้ดูแล / ผู้ใช้งาน (src/roles.ts)
  app.use(checkCsrf);
  app.use('/api', api);
  app.use(settingsRouter());

  app.get('/', async (req, res, next) => {
    try {
      if (!sc().CLINICS.size) {
        return res.status(500).render('notice', { title: 'ยังไม่ได้ตั้งค่าคลินิก',
          message: 'ยังไม่มีคลินิกหลักของโรงพยาบาลนี้ — ไปที่หน้า "ตั้งค่าโรงพยาบาล" เพื่อเลือกคลินิก', csrf: csrfToken(req), settingsLink: true });
      }
      const user = req.session.user!;
      const r = await buildReport(srcFor(req), req.query as Record<string, unknown>, { ...user, role: req.role }, csrfToken(req));
      if (r.kind === 'csv') {
        await logAccess(user.username, r.action, null, req.originalUrl.slice(0, 255), req.ip);
        res.set('Content-Type', 'text/csv; charset=UTF-8');
        res.set('Content-Disposition', `attachment; filename="${r.filename}"`);
        res.send(r.body);
        return;
      }
      res.render('index', r.vm);
    } catch (e) { bmsFail(req, res, next, e); }
  });
  app.use(errorHandler);
  return app;
}

/* ---------- แอปติดตั้งครั้งแรก ---------- */
function buildSetupApp(onDone: () => Promise<void>): Express {
  const tp = process.env.TRUST_PROXY ?? '';
  const app = baseApp(/^(true|all)$/i.test(tp) ? true : /^[1-9]\d*$/.test(tp) ? Number(tp) : false, false);
  app.use(express.json({ limit: '300kb' }));
  app.use((req, res, next) => { res.locals.SITE = defaultSite(); next(); });
  app.use(setupRouter(onDone));
  app.use('/api', (_req, res) => { res.status(503).json({ error: 'ระบบยังไม่ได้ติดตั้ง' }); });
  app.use((_req, res) => res.redirect(_req.path === '/' ? 'setup' : 'setup'));
  app.use(errorHandler);
  return app;
}

/* ---------- เริ่มทำงาน ---------- */
const outer = express();
outer.disable('x-powered-by');
outer.get('/healthz', (_req, res) => { res.type('text/plain').send('ok'); });   // สำหรับ liveness/readiness probe
outer.use('/static', express.static(path.join(ROOT, 'public'), { maxAge: '1h', index: false }));
let current: Express;
outer.use((req, res, next) => current(req, res, next));

async function goLive() {
  loadConfig();
  await initDb();
  current = buildMainApp();
  const st = await ensureFu();
  if (!st.ready) console.warn('⚠ ยังเชื่อมฐานบันทึกการติดตามไม่ได้ — จะลองใหม่เมื่อมีคำขอถัดไป');
}

async function main() {
  let port = Number(process.env.PORT) || 3000;
  let host = process.env.HOST || '0.0.0.0';
  if (isConfigured()) {
    try { await goLive(); } catch (e) { console.error(errMsg(e)); process.exit(1); }
    port = cfg.port; host = cfg.host;
  } else {
    const code = createSetupCode();
    current = buildSetupApp(async () => { await goLive(); console.log('✓ ติดตั้งเสร็จแล้ว — เปิดใช้งานระบบ'); });
    const line = '='.repeat(60);
    console.log(`\n${line}\n  ระบบยังไม่ได้ตั้งค่า — เปิดเบราว์เซอร์ไปที่หน้าติดตั้ง\n  http://localhost:${port}/setup\n\n  รหัสติดตั้ง:  ${code}\n  (บันทึกไว้ที่ ${path.relative(ROOT, SETUP_CODE_FILE)} ด้วย)\n${line}\n`);
  }
  outer.listen(port, host, () => {
    console.log(`${(SITE.appName || defaultSite().appName)}: http://${host === '0.0.0.0' ? 'localhost' : host}:${port}/`);
  });
}
void main();
