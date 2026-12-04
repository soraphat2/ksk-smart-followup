/* เข้าสู่ระบบ / ออกจากระบบ / CSRF */
import crypto from 'node:crypto';
import { NextFunction, Request, Response, Router } from 'express';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { authCfg, bmsCfg } from './config';
import { BmsError, BmsExpired, BmsSession, openSession, validSessionId } from './bms';
import { ensureFu, fu, logAccess, q, T } from './db';
import { stillAllowed, verifyHosxp } from './hosxpAuth';
import { errMsg, str } from './util';

declare module 'express-session' {
  interface SessionData {
    user?: { username: string; name: string; source: 'bms' | 'hosxp' | 'local'; checkedAt: number };
    /** session ของ BMS API (Bearer อยู่ฝั่งเซิร์ฟเวอร์เท่านั้น) */
    bms?: BmsSession;
    csrf?: string;
  }
}

export function csrfToken(req: Request): string {
  if (!req.session.csrf) req.session.csrf = crypto.randomBytes(24).toString('hex');
  return req.session.csrf;
}

/** ตรวจ CSRF token ทุก POST (จาก header X-CSRF-Token หรือฟิลด์ _csrf) */
export function checkCsrf(req: Request, res: Response, next: NextFunction) {
  if (req.method !== 'POST') return next();
  const sent = req.get('x-csrf-token') ?? str((req.body as Record<string, unknown> | undefined)?._csrf);
  const s = req.session.csrf;
  const ok = !!s && typeof sent === 'string' && sent.length === s.length && crypto.timingSafeEqual(Buffer.from(sent), Buffer.from(s));
  if (ok) return next();
  if (req.path.startsWith('/api/')) return res.status(403).json({ error: 'เซสชันหมดอายุ กรุณารีเฟรชหน้าเว็บ' });
  return res.status(403).send('คำขอไม่ถูกต้อง (CSRF) — กรุณากลับไปหน้าเดิมแล้วลองใหม่');
}

function toLogin(req: Request, res: Response, why = '') {
  if (req.path.startsWith('/api/')) return res.status(401).json({ error: why === 'bms' ? 'session ของ HOSxP หมดอายุ กรุณาเปิดระบบใหม่จาก HOSxP' : 'กรุณาเข้าสู่ระบบใหม่', login: true });
  return res.redirect(why ? 'login?e=' + why : 'login');   // relative: ใช้ได้ทั้งที่ / และใต้ URL ย่อย เช่น /kskfollowup/
}

/** ต้อง login — บัญชี HOSxP จะถูกตรวจซ้ำทุก HOSXP_RECHECK_MINUTES นาที (ถูกปิดบัญชี/ถอดสิทธิ์ = ออกจากระบบทันที) */
export async function requireLogin(req: Request, res: Response, next: NextFunction) {
  const u = req.session.user;
  if (!u) return toLogin(req, res);
  if (u.source === 'bms' && (!req.session.bms || Date.now() > req.session.bms.exp)) {
    await logAccess(u.username, 'bms_expired', null, null, req.ip, req.session.bms?.hospcode ?? '');
    return req.session.destroy(() => toLogin(req, res, 'bms'));
  }
  if (u.source === 'hosxp' && Date.now() - (u.checkedAt ?? 0) > authCfg.recheckMinutes * 60000) {
    try {
      if (!(await stillAllowed(u.username))) {
        await logAccess(u.username, 'session_revoked', null, 'บัญชี HOSxP ถูกปิดหรือไม่มีสิทธิ์แล้ว', req.ip);
        return req.session.destroy(() => toLogin(req, res));
      }
      u.checkedAt = Date.now();
    } catch (e) {
      console.error('[recheck]', errMsg(e));   // HOSxP ติดต่อไม่ได้ชั่วคราว: ให้ใช้งานต่อ แล้วตรวจใหม่ครั้งหน้า
    }
  }
  return next();
}

export const auth = Router();
const DUMMY_HASH = bcrypt.hashSync('dummy-password-for-timing', 10);

const loginView = (req: Request, error: string) => ({ csrf: csrfToken(req), error, modes: authCfg.modes, bms: bmsCfg.enabled });
const E_MSG: Record<string, string> = { bms: 'session ของ HOSxP หมดอายุ กรุณาเปิดระบบใหม่จากเมนูใน HOSxP' };
auth.get('/login', (req, res) => {
  if (req.session.user) return res.redirect('./');
  res.render('login', loginView(req, E_MSG[str(req.query.e)] ?? ''));
});

const tooMany = (req: Request, res: Response) =>
  res.status(429).render('login', loginView(req, 'พยายามเข้าสู่ระบบบ่อยเกินไป กรุณารอ 15 นาที'));

/* ---------- เข้าสู่ระบบด้วย bms-session-id (เปิดจาก HOSxP) ---------- */
export const bmsLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false, skipSuccessfulRequests: true,
  handler: tooMany });

/** ชื่อผู้ใช้สำหรับ log: รหัสแพทย์/เจ้าหน้าที่ใน HOSxP + ชื่อ */
const bmsUsername = (b: BmsSession) => (`${b.doctorCode && !/^0+$/.test(b.doctorCode) ? b.doctorCode + ':' : ''}${b.name}` || 'hosxp-user').slice(0, 50);

export async function loginWithBms(req: Request, res: Response, sessionId: string, next: string) {
  const fail = (code: number, msg: string) => res.status(code).render('login', loginView(req, msg));
  if (!bmsCfg.enabled) return fail(404, 'ระบบนี้ไม่ได้เปิดการเข้าสู่ระบบจาก HOSxP');
  if (!validSessionId(sessionId)) return fail(400, 'bms-session-id ไม่ถูกต้อง');
  let b: BmsSession;
  try {
    b = await openSession(sessionId);
  } catch (e) {
    const reason = e instanceof BmsExpired ? 'bms_expired' : e instanceof BmsError ? 'bms_' + e.code : 'bms_error';
    console.error('[login:bms]', errMsg(e));
    await logAccess(undefined, 'login_fail', null, reason + ': ' + errMsg(e).slice(0, 180), req.ip, '');
    if (e instanceof BmsExpired) return fail(401, e.message);
    if (e instanceof BmsError && e.code === 403) return fail(403, e.message);
    return fail(502, 'ติดต่อ HOSxP (BMS API) ไม่สำเร็จ: ' + errMsg(e));
  }
  if (bmsCfg.allowPositions.length && !bmsCfg.allowPositions.some(p => p.trim().toLowerCase() === b.position.toLowerCase())) {
    await logAccess(bmsUsername(b), 'login_fail', null, 'bms_position_not_allowed: ' + b.position, req.ip, b.hospcode);
    return fail(403, 'ตำแหน่งของบัญชีนี้ยังไม่ได้รับสิทธิ์ใช้ระบบ กรุณาติดต่อผู้ดูแลระบบ');
  }
  const user = { username: bmsUsername(b), name: b.position ? `${b.name} (${b.position})` : b.name, source: 'bms' as const };
  req.session.regenerate(err => {
    if (err) { console.error('[login:bms]', errMsg(err)); return fail(500, 'เข้าสู่ระบบไม่สำเร็จ'); }
    req.session.user = { ...user, checkedAt: Date.now() };
    req.session.bms = b;
    csrfToken(req);
    req.session.save(() => {
      void logAccess(user.username, 'login', null, `bms ${b.dialect} ${b.version}`.slice(0, 255), req.ip, b.hospcode);
      res.redirect(next);
    });
  });
}

/** วาง bms-session-id เองที่หน้า login */
auth.post('/login/bms', bmsLimiter, checkCsrf, (req, res) =>
  loginWithBms(req, res, str((req.body as Record<string, unknown>)?.sid).trim(), '../'));
auth.post('/login',
  // จำกัดการลองผิดต่อ IP และต่อชื่อผู้ใช้
  rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false, skipSuccessfulRequests: true, handler: tooMany }),
  rateLimit({ windowMs: 15 * 60 * 1000, limit: 5, standardHeaders: false, legacyHeaders: false, skipSuccessfulRequests: true, handler: tooMany,
    keyGenerator: req => 'u:' + str((req.body as Record<string, unknown>)?.username).trim().toLowerCase() }),
  checkCsrf,
  async (req, res) => {
    const b = req.body as Record<string, unknown>;
    const username = str(b.username).trim().slice(0, 50), password = str(b.password);
    const fail = (msg: string) => res.status(401).render('login', loginView(req, msg));
    const BAD = 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง';
    if (!username || !password) return fail(BAD);

    let who: { username: string; name: string; source: 'hosxp' | 'local' } | null = null;
    let failReason = 'not_found';
    for (const mode of authCfg.modes) {
      if (mode === 'bms') continue;   // bms ไม่ใช้รหัสผ่าน (เข้าจาก HOSxP)
      try {
        if (mode === 'hosxp') {
          const r = await verifyHosxp(username, password);
          if (r.ok) { who = { username: r.username, name: r.name, source: 'hosxp' }; break; }
          failReason = 'hosxp_' + r.reason;
          if (r.reason !== 'not_found') break;   // พบบัญชีใน HOSxP แต่ไม่ผ่าน -> ไม่ลองบัญชีสำรอง
        } else {
          const st = await ensureFu();
          if (!st.ready) { failReason = 'local_db_down'; continue; }
          const u = (await q(fu, `SELECT username, password_hash, display_name, active FROM ${T.users} WHERE username = ?`, [username]))[0];
          const ok = await bcrypt.compare(password, u ? String(u.password_hash) : DUMMY_HASH);
          if (u && ok && Number(u.active)) { who = { username: String(u.username), name: String(u.display_name), source: 'local' }; break; }
          failReason = !u ? 'local_not_found' : !ok ? 'local_bad_password' : 'local_disabled';
          break;
        }
      } catch (e) {
        console.error(`[login:${mode}]`, errMsg(e));
        failReason = mode + '_error';   // เช่น HOSxP ล่ม -> ลองวิธีถัดไป (บัญชีสำรอง)
      }
    }

    if (!who) {
      await logAccess(username, 'login_fail', null, failReason, req.ip);
      if (failReason === 'hosxp_disabled') return fail('บัญชีนี้ถูกปิดการใช้งานใน HOSxP');
      if (failReason === 'hosxp_not_allowed') return fail('บัญชีนี้ยังไม่ได้รับสิทธิ์ใช้ระบบติดตามผู้ป่วยขาดนัด กรุณาติดต่อผู้ดูแลระบบ');
      if (failReason.endsWith('_error') || failReason === 'local_db_down') return fail('ระบบตรวจสอบบัญชีขัดข้องชั่วคราว กรุณาลองใหม่หรือติดต่อผู้ดูแล');
      return fail(BAD);
    }
    const user = who;
    req.session.regenerate(err => {
      if (err) { console.error('[login]', errMsg(err)); return fail('เข้าสู่ระบบไม่สำเร็จ'); }
      req.session.user = { ...user, checkedAt: Date.now() };
      csrfToken(req);
      req.session.save(() => {
        void logAccess(user.username, 'login', null, user.source, req.ip);
        res.redirect('./');
      });
    });
  });

auth.post('/logout', checkCsrf, (req, res) => {
  const who = req.session.user?.username, hc = req.session.bms?.hospcode;
  req.session.destroy(() => {
    void logAccess(who, 'logout', null, null, req.ip, hc);
    res.redirect('login');
  });
});
