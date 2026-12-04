/* ฟังก์ชันช่วยทั่วไป: วันที่ (YYYY-MM-DD), ตัวเลข, CSV */

export const pad2 = (n: number) => String(n).padStart(2, '0');

/** วันที่ท้องถิ่น (Asia/Bangkok) เป็น YYYY-MM-DD */
export function ymd(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}
export const todayYmd = () => ymd(new Date());

function parseYmd(s: string): [number, number, number] | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  return m ? [+m[1], +m[2], +m[3]] : null;
}
function utc(s: string): number {
  const p = parseYmd(s);
  if (!p) throw new Error('รูปแบบวันที่ไม่ถูกต้อง: ' + s);
  return Date.UTC(p[0], p[1] - 1, p[2]);
}
export function addDays(s: string, n: number): string {
  return new Date(utc(s) + n * 86400000).toISOString().slice(0, 10);
}
export function addYears(s: string, n: number): string {
  const p = parseYmd(s)!;
  return new Date(Date.UTC(p[0] + n, p[1] - 1, p[2])).toISOString().slice(0, 10); // 29 ก.พ. -> 1 มี.ค. เหมือน PHP
}
/** บวก/ลบเดือนแบบ MySQL DATE_ADD(... INTERVAL n MONTH): วันเกินสิ้นเดือนปัดเป็นวันสุดท้ายของเดือน */
export function addMonths(s: string, n: number): string {
  const p = parseYmd(s)!;
  const first = new Date(Date.UTC(p[0], p[1] - 1 + n, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(p[2], last))).toISOString().slice(0, 10);
}
/** อายุเป็นปีเต็ม (แทน TIMESTAMPDIFF(YEAR, birthday, CURDATE())) */
export function ageYears(birthday: unknown, today: string): number | null {
  const b = String(birthday ?? '').slice(0, 10);
  const p = parseYmd(b), t = parseYmd(today);
  if (!p || !t) return null;
  let a = t[0] - p[0];
  if (t[1] < p[1] || (t[1] === p[1] && t[2] < p[2])) a--;
  return a >= 0 && a < 150 ? a : null;
}
export const dayDiff = (a: string, b: string) => Math.round((utc(a) - utc(b)) / 86400000);

export function validDate(s: unknown): s is string {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && addDays(s, 0) === s;
}

/** วันที่แบบไทย dd/mm/พ.ศ. */
export function thDate(d: unknown): string {
  if (!d) return '-';
  const p = parseYmd(String(d));
  return p ? `${pad2(p[2])}/${pad2(p[1])}/${p[0] + 543}` : '-';
}

/** เหมือน number_format ของ PHP */
const nfCache = new Map<number, Intl.NumberFormat>();
export function nf(n: number, dec = 0): string {
  let f = nfCache.get(dec);
  if (!f) { f = new Intl.NumberFormat('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec }); nfCache.set(dec, f); }
  return f.format(Number.isFinite(n) ? n : 0);
}
/** แสดงตัวเลขโดยตัดศูนย์ท้าย (2.50 -> 2.5) */
export const rkFmt = (v: number) => v.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');

/** แปลงเป็น int แบบ (int) ของ PHP */
export function toInt(v: unknown): number {
  if (typeof v === 'number') return Math.trunc(v);
  if (typeof v !== 'string') return 0;
  const m = /^\s*([+-]?\d+)/.exec(v);
  return m ? parseInt(m[1], 10) : 0;
}
export const str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
/** ค่าที่ส่งมาเป็น array (?x[]=..) -> string[]  ไม่ใช่ array -> null */
export function arr(v: unknown): string[] | null {
  if (Array.isArray(v)) return v.map(str);
  if (v && typeof v === 'object') return Object.values(v as Record<string, unknown>).map(str);
  return null;
}

/** เปรียบเทียบแบบ PHP <=> (สตริงตัวเลขเทียบเป็นตัวเลข) */
const NUMERIC = /^\s*-?\d+(\.\d+)?\s*$/;
export function phpCmp(a: unknown, b: unknown): number {
  if (typeof a === 'number' && typeof b === 'number') return a < b ? -1 : a > b ? 1 : 0;
  const sa = String(a ?? ''), sb = String(b ?? '');
  if (NUMERIC.test(sa) && NUMERIC.test(sb)) { const x = +sa, y = +sb; return x < y ? -1 : x > y ? 1 : 0; }
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}
export function cmpTuple(a: unknown[], b: unknown[]): number {
  for (let i = 0; i < a.length; i++) { const c = phpCmp(a[i], b[i]); if (c) return c; }
  return 0;
}

export function chunk<T>(a: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < a.length; i += size) out.push(a.slice(i, i + size));
  return out;
}

/** สร้าง query string; array เป็น key[]=v */
export function buildQs(o: Record<string, unknown>): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(o)) {
    if (v === undefined || v === null) continue;
    const a = arr(v);
    if (a) a.forEach(x => parts.push(`${encodeURIComponent(k)}[]=${encodeURIComponent(x)}`));
    else parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(str(v === true ? 1 : v === false ? 0 : v))}`);
  }
  return parts.join('&');
}

/** หนึ่งบรรทัด CSV — กัน CSV/Formula injection (ค่าที่ขึ้นต้นด้วย = + @ - จะถูกนำหน้าด้วย ') */
export function csvLine(fields: unknown[]): string {
  return fields.map(f => {
    let s = f === null || f === undefined ? '' : String(f);
    if (/^[=+@\t\r]/.test(s) || /^-(?!\d)/.test(s)) s = "'" + s;
    return /[",\r\n\t ]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }).join(',') + '\r\n';
}

export const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** JSON ที่ฝังใน <script type="application/json"> ได้อย่างปลอดภัย */
const LS = String.fromCharCode(0x2028), PS = String.fromCharCode(0x2029);
export const safeJson = (o: unknown) =>
  JSON.stringify(o).replace(/</g, '\\u003c').split(LS).join('\\u2028').split(PS).join('\\u2029');
