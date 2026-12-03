/* นิยามสถานะนัด + จับคู่ที่อยู่ -> รพ.สต. */
import { Pool } from 'mysql2/promise';
import { RPST_AMP, RPST_AREA, RPST_CHW } from './config';
import { addDays, dayDiff } from './util';

export interface ApptRow {
  clinic: string;
  hn: string;
  nextdate: string;
  appdate: string;
  v_on: string | null;
  v_early: string | null;
  v_late: string | null;
}
export type ApptStatus = 'ontime' | 'early' | 'late' | 'noshow' | 'pending';

/* SQL นัดแบบ correlated subquery (ใช้เฉพาะ popup ของผู้ป่วยรายคน)
 * v_on    = มาคลินิกในช่วง วันนัด ± เกณฑ์วัน
 * v_early = มาคลินิกครั้งล่าสุดหลังวันทำนัด แต่ก่อน (วันนัด − เกณฑ์วัน)
 * v_late  = มาคลินิกครั้งแรกหลัง (วันนัด + เกณฑ์วัน)
 * พารามิเตอร์: [start, end, hn?] */
export function apptSql(pool: Pool, clinics: string[], g: number, oneHn = false): string {
  const gi = Math.trunc(g);   // ตัวเลขที่ตรวจแล้ว (0–90)
  const inCl = pool.escape(clinics);
  const cv = 'FROM ovst o JOIN clinic_visit cv ON cv.vn = o.vn AND cv.clinic = t.clinic WHERE o.hn = t.hn';
  return `SELECT t.clinic, t.hn, t.nextdate, t.appdate,
       (SELECT MIN(o.vstdate) ${cv}
          AND o.vstdate BETWEEN DATE_SUB(t.nextdate, INTERVAL ${gi} DAY) AND DATE_ADD(t.nextdate, INTERVAL ${gi} DAY)) AS v_on,
       (SELECT MAX(o.vstdate) ${cv}
          AND o.vstdate > t.appdate AND o.vstdate < DATE_SUB(t.nextdate, INTERVAL ${gi} DAY)) AS v_early,
       (SELECT MIN(o.vstdate) ${cv}
          AND o.vstdate > DATE_ADD(t.nextdate, INTERVAL ${gi} DAY)) AS v_late
FROM (SELECT a.clinic, a.hn, a.nextdate, MIN(a.vstdate) AS appdate
      FROM oapp a
      WHERE a.clinic IN (${inCl}) AND a.nextdate BETWEEN ? AND ?${oneHn ? ' AND a.hn = ?' : ''}
      GROUP BY a.hn, a.clinic, a.nextdate) t`;
}

/* ตรงนัด > มาก่อน > มาหลัง > ไม่มาตามนัด (เลยกำหนดแล้ว) > ยังไม่ถึงกำหนด
 * คืนค่า [สถานะ, จำนวนวันที่คลาดจากนัด, วันที่มาจริง] */
export function apptStatus(r: ApptRow, grace: number, today: string): [ApptStatus, number, string | null] {
  if (r.v_on) return ['ontime', 0, r.v_on];
  if (r.v_early) return ['early', dayDiff(r.nextdate, r.v_early), r.v_early];
  if (r.v_late) return ['late', dayDiff(r.v_late, r.nextdate), r.v_late];
  return [addDays(r.nextdate, grace) < today ? 'noshow' : 'pending', 0, null];
}

export const isMiss = (st: ApptStatus, e: boolean, l: boolean, n: boolean) =>
  (e && st === 'early') || (l && st === 'late') || (n && st === 'noshow');

export interface Addr { chwpart: unknown; amppart: unknown; tmbpart: unknown; moopart: unknown }
const t = (v: unknown) => String(v ?? '').trim();
export const mooNum = (v: unknown) => parseInt(String(v ?? '').replace(/\D/g, ''), 10) || 0;

/** ที่อยู่ผู้ป่วย -> รหัส PCU | 'OUT' = นอกเขตรับผิดชอบ | 'UNK' = จับคู่ไม่ได้ */
export function rpstOf(a: Addr): string {
  if (t(a.chwpart) === '' || t(a.amppart) === '') return 'UNK';
  const chw = t(a.chwpart).padStart(2, '0'), amp = t(a.amppart).padStart(2, '0'), tmb = t(a.tmbpart).padStart(2, '0');
  if (chw !== RPST_CHW || amp !== RPST_AMP) return 'OUT';
  const moo = mooNum(a.moopart);
  for (const [code, moos] of RPST_AREA[tmb] ?? []) {
    if (moos === '*' || moos.includes(moo)) return code;
  }
  return 'UNK';
}
