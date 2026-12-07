/* นิยามสถานะนัด + จับคู่ที่อยู่ -> รพ.สต. */
import { sc } from './config';
import type { HosSrc } from './hossrc';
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

/* จับคู่นัดกับการมาคลินิก (ทำในโค้ด — ใช้ได้ทั้ง MySQL และ PostgreSQL)
 * v_on    = มาคลินิกในช่วง วันนัด ± เกณฑ์วัน
 * v_early = มาคลินิกครั้งล่าสุดหลังวันทำนัด แต่ก่อน (วันนัด − เกณฑ์วัน)
 * v_late  = มาคลินิกครั้งแรกหลัง (วันนัด + เกณฑ์วัน)
 * clVis: "clinic|hn" => วันที่มา (เรียงน้อยไปมาก) */
export function matchVisits(rows: ApptRow[], clVis: Map<string, string[]>, grace: number) {
  for (const r of rows) {
    const lo = addDays(r.nextdate, -grace), hi = addDays(r.nextdate, grace);
    for (const d of clVis.get(`${r.clinic}|${r.hn}`) ?? []) {
      if (d <= r.appdate) continue;
      if (d < lo) r.v_early = d;                          // ครั้งล่าสุดก่อนช่วงตรงนัด
      else if (d <= hi) { if (!r.v_on) r.v_on = d; }
      else { r.v_late = d; break; }                       // ครั้งแรกหลังช่วงตรงนัด
    }
  }
}

/**
 * SQL นัด (กลุ่มตาม hn/คลินิก/วันนัด) — พารามิเตอร์: [clinics[], start, end, hn?]
 * noCancel = ตัดนัดที่ยกเลิก (oapp_status_id = 4) — HOSxP บางรุ่นไม่มีคอลัมน์นี้ ใช้ fetchAppts() ซึ่งข้ามเงื่อนไขให้เอง
 */
/*
 * คำสั่ง SQL เขียนเป็นข้อความเต็มทุกแบบ (ไม่ต่อชิ้นส่วนเงื่อนไขเข้าไปกลางคำสั่ง) และเป็น SQL มาตรฐาน
 * ที่รันได้ทั้ง MySQL, MariaDB และ PostgreSQL — ค่าทุกตัวส่งเป็นพารามิเตอร์ (?)
 */
const APPT_ALL = `SELECT a.clinic, a.hn, a.nextdate, MIN(a.vstdate) AS appdate
FROM oapp a
WHERE a.clinic IN (?) AND a.nextdate BETWEEN ? AND ?
  AND (a.oapp_status_id IS NULL OR a.oapp_status_id <> 4)
GROUP BY a.hn, a.clinic, a.nextdate`;
const APPT_ALL_NOSTATUS = `SELECT a.clinic, a.hn, a.nextdate, MIN(a.vstdate) AS appdate
FROM oapp a
WHERE a.clinic IN (?) AND a.nextdate BETWEEN ? AND ?
GROUP BY a.hn, a.clinic, a.nextdate`;
const APPT_ONE = `SELECT a.clinic, a.hn, a.nextdate, MIN(a.vstdate) AS appdate
FROM oapp a
WHERE a.clinic IN (?) AND a.nextdate BETWEEN ? AND ? AND a.hn = ?
  AND (a.oapp_status_id IS NULL OR a.oapp_status_id <> 4)
GROUP BY a.hn, a.clinic, a.nextdate`;
const APPT_ONE_NOSTATUS = `SELECT a.clinic, a.hn, a.nextdate, MIN(a.vstdate) AS appdate
FROM oapp a
WHERE a.clinic IN (?) AND a.nextdate BETWEEN ? AND ? AND a.hn = ?
GROUP BY a.hn, a.clinic, a.nextdate`;
/** นัด (ไม่นับนัดยกเลิก oapp_status_id = 4 ถ้ามีคอลัมน์นี้) · oneHn = เฉพาะผู้ป่วย 1 ราย (พารามิเตอร์ตัวที่ 4) */
export const APPT_SQL = (oneHn = false, noCancel = true) =>
  oneHn ? (noCancel ? APPT_ONE : APPT_ONE_NOSTATUS) : (noCancel ? APPT_ALL : APPT_ALL_NOSTATUS);

/** โรงพยาบาลที่ตาราง oapp ไม่มีคอลัมน์ oapp_status_id (จำไว้ ไม่ต้องลองซ้ำ) */
const noStatusCol = new Set<string>();
export const hasCancelFilter = () => !noStatusCol.has(sc().hospcode);

/** ดึงนัดพร้อมตัดนัดยกเลิก — ถ้าไม่มีคอลัมน์ oapp_status_id ให้ดึงแบบไม่ตัด */
export async function fetchAppts(src: HosSrc, params: unknown[], oneHn = false): Promise<ApptRow[]> {
  const hc = sc().hospcode;
  const run = (noCancel: boolean) => src.qAll(APPT_SQL(oneHn, noCancel), params, 'a.hn, a.clinic, a.nextdate');
  if (!noStatusCol.has(hc)) {
    try { return (await run(true)).map(toAppt); }
    catch (e) {
      if (!/oapp_status_id/i.test(e instanceof Error ? e.message : String(e))) throw e;
      noStatusCol.add(hc);
      console.warn(`[oapp] ${hc || 'โรงพยาบาลนี้'}: ไม่มีคอลัมน์ oapp_status_id — นับนัดโดยไม่ตัดนัดยกเลิก`);
    }
  }
  return (await run(false)).map(toAppt);
}
/*
 * นัด + สถานะการมา คำนวณในฐานข้อมูล (ไม่ต้องดึง visit หลายหมื่นแถวมาจับคู่)
 *  v_before = มาคลินิกครั้งล่าสุด หลังวันทำนัด และก่อนวันนัด
 *  v_after  = มาคลินิกครั้งแรก ตั้งแต่วันนัด ถึงวันนี้
 * ช่วง ± เกณฑ์วัน เทียบในโค้ด (ไม่ใช้ฟังก์ชันวันที่ของฐาน) — SQL มาตรฐาน ใช้ได้ MySQL / MariaDB / PostgreSQL
 * พารามิเตอร์: [วันนี้, clinics[], เริ่ม, สิ้นสุด, hn?]
 */
const ST_ALL = `SELECT t.clinic, t.hn, t.nextdate, t.appdate,
  (SELECT MAX(o.vstdate) FROM ovst o JOIN clinic_visit cv ON cv.vn = o.vn
    WHERE o.hn = t.hn AND cv.clinic = t.clinic AND o.vstdate > t.appdate AND o.vstdate < t.nextdate) AS v_before,
  (SELECT MIN(o.vstdate) FROM ovst o JOIN clinic_visit cv ON cv.vn = o.vn
    WHERE o.hn = t.hn AND cv.clinic = t.clinic AND o.vstdate >= t.nextdate AND o.vstdate <= ?) AS v_after
FROM (SELECT a.clinic, a.hn, a.nextdate, MIN(a.vstdate) AS appdate
  FROM oapp a
  WHERE a.clinic IN (?) AND a.nextdate BETWEEN ? AND ?
    AND (a.oapp_status_id IS NULL OR a.oapp_status_id <> 4)
  GROUP BY a.hn, a.clinic, a.nextdate) t`;
const ST_ALL_NOSTATUS = `SELECT t.clinic, t.hn, t.nextdate, t.appdate,
  (SELECT MAX(o.vstdate) FROM ovst o JOIN clinic_visit cv ON cv.vn = o.vn
    WHERE o.hn = t.hn AND cv.clinic = t.clinic AND o.vstdate > t.appdate AND o.vstdate < t.nextdate) AS v_before,
  (SELECT MIN(o.vstdate) FROM ovst o JOIN clinic_visit cv ON cv.vn = o.vn
    WHERE o.hn = t.hn AND cv.clinic = t.clinic AND o.vstdate >= t.nextdate AND o.vstdate <= ?) AS v_after
FROM (SELECT a.clinic, a.hn, a.nextdate, MIN(a.vstdate) AS appdate
  FROM oapp a
  WHERE a.clinic IN (?) AND a.nextdate BETWEEN ? AND ?
  GROUP BY a.hn, a.clinic, a.nextdate) t`;
const ST_ONE = `SELECT t.clinic, t.hn, t.nextdate, t.appdate,
  (SELECT MAX(o.vstdate) FROM ovst o JOIN clinic_visit cv ON cv.vn = o.vn
    WHERE o.hn = t.hn AND cv.clinic = t.clinic AND o.vstdate > t.appdate AND o.vstdate < t.nextdate) AS v_before,
  (SELECT MIN(o.vstdate) FROM ovst o JOIN clinic_visit cv ON cv.vn = o.vn
    WHERE o.hn = t.hn AND cv.clinic = t.clinic AND o.vstdate >= t.nextdate AND o.vstdate <= ?) AS v_after
FROM (SELECT a.clinic, a.hn, a.nextdate, MIN(a.vstdate) AS appdate
  FROM oapp a
  WHERE a.clinic IN (?) AND a.nextdate BETWEEN ? AND ? AND a.hn = ?
    AND (a.oapp_status_id IS NULL OR a.oapp_status_id <> 4)
  GROUP BY a.hn, a.clinic, a.nextdate) t`;
const ST_ONE_NOSTATUS = `SELECT t.clinic, t.hn, t.nextdate, t.appdate,
  (SELECT MAX(o.vstdate) FROM ovst o JOIN clinic_visit cv ON cv.vn = o.vn
    WHERE o.hn = t.hn AND cv.clinic = t.clinic AND o.vstdate > t.appdate AND o.vstdate < t.nextdate) AS v_before,
  (SELECT MIN(o.vstdate) FROM ovst o JOIN clinic_visit cv ON cv.vn = o.vn
    WHERE o.hn = t.hn AND cv.clinic = t.clinic AND o.vstdate >= t.nextdate AND o.vstdate <= ?) AS v_after
FROM (SELECT a.clinic, a.hn, a.nextdate, MIN(a.vstdate) AS appdate
  FROM oapp a
  WHERE a.clinic IN (?) AND a.nextdate BETWEEN ? AND ? AND a.hn = ?
  GROUP BY a.hn, a.clinic, a.nextdate) t`;
export const STATUS_SQL = (oneHn = false, noCancel = true) =>
  oneHn ? (noCancel ? ST_ONE : ST_ONE_NOSTATUS) : (noCancel ? ST_ALL : ST_ALL_NOSTATUS);

/** v_before / v_after → v_on / v_early / v_late ตามเกณฑ์วัน (กติกาเดียวกับ matchVisits) */
export function toStatusRow(r: Record<string, unknown>, grace: number): ApptRow {
  const a = toAppt(r);
  const d = (v: unknown) => (v === null || v === undefined || v === '' ? null : String(v).slice(0, 10));
  const before = d(r.v_before), after = d(r.v_after);
  const lo = addDays(a.nextdate, -grace), hi = addDays(a.nextdate, grace);
  if (before && before >= lo) a.v_on = before;
  else if (after && after <= hi) a.v_on = after;
  if (before && before < lo) a.v_early = before;
  if (after && after > hi) a.v_late = after;
  return a;
}

/** ช่วงวันนัดแบ่งเป็นรายเดือน — คำสั่งเล็กหลายคำสั่งส่งพร้อมกัน (ฐานคำนวณเฉพาะนัดของช่วงนั้น ไม่ต้องทำซ้ำทุกหน้า) */
export function monthRanges(start: string, end: string): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  let s = start;
  while (s <= end && out.length < 240) {
    const [y, m] = s.split('-').map(Number);
    const ny = m === 12 ? y + 1 : y, nm = m === 12 ? 1 : m + 1;
    const nextFirst = `${ny}-${String(nm).padStart(2, '0')}-01`;
    const e = addDays(nextFirst, -1) < end ? addDays(nextFirst, -1) : end;
    out.push([s, e]);
    s = nextFirst;
  }
  return out;
}

/** นัดพร้อมสถานะการมา (ตัดนัดยกเลิกถ้าฐานมีคอลัมน์ oapp_status_id) */
export async function fetchApptStatus(src: HosSrc, clinics: string[], start: string, end: string, today: string, grace: number, hn?: string): Promise<ApptRow[]> {
  const hc = sc().hospcode;
  const ranges = hn ? [[start, end] as [string, string]] : monthRanges(start, end);
  const run = async (noCancel: boolean) => (await Promise.all(ranges.map(([s, e]) =>
    src.qAll(STATUS_SQL(!!hn, noCancel), hn ? [today, clinics, s, e, hn] : [today, clinics, s, e], 't.hn, t.clinic, t.nextdate'))))
    .flat().map(r => toStatusRow(r, grace));
  if (!noStatusCol.has(hc)) {
    try { return await run(true); }
    catch (e) {
      if (!/oapp_status_id/i.test(e instanceof Error ? e.message : String(e))) throw e;
      noStatusCol.add(hc);
      console.warn(`[oapp] ${hc || 'โรงพยาบาลนี้'}: ไม่มีคอลัมน์ oapp_status_id — นับนัดโดยไม่ตัดนัดยกเลิก`);
    }
  }
  return run(false);
}

/** SQL การมาคลินิก — พารามิเตอร์: [from, to, clinics[], hn?] */
const VISIT_ALL = `SELECT DISTINCT o.hn, cv.clinic, o.vstdate
FROM ovst o JOIN clinic_visit cv ON cv.vn = o.vn
WHERE o.vstdate BETWEEN ? AND ? AND cv.clinic IN (?)`;
const VISIT_ONE = `SELECT DISTINCT o.hn, cv.clinic, o.vstdate
FROM ovst o JOIN clinic_visit cv ON cv.vn = o.vn
WHERE o.vstdate BETWEEN ? AND ? AND cv.clinic IN (?) AND o.hn = ?`;
/** การมารับบริการของคลินิก · oneHn = เฉพาะผู้ป่วย 1 ราย (พารามิเตอร์ตัวที่ 4) */
export const VISIT_SQL = (oneHn = false) => (oneHn ? VISIT_ONE : VISIT_ALL);

export const toAppt = (r: Record<string, unknown>): ApptRow => ({
  clinic: String(r.clinic), hn: String(r.hn), nextdate: String(r.nextdate).slice(0, 10), appdate: String(r.appdate).slice(0, 10),
  v_on: null, v_early: null, v_late: null,
});
export function visitMap(rows: Record<string, unknown>[]) {
  const m = new Map<string, string[]>();
  for (const r of rows) {
    const k = `${r.clinic}|${r.hn}`;
    let a = m.get(k); if (!a) { a = []; m.set(k, a); }
    a.push(String(r.vstdate).slice(0, 10));
  }
  for (const a of m.values()) a.sort();
  return m;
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
  const { RPST_CHW, RPST_AMP, RPST_AREA } = sc();
  if (t(a.chwpart) === '' || t(a.amppart) === '') return 'UNK';
  const chw = t(a.chwpart).padStart(2, '0'), amp = t(a.amppart).padStart(2, '0'), tmb = t(a.tmbpart).padStart(2, '0');
  if (chw !== RPST_CHW || amp !== RPST_AMP) return 'OUT';
  const moo = mooNum(a.moopart);
  for (const [code, moos] of RPST_AREA[tmb] ?? []) {
    if (moos === '*' || moos.includes(moo)) return code;
  }
  return 'UNK';
}
