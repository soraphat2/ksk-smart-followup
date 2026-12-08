/* อ่านและตรวจสอบพารามิเตอร์จาก URL (เทียบเท่าส่วน "พารามิเตอร์" ใน PHP เดิม) */
import { sc } from './config';
import { arr, dayDiff, str, todayYmd, toInt, validDate } from './util';

export interface Params {
  CURRENT_FY: number;
  fy: number;
  grace: number;
  wantEarly: boolean;
  wantLate: boolean;
  wantNo: boolean;
  modeText: string;
  clinSel: string[];
  start: string;
  end: string;
  d1: string;
  d2: string;
  useRange: boolean;
  /** ?today=1 — นัดวันนี้ที่ยังไม่มารับบริการ · ?today=came — นัดวันนี้ที่มาตามนัดแล้ว · '' = ปกติ */
  todayMode: '' | 'notyet' | 'came';
}

/** เหมือน !empty() ของ PHP */
const notEmpty = (v: unknown) =>
  v !== undefined && v !== null && v !== '' && v !== '0' && !(Array.isArray(v) && v.length === 0);

export function fiscalYearOf(d: Date): number {
  return d.getFullYear() + 543 + (d.getMonth() + 1 >= 10 ? 1 : 0);
}

export function parseParams(qy: Record<string, unknown>): Params {
  const { DEFAULT_GRACE } = sc();
  const CURRENT_FY = fiscalYearOf(new Date());

  let fy = qy.fy === undefined ? CURRENT_FY : toInt(qy.fy);
  if (fy < 2560 || fy > CURRENT_FY + 1) fy = CURRENT_FY;
  let grace = qy.grace === undefined ? DEFAULT_GRACE : toInt(qy.grace);
  if (grace < 0 || grace > 90) grace = DEFAULT_GRACE;

  // นิยามขาดนัด: มาก่อนนัด / มาหลังนัด / ไม่มาตามนัด
  let wantEarly = true, wantLate = true, wantNo = true;
  if (qy.m !== undefined) {
    wantEarly = notEmpty(qy.early); wantLate = notEmpty(qy.late); wantNo = notEmpty(qy.noshow);
    if (!wantEarly && !wantLate && !wantNo) wantEarly = wantLate = wantNo = true;
  } else if (str(qy.mode) === 'late') {
    wantEarly = false; // รองรับลิงก์เก่า ?mode=late
  }
  const modeParts: string[] = [];
  if (wantEarly) modeParts.push('มาก่อนนัด');
  if (wantLate) modeParts.push('มาหลังนัด');
  if (wantNo) modeParts.push('ไม่มาตามนัด');
  const modeText = `${modeParts.join(' / ')} (เกณฑ์ ${grace} วัน)`;

  // คลินิก: ?clinic[]=001&clinic[]=008 หรือ ?clinic=001,008
  let clinSel: string[];
  const ca = arr(qy.clinic);
  if (ca) clinSel = ca;
  else { const s = str(qy.clinic); clinSel = s === '' || s === 'all' ? [] : s.split(','); }

  let start = `${fy - 544}-10-01`;
  let end = `${fy - 543}-09-30`;
  let d1 = str(qy.d1), d2 = str(qy.d2);
  const useRange = d1 !== '' && d2 !== '' && validDate(d1) && validDate(d2) && d1 <= d2 && dayDiff(d2, d1) <= 5 * 366;
  if (useRange) {
    start = d1; end = d2;
    // บันทึกการติดตามเก็บตามปีงบ: ใช้ปีงบของ "วันสิ้นสุด"
    const y = +d2.slice(0, 4), m = +d2.slice(5, 7);
    fy = y + 543 + (m >= 10 ? 1 : 0);
  } else {
    d1 = d2 = '';
  }
  const todayMode: Params['todayMode'] = str(qy.today) === 'came' ? 'came' : notEmpty(qy.today) ? 'notyet' : '';
  let mt = modeText;
  if (todayMode) {
    const t = todayYmd();
    start = end = t; d1 = d2 = '';
    const y = +t.slice(0, 4), m = +t.slice(5, 7);
    fy = y + 543 + (m >= 10 ? 1 : 0);
    mt = todayMode === 'came' ? 'นัดวันนี้ที่มาตามนัดแล้ว' : 'นัดวันนี้ที่ยังไม่มารับบริการ';
  }
  return { CURRENT_FY, fy, grace, wantEarly, wantLate, wantNo, modeText: mt, clinSel, start, end, d1, d2, useRange: useRange && todayMode === '', todayMode };
}
