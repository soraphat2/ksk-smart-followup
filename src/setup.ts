/**
 * หน้าติดตั้งครั้งแรก (/setup)
 * ทำงานเฉพาะตอนที่ยังไม่มีค่าตั้ง (config/settings.json และไม่ได้ตั้ง HOS_DB_HOST ใน .env)
 * ป้องกันด้วย "รหัสติดตั้ง" ที่แสดงในหน้าต่างเซิร์ฟเวอร์ และบันทึกไว้ที่ config/SETUP_CODE.txt
 * — คนอื่นในเครือข่ายที่เปิดหน้าเว็บก่อนผู้ดูแล จึงตั้งค่าระบบแทนไม่ได้
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Request, Response, Router } from 'express';
import rateLimit from 'express-rate-limit';
import bcrypt from 'bcryptjs';
import { Pool } from 'mysql2/promise';
import {
  setupBmsConf, CLINIC_PALETTE, CONFIG_DIR, DbConf, DEFAULT_LABS, defaultSettings, defaultSite, newSecret, saveConfig, Settings, Site, validateSettings,
} from './config';
import { checkFuTables, createFuTables, FU_TABLE_DDL, makePool, q as mq, tableNames } from './db';
import { BMS_BLACKLIST, BmsError, BmsExpired, BmsSession, openSession, validSessionId } from './bms';
import { bmsSrc, HosSrc } from './hossrc';
import { errMsg } from './util';

export const SETUP_CODE_FILE = path.join(CONFIG_DIR, 'SETUP_CODE.txt');
let setupCode = '';

export function createSetupCode(): string {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // ตัดตัวที่สับสน (O/0, I/1)
  const pick = () => Array.from({ length: 4 }, () => abc[crypto.randomInt(abc.length)]).join('');
  setupCode = `${pick()}-${pick()}`;
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  fs.writeFileSync(SETUP_CODE_FILE, setupCode + '\n', { mode: 0o600 });
  return setupCode;
}
function codeOk(v: unknown): boolean {
  const a = Buffer.from(String(v ?? '').trim().toUpperCase());
  const b = Buffer.from(setupCode);
  return !!setupCode && a.length === b.length && crypto.timingSafeEqual(a, b);
}

/* ---------- อ่าน/ตรวจค่าจากฟอร์ม ---------- */
class Bad extends Error {}
const s = (v: unknown, max = 200) => String(v ?? '').trim().slice(0, max);
const n = (v: unknown, def: number) => { const x = Number(v); return Number.isFinite(x) && x > 0 ? Math.trunc(x) : def; };
function dbConf(o: any, defDb: string): DbConf {
  const c = { host: s(o?.host, 255), port: n(o?.port, 3306), database: s(o?.database, 64) || defDb, user: s(o?.user, 80), password: String(o?.password ?? '').slice(0, 200) };
  if (!c.host) throw new Bad('กรุณาระบุ host / IP');
  if (!/^[A-Za-z0-9.\-:_]+$/.test(c.host)) throw new Bad('host ไม่ถูกต้อง');
  if (!c.user) throw new Bad('กรุณาระบุชื่อผู้ใช้ฐานข้อมูล');
  if (!/^[A-Za-z0-9_$]{1,64}$/.test(c.database)) throw new Bad('ชื่อฐานข้อมูลไม่ถูกต้อง');
  if (c.port < 1 || c.port > 65535) throw new Bad('พอร์ตไม่ถูกต้อง');
  return c;
}
const prefixOf = (v: unknown) => { const p = s(v, 20); if (!/^[A-Za-z0-9_]{0,20}$/.test(p)) throw new Bad('คำนำหน้าตารางใช้ได้เฉพาะ a-z 0-9 _'); return p; };

async function withPool<T>(c: DbConf, kind: 'utf8' | 'tis620', fn: (p: Pool) => Promise<T>): Promise<T> {
  const p = makePool(c, kind, 1);
  try { return await fn(p); } finally { await p.end().catch(() => undefined); }
}
/* ---------- แหล่งข้อมูล HOSxP ตามที่เลือกในหน้าติดตั้ง ---------- */
const sessCache = new Map<string, { at: number; s: BmsSession }>();   // ไม่ต้องเรียก PasteJSON ซ้ำทุกครั้งที่ค้นยา
async function setupSession(sid: unknown): Promise<BmsSession> {
  const id = s(sid, 200);
  if (!validSessionId(id)) throw new Bad('กรุณาวาง bms-session-id ที่ได้จาก HOSxP');
  const hit = sessCache.get(id);
  if (hit && Date.now() - hit.at < 10 * 60000 && Date.now() < hit.s.exp) return hit.s;
  const conf = { ...setupBmsConf(), hospitalCode: '' };   // หน้าติดตั้ง: อ่านรหัส รพ. จาก session
  const sess = await openSession(id, conf);
  sessCache.clear();
  sessCache.set(id, { at: Date.now(), s: sess });
  return sess;
}
async function withSrc<T>(o: any, fn: (src: HosSrc, info: { version: string; seenAs: string; charset: string; hospcode?: string; dialect: string }) => Promise<T>): Promise<T> {
  if (o?.source === 'bms') {
    const sess = await setupSession(o.sid);
    return fn(bmsSrc(sess), { version: sess.version, dialect: sess.dialect, charset: '',
      seenAs: `${sess.name}${sess.position ? ' (' + sess.position + ')' : ''}`, hospcode: sess.hospcode });
  }
  const c = dbConf(o, 'hos');
  const pu = makePool(c, 'utf8', 1), pt = makePool(c, 'tis620', 1);
  try {
    const [[info]] = await pu.query('SELECT VERSION() AS v, @@character_set_server AS cs, USER() AS u') as any;
    const q = (sql: string, params: unknown[] = [], tis = false) => mq(tis ? pt : pu, sql, params);
    const src: HosSrc = { kind: 'mysql', dialect: 'mysql', q, qAll: (sql, params, order, tis) => q(`${sql}\nORDER BY ${order}`, params, tis) };
    return await fn(src, { version: String(info.v), seenAs: String(info.u), charset: String(info.cs), dialect: 'mysql' });
  } finally {
    await Promise.all([pu.end().catch(() => undefined), pt.end().catch(() => undefined)]);
  }
}

/** แปลข้อความ error ของ MySQL ให้ผู้ดูแลเข้าใจ */
function explain(e: any): string {
  if (e instanceof BmsExpired || e instanceof BmsError) return e.message;
  const code = e?.code ?? '';
  const m = errMsg(e);
  if (code === 'ECONNREFUSED') return `ต่อไม่ได้: ไม่มี MySQL รอที่ host/พอร์ตนี้ (${m})`;
  if (code === 'ETIMEDOUT' || code === 'ENOTFOUND' || code === 'EHOSTUNREACH') return `ต่อไม่ถึงเครื่องปลายทาง — ตรวจ IP / firewall (${m})`;
  if (code === 'ER_ACCESS_DENIED_ERROR') return `ชื่อผู้ใช้/รหัสผ่านไม่ถูก หรือผู้ใช้นี้ไม่ได้รับอนุญาตจาก IP ของเครื่องนี้ (${m})`;
  if (code === 'ER_BAD_DB_ERROR') return `ยังไม่มีฐานข้อมูลนี้ — ให้ผู้ดูแลฐานข้อมูลสร้างก่อน (ดูคำสั่ง SQL ด้านล่าง) (${m})`;
  if (code === 'ER_DBACCESS_DENIED_ERROR') return `ผู้ใช้นี้ไม่มีสิทธิ์เข้าฐานข้อมูลนี้ (${m})`;
  return m;
}

const HOSXP_TABLES: Array<[string, boolean, string]> = [   // [ตาราง, จำเป็น, ใช้ทำอะไร]
  ['oapp', true, 'นัดหมาย'], ['ovst', true, 'การมารับบริการ'], ['clinic_visit', true, 'visit รายคลินิก'], ['clinic', true, 'รายชื่อคลินิก'],
  ['patient', true, 'ชื่อ/ที่อยู่/เบอร์โทร'], ['opdscreen', false, 'สัญญาณชีพ'], ['lab_head', false, 'ผล LAB'], ['lab_order', false, 'ผล LAB'],
  ['lab_items', false, 'รายชื่อ LAB'], ['ovstdiag', false, 'วินิจฉัย (ตรวจคลินิกความดัน)'], ['opitemrece', false, 'ยาที่ได้รับ'],
  ['drugitems', false, 'ชื่อยา'], ['opduser', false, 'login ด้วยบัญชี HOSxP'], ['thaiaddress', false, 'ชื่อตำบล/อำเภอ'],
  ['patient_line_token', false, 'สถานะ LINE'], ['patient_relation_address', false, 'ข้อมูลญาติ'],
];

export function setupRouter(onDone: () => Promise<void>): Router {
  const r = Router();
  const limiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 300, standardHeaders: true, legacyHeaders: false });
  const codeLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, skipSuccessfulRequests: true, standardHeaders: true, legacyHeaders: false,
    handler: (_q, res) => res.status(429).json({ error: 'ใส่รหัสติดตั้งผิดหลายครั้ง กรุณารอ 15 นาที' }) });

  const guard = (req: Request, res: Response, next: () => void) => {
    if (!codeOk(req.get('x-setup-code'))) { res.status(403).json({ error: 'รหัสติดตั้งไม่ถูกต้อง' }); return; }
    next();
  };
  const wrap = (fn: (req: Request) => Promise<unknown>) => async (req: Request, res: Response) => {
    try { res.json(await fn(req)); }
    catch (e) {
      if (e instanceof Bad) { res.status(400).json({ error: e.message }); return; }
      console.error('[setup]', errMsg(e));
      res.status(400).json({ error: explain(e) });
    }
  };

  r.get('/setup', (_req, res) => res.render('setup', { SITE: defaultSite(), labDefaults: DEFAULT_LABS, palette: CLINIC_PALETTE,
    ddl: FU_TABLE_DDL(tableNames('{P}')).map(d => d.sql.replace(/\n {4}/g, '\n')) }));
  r.post('/setup/api/code', codeLimiter, (req, res) => {
    if (!codeOk(req.body?.code)) { res.status(403).json({ error: 'รหัสติดตั้งไม่ถูกต้อง — ดูในหน้าต่างที่รันเซิร์ฟเวอร์ หรือไฟล์ config/SETUP_CODE.txt' }); return; }
    res.json({ ok: true });
  });
  r.use('/setup/api', limiter, guard);

  /* ---------- ทดสอบ HOSxP ---------- */
  r.post('/setup/api/test-hosxp', wrap(async req => withSrc(req.body, async (src, info) => {
    const tables = [];
    for (const [t, required, use] of HOSXP_TABLES) {
      if (src.kind === 'bms' && BMS_BLACKLIST.includes(t)) continue;   // ตารางต้องห้ามของ BMS API (opduser, opdconfig ...)
      try { await src.q(`SELECT 1 AS x FROM ${t} LIMIT 1`); tables.push({ t, required, use, ok: true }); }
      catch (e) { if (e instanceof BmsExpired) throw e; tables.push({ t, required, use, ok: false, error: explain(e) }); }
    }
    const out: any = { clinics: [], labItems: [], hospital: null };
    try { out.clinics = (await src.q('SELECT clinic, name FROM clinic ORDER BY clinic', [], true)).map(x => [String(x.clinic), String(x.name ?? '').trim()]); } catch { /* */ }
    try { out.labItems = (await src.q('SELECT lab_items_code, lab_items_name FROM lab_items ORDER BY lab_items_name LIMIT 5000', [], true)).map(x => [String(x.lab_items_code), String(x.lab_items_name ?? '').trim()]); } catch { /* */ }
    if (src.kind === 'mysql') try { const h = (await src.q('SELECT hospitalname, hospitalcode FROM opdconfig LIMIT 1', [], true))[0]; if (h) out.hospital = { name: String(h.hospitalname ?? '').trim(), code: String(h.hospitalcode ?? '').trim() }; } catch { /* */ }
    if (info.hospcode && !out.hospital?.code) out.hospital = { name: out.hospital?.name ?? '', code: info.hospcode };
    const missing = tables.filter(t => t.required && !t.ok);
    return { ok: missing.length === 0, source: src.kind, ...info, tables, ...out, missing: missing.map(t => t.t) };
  })));

  r.post('/setup/api/search-drugs', wrap(async req => {
    const kw = s(req.body?.q, 50);
    if (kw.length < 2) return { items: [] };
    return withSrc(req.body?.hosxp, async src => {
      let rows;
      try { rows = await src.q('SELECT icode, name, strength FROM drugitems WHERE name LIKE ? OR icode = ? ORDER BY name LIMIT 30', [`%${kw}%`, kw], true); }
      catch (e: any) {   // HOSxP บางรุ่นไม่มีคอลัมน์ strength
        if (e instanceof BmsExpired || (src.kind === 'mysql' && e?.errno !== 1054)) throw e;
        rows = await src.q('SELECT icode, name FROM drugitems WHERE name LIKE ? OR icode = ? ORDER BY name LIMIT 30', [`%${kw}%`, kw], true);
      }
      return { items: rows.map((x: any) => ({ icode: String(x.icode), name: `${String(x.name ?? '').trim()} ${String(x.strength ?? '').trim()}`.trim() })) };
    });
  }));

  /* ---------- ฐานบันทึกการติดตาม ---------- */
  r.post('/setup/api/test-fu', wrap(async req => {
    const c = dbConf(req.body, 'ksk_followup');
    const prefix = prefixOf(req.body?.prefix);
    return withPool(c, 'utf8', async p => {
      const [[info]] = await p.query('SELECT VERSION() AS v, USER() AS u, @@character_set_server AS cs') as any;
      const t = tableNames(prefix);
      const tables = [];
      for (const d of FU_TABLE_DDL(t)) {
        try { const [[x]] = await p.query(`SELECT COUNT(*) AS c FROM ${d.name}`) as any; tables.push({ table: d.name.replace(/`/g, ''), label: d.label, exists: true, rows: Number(x.c) }); }
        catch (e: any) { tables.push({ table: d.name.replace(/`/g, ''), label: d.label, exists: false, error: e?.errno === 1146 ? '' : explain(e) }); }
      }
      let grants: string[] = [];
      try { grants = ((await p.query('SHOW GRANTS FOR CURRENT_USER()') as any)[0] as any[]).map(g => String(Object.values(g)[0])); } catch { /* */ }
      return { ok: true, version: info.v, seenAs: info.u, charset: info.cs, tables, grants };
    });
  }));

  r.post('/setup/api/create-tables', wrap(async req => {
    const c = dbConf(req.body, 'ksk_followup');
    const prefix = prefixOf(req.body?.prefix);
    return withPool(c, 'utf8', async p => {
      const results = await createFuTables(p, prefix);
      return { ok: results.every(x => x.ok), results };
    });
  }));

  /* ---------- บันทึก ---------- */
  r.post('/setup/api/save', wrap(async req => {
    const b = req.body ?? {};
    const settings: Settings = defaultSettings();
    settings.server.sessionSecret = newSecret();
    settings.server.port = n(b.server?.port, Number(process.env.PORT) || 3000);
    let bmsSess: BmsSession | null = null;
    if (b.hosxp?.source === 'bms') {
      bmsSess = await setupSession(b.hosxp.sid);
      if (!/^\d{5}$/.test(bmsSess.hospcode)) throw new Bad('session ของ HOSxP ไม่มีรหัสสถานพยาบาล 5 หลัก');
      settings.hosxp = { ...settings.hosxp, source: 'bms' };
      settings.bms = { ...setupBmsConf(), hospitalCode: bmsSess.hospcode };
    } else {
      settings.hosxp = { ...dbConf(b.hosxp, 'hos'), source: 'mysql' };
    }
    settings.followup = { ...dbConf(b.followup, 'ksk_followup'), tablePrefix: prefixOf(b.followup?.prefix), autoCreate: b.followup?.autoCreate !== false };
    const modes = (Array.isArray(b.auth?.modes) ? b.auth.modes : []).filter((m: unknown) => (m === 'hosxp' && !bmsSess) || m === 'local');
    settings.auth.modes = bmsSess ? ['bms', ...modes] : modes.length ? modes : ['local'];
    if (!settings.auth.modes.includes('local')) settings.auth.modes.push('local');   // เก็บบัญชีสำรองไว้เสมอ (ใช้ตอน HOSxP ล่ม)
    const csv = (v: unknown) => s(v, 2000).split(',').map(x => x.trim()).filter(Boolean);
    settings.auth.allowUsers = csv(b.auth?.allowUsers);
    settings.auth.allowGroups = csv(b.auth?.allowGroups);
    if (bmsSess) settings.bms.allowPositions = csv(b.auth?.allowPositions);
    const err = validateSettings(settings);
    if (err.length) throw new Bad(err.join(' · '));

    const site: Site = defaultSite();
    site.appName = s(b.site?.appName, 60) || site.appName;
    const hcode = bmsSess?.hospcode || s(b.site?.hospitalCode, 5);
    site.hospital = { code: /^\d{5}$/.test(hcode) ? hcode : '', name: s(b.site?.hospitalName, 120) || 'โรงพยาบาล', shortName: s(b.site?.shortName, 60) || s(b.site?.hospitalName, 60) || 'รพ.', footer: s(b.site?.footer, 200) || site.hospital.footer };
    const clinics = Array.isArray(b.site?.clinics) ? b.site.clinics : [];
    site.clinics = clinics.slice(0, 20).map((c: any, i: number) => ({
      code: s(c.code, 10), abbr: s(c.abbr, 12) || s(c.code, 10), name: s(c.name, 100) || s(c.code, 10),
      color: /^#[0-9a-fA-F]{6}$/.test(String(c.color)) ? String(c.color) : CLINIC_PALETTE[i % CLINIC_PALETTE.length],
    })).filter((c: any) => /^[A-Za-z0-9_-]{1,10}$/.test(c.code));
    if (!site.clinics.length) throw new Bad('กรุณาเลือกคลินิกหลักอย่างน้อย 1 คลินิก');
    for (const [k, v] of Object.entries(site.labs)) {
      v.codes = csv(b.site?.labs?.[k]).filter(x => /^[A-Za-z0-9_-]{1,20}$/.test(x)).slice(0, 20);
    }
    const ht = b.site?.htCheck ?? {};
    const drugs: Record<string, string> = {};
    for (const d of Array.isArray(ht.drugs) ? ht.drugs.slice(0, 50) : []) {
      const ic = s(d.icode, 20); if (/^[A-Za-z0-9_-]{1,20}$/.test(ic)) drugs[ic] = s(d.group, 40) || ic;
    }
    site.htCheck = { enabled: !!ht.enabled && !!s(ht.clinic) && Object.keys(drugs).length > 0, clinic: s(ht.clinic, 10), icd: (s(ht.icd, 10) || 'I10').toUpperCase(), drugs };
    site.area.label = s(b.site?.area?.label, 80) || site.area.label;
    site.area.chw = s(b.site?.area?.chw, 2).replace(/\D/g, '');
    site.area.amp = s(b.site?.area?.amp, 2).replace(/\D/g, '');

    const admin = b.admin ?? {};
    const au = s(admin.username, 50), an = s(admin.name, 100) || au, ap = String(admin.password ?? '');
    if (!/^[A-Za-z0-9._-]{3,50}$/.test(au)) throw new Bad('ชื่อผู้ใช้ผู้ดูแลใช้ได้เฉพาะ a-z 0-9 . _ - ยาว 3–50 ตัว');
    if (ap.length < 10) throw new Bad('รหัสผ่านผู้ดูแลต้องยาวอย่างน้อย 10 ตัว');

    // ตรวจการเชื่อมต่อจริงอีกครั้ง แล้วเตรียมตาราง + บัญชีผู้ดูแล
    if (bmsSess) await bmsSrc(bmsSess).q('SELECT 1 AS x FROM oapp LIMIT 1');
    else await withPool(settings.hosxp, 'utf8', p => p.query('SELECT 1 FROM oapp LIMIT 1'));
    await withPool(settings.followup, 'utf8', async p => {
      if (settings.followup.autoCreate) {
        const res = await createFuTables(p, settings.followup.tablePrefix);
        const bad = res.find(x => !x.ok);
        if (bad) throw new Bad(`สร้างตาราง ${bad.table} ไม่สำเร็จ: ${bad.error}`);
      } else {
        await checkFuTables(p, settings.followup.tablePrefix);
      }
      const t = tableNames(settings.followup.tablePrefix);
      await p.query(`INSERT INTO ${t.users} (username, password_hash, display_name, active) VALUES (?, ?, ?, 1)
                     ON DUPLICATE KEY UPDATE password_hash = VALUES(password_hash), display_name = VALUES(display_name), active = 1`,
        [au, await bcrypt.hash(ap, 12), an]);
      await p.query(`INSERT INTO ${t.log} (username, action, detail) VALUES (?, 'setup', ?)`, [au, 'ติดตั้งระบบครั้งแรก']);
    });

    saveConfig(settings, site);
    try { fs.unlinkSync(SETUP_CODE_FILE); } catch { /* */ }
    sessCache.clear();
    setupCode = '';
    await onDone();
    return { ok: true, portChanged: settings.server.port !== (Number(process.env.PORT) || 3000) };
  }));

  return r;
}
