/**
 * สิทธิ์ตามบทบาท (role-based access)
 *
 *   ผู้ดูแล (admin)  — แก้ "ตั้งค่าโรงพยาบาล", ปักหมุดหน่วยบริการ, จัดการรายชื่อผู้ดูแล, ลบบันทึกการติดตามของทุกคน
 *   ผู้ใช้งาน (user)  — ดูรายงาน, ดูรายละเอียดผู้ป่วย, บันทึกการติดตาม, ลบบันทึกที่ตัวเองบันทึก
 *
 * ใครเป็นผู้ดูแลของโรงพยาบาลนั้น (ข้อใดข้อหนึ่ง):
 *   1) อยู่ในตาราง site_admin ของโรงพยาบาลนั้น (เพิ่ม/ลบได้ที่หน้าตั้งค่า โดยผู้ดูแลเท่านั้น)
 *   2) SITE_ADMINS ใน env — รูปแบบ  รหัสรพ:doctor_code  คั่นด้วย ,  เช่น 11011:0123,11011:0456
 *   3) SITE_ADMIN_POSITIONS ใน env — ตำแหน่งใน HOSxP (ค่าเริ่มต้นว่าง = ไม่ให้สิทธิ์ด้วยตำแหน่ง)
 *   4) บัญชีสำรองของผู้ติดตั้งระบบ (local)
 * ผู้ดูแลคนแรกของโรงพยาบาล: ผู้ดูแลฐานข้อมูลเพิ่มแถวใน site_admin ด้วย SQL (หน้า "ตารางที่ต้องใช้" สร้างคำสั่งให้)
 *   หรือ SITE_ADMINS · ปุ่ม "ขอเป็นผู้ดูแลคนแรก" เปิดได้ด้วย SITE_ALLOW_CLAIM=1 (ปิดเป็นค่าเริ่มต้น)
 */
import { NextFunction, Request, Response } from 'express';
import { sc } from './config';
import { isMulti } from './sites';
import { ensureFu, fu, fuDelete, fuUpsert, logAccess, q, T } from './db';
import { errMsg } from './util';

export type Role = 'admin' | 'user';
declare module 'express-serve-static-core' {
  interface Request { role?: Role }
}

const envList = (k: string) => (process.env[k] ?? '').split(',').map(x => x.trim()).filter(Boolean);
const adminPositions = () => envList('SITE_ADMIN_POSITIONS').map(x => x.toLowerCase());
const envAdmins = (hc: string) => envList('SITE_ADMINS')
  .map(x => x.split(':')).filter(([h, k]) => h === hc && k).map(([, k]) => 'dr:' + k);
/** ปุ่ม "ขอเป็นผู้ดูแลคนแรก" ปิดเป็นค่าเริ่มต้น (ผู้ใช้ทั่วไปไม่ควรเห็น) — ผู้ดูแลคนแรกเพิ่มด้วย SITE_ADMINS หรือ SQL ในฐาน */
const claimAllowed = () => /^(1|true|yes|on)$/i.test(process.env.SITE_ALLOW_CLAIM ?? '');

/** รหัสประจำตัวผู้ใช้ที่ใช้เทียบสิทธิ์: doctor_code จาก HOSxP (คงที่ ไม่ขึ้นกับชื่อ) ถ้าไม่มีใช้ชื่อผู้ใช้ */
export function userKey(req: Request): string {
  const u = req.session.user;
  if (!u) return '';
  const dc = req.session.bms?.doctorCode ?? '';
  if (u.source === 'bms' && dc && !/^0+$/.test(dc)) return 'dr:' + dc;
  return `${u.source}:${u.username}`.slice(0, 60);
}

const TTL = 60 * 1000;
const cache = new Map<string, { at: number; list: AdminRow[] }>();
export interface AdminRow { user_key: string; display_name: string; added_by: string; added_at: string }

export async function listAdmins(hc: string): Promise<AdminRow[]> {
  const hit = cache.get(hc);
  if (hit && Date.now() - hit.at < TTL) return hit.list;
  let list: AdminRow[] = [];
  try {
    if ((await ensureFu()).ready) {
      list = (await q(fu, `SELECT user_key, display_name, added_by, added_at FROM ${T.admin} WHERE hospcode = ? ORDER BY added_at`, [hc]))
        .map(r => ({ user_key: String(r.user_key), display_name: String(r.display_name ?? ''), added_by: String(r.added_by ?? ''), added_at: String(r.added_at ?? '') }));
    }
  } catch (e) { console.error('[site_admin]', errMsg(e)); }
  cache.set(hc, { at: Date.now(), list });
  return list;
}

export async function roleOf(req: Request): Promise<Role> {
  const u = req.session.user;
  if (!u) return 'user';
  if (u.source === 'local') return 'admin';
  const hc = sc().hospcode, key = userKey(req);
  if (envAdmins(hc).includes(key)) return 'admin';
  const pos = (req.session.bms?.position ?? '').trim().toLowerCase();
  if (pos && adminPositions().includes(pos)) return 'admin';
  return (await listAdmins(hc)).some(a => a.user_key === key) ? 'admin' : 'user';
}

/** โรงพยาบาลนี้ยังไม่มีผู้ดูแลเลย → ผู้ใช้ HOSxP ขอเป็นผู้ดูแลคนแรกได้ */
export async function canClaim(req: Request): Promise<boolean> {
  const u = req.session.user;
  // โหมดโรงพยาบาลเดียว (MySQL ตรง) มีบัญชีสำรองของผู้ติดตั้งเป็นผู้ดูแลอยู่แล้ว → ไม่เปิดให้ขอสิทธิ์
  if (!u || u.source === 'local' || !claimAllowed() || !isMulti()) return false;
  const hc = sc().hospcode;
  if (envAdmins(hc).length || adminPositions().length) return false;
  if (!(await ensureFu()).ready) return false;
  return (await listAdmins(hc)).length === 0;
}

const displayOf = (req: Request) => (req.session.user?.name ?? '').slice(0, 120);

export async function addAdmin(req: Request, key: string, display: string) {
  const hc = sc().hospcode;
  await fuUpsert(T.admin, { hospcode: hc, user_key: key.slice(0, 60), display_name: display.slice(0, 120), added_by: req.session.user!.username },
    ['hospcode', 'user_key'], ['display_name']);
  cache.delete(hc);
  await logAccess(req.session.user!.username, 'admin_add', null, `${key} ${display}`, req.ip);
}

export async function removeAdmin(req: Request, key: string) {
  const hc = sc().hospcode;
  await fuDelete(T.admin, { hospcode: hc, user_key: key });
  cache.delete(hc);
  await logAccess(req.session.user!.username, 'admin_del', null, key, req.ip);
}

/** ขอเป็นผู้ดูแลคนแรก (ตรวจซ้ำในฐานข้อมูลก่อนบันทึก) */
export async function claimAdmin(req: Request): Promise<boolean> {
  cache.delete(sc().hospcode);
  if (!(await canClaim(req))) return false;
  await addAdmin(req, userKey(req), displayOf(req));
  return true;
}

/** ผู้ใช้ที่เคยเข้าระบบของโรงพยาบาลนี้ (ให้ผู้ดูแลเลือกเพิ่มเป็นผู้ดูแล) */
/** ชื่อผู้ใช้ใน log (จาก HOSxP = "doctor_code:ชื่อ") → user_key แบบเดียวกับ userKey() */
export const keyFromLogin = (username: string) => {
  const m = /^([^:\s]+):./.exec(username);
  return (m && !/^0+$/.test(m[1]) ? 'dr:' + m[1] : 'bms:' + username).slice(0, 60);
};
export async function recentUsers(hc: string): Promise<Array<{ key: string; username: string; last: string }>> {
  try {
    // detail ของ log login: 'bms ...' = เปิดจาก HOSxP, 'hosxp' = รหัสผ่าน HOSxP, 'local' = บัญชีสำรอง (เป็นผู้ดูแลอยู่แล้ว)
    const rows = await q(fu, `SELECT username, MIN(detail) AS how, MAX(created_at) AS last FROM ${T.log}
        WHERE hospcode = ? AND action = 'login' AND username IS NOT NULL GROUP BY username ORDER BY MAX(created_at) DESC LIMIT 100`, [hc]);
    return rows.filter(r => !/^local/.test(String(r.how ?? ''))).map(r => {
      const u = String(r.username);
      return { key: /^hosxp/.test(String(r.how ?? '')) ? `hosxp:${u}`.slice(0, 60) : keyFromLogin(u), username: u, last: String(r.last ?? '') };
    });
  } catch (e) { console.error('[recentUsers]', errMsg(e)); return []; }
}

/** middleware: ใส่บทบาทให้คำขอ (หลังรู้ว่าเป็นโรงพยาบาลไหนแล้ว) */
export async function attachRole(req: Request, res: Response, next: NextFunction) {
  try {
    req.role = await roleOf(req);
    res.locals.role = req.role;
    res.locals.isAdmin = req.role === 'admin';
    next();
  } catch (e) { next(e); }
}

export const isAdmin = (req: Request) => req.role === 'admin';
/** จำนวนผู้ดูแลที่กำหนดผ่าน env (SITE_ADMINS / SITE_ADMIN_POSITIONS) ของโรงพยาบาลนี้ */
export const envAdminCount = (hc: string) => envAdmins(hc).length + adminPositions().length;
export const denyJson = (res: Response, msg = 'เฉพาะผู้ดูแลระบบของโรงพยาบาลเท่านั้น') => res.status(403).json({ error: msg });
