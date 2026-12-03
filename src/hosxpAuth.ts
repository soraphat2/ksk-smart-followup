/**
 * ตรวจบัญชีเจ้าหน้าที่จากตาราง opduser ของ HOSxP
 *   loginname        = ชื่อผู้ใช้
 *   passweb          = MD5 ของรหัสผ่าน (hex 32 ตัว — เทียบแบบไม่สนตัวพิมพ์เล็ก/ใหญ่)
 *   account_disable  = 'Y' คือปิดการใช้งาน
 * ระบบนี้อ่านอย่างเดียว ไม่แก้ไขข้อมูลใน opduser
 */
import crypto from 'node:crypto';
import iconv from 'iconv-lite';
import { authCfg } from './config';
import { hosTis, q } from './db';

export type StaffCheck =
  | { ok: true; username: string; name: string }
  | { ok: false; reason: 'not_found' | 'bad_password' | 'disabled' | 'not_allowed' };

interface StaffRow { loginname: string; passweb: string; name: string; disabled: boolean; group: string | null }

const md5hex = (b: Buffer) => crypto.createHash('md5').update(b).digest('hex');
const DUMMY = '0'.repeat(32);

/** เทียบรหัสผ่านกับ passweb (ลองทั้ง UTF-8 และ TIS-620 เผื่อรหัสผ่านมีอักษรไทย) */
export function passwebMatches(stored: string, password: string): { utf8: boolean; tis620: boolean } {
  const s = String(stored ?? '').trim().toLowerCase();
  const valid = /^[0-9a-f]{32}$/.test(s);
  const target = Buffer.from(valid ? s : DUMMY);
  const eq = (h: string) => crypto.timingSafeEqual(Buffer.from(h), target) && valid;
  return {
    utf8: eq(md5hex(Buffer.from(password, 'utf8'))),
    tis620: eq(md5hex(iconv.encode(password, 'tis620'))),
  };
}

export async function fetchStaff(loginname: string): Promise<StaffRow | null> {
  const cols = ['loginname', 'passweb', 'name', 'account_disable'];
  const useGroup = authCfg.allowGroups.length > 0;
  if (useGroup) cols.push(authCfg.groupColumn);   // ชื่อคอลัมน์ผ่านการตรวจรูปแบบใน config แล้ว
  const rows = await q(hosTis, `SELECT ${cols.map(c => '`' + c + '`').join(', ')} FROM opduser WHERE loginname = ? LIMIT 2`, [loginname]);
  if (rows.length !== 1) return null;   // ไม่พบ หรือ loginname ซ้ำ (ไม่ยอมให้เข้า)
  const r = rows[0];
  return {
    loginname: String(r.loginname ?? '').trim(),
    passweb: String(r.passweb ?? ''),
    name: String(r.name ?? '').trim(),
    disabled: String(r.account_disable ?? '').trim().toUpperCase() === 'Y',
    group: useGroup ? String(r[authCfg.groupColumn] ?? '').trim() : null,
  };
}

export function isAllowed(s: StaffRow): boolean {
  const { allowUsers, allowGroups } = authCfg;
  if (!allowUsers.length && !allowGroups.length) return true;
  return allowUsers.includes(s.loginname.toLowerCase()) || (s.group !== null && allowGroups.includes(s.group));
}

export async function verifyHosxp(loginname: string, password: string): Promise<StaffCheck> {
  const s = await fetchStaff(loginname);
  const m = passwebMatches(s ? s.passweb : DUMMY, password);   // คำนวณเสมอ เพื่อให้เวลาตอบสนองใกล้เคียงกัน
  if (!s) return { ok: false, reason: 'not_found' };
  if (!password || !(m.utf8 || m.tis620)) return { ok: false, reason: 'bad_password' };
  if (s.disabled) return { ok: false, reason: 'disabled' };
  if (!isAllowed(s)) return { ok: false, reason: 'not_allowed' };
  return { ok: true, username: s.loginname, name: s.name || s.loginname };
}

/** ตรวจซ้ำระหว่างใช้งาน: บัญชีถูกปิดหรือถูกถอดสิทธิ์ใน HOSxP แล้วหรือยัง */
export async function stillAllowed(loginname: string): Promise<boolean> {
  const s = await fetchStaff(loginname);
  return !!s && !s.disabled && isAllowed(s);
}
