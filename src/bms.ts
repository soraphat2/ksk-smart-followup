/**
 * BMS Session API client (HOSxP)
 *
 *  1) HOSxP เปิดระบบพร้อม ?bms-session-id=...  → resolveSession() เรียก PasteJSON
 *     ได้ bms_url (tunnel ของโรงพยาบาล) + bms_session_code (Bearer) + ข้อมูลผู้ใช้ + expired_second
 *  2) อ่านข้อมูลด้วย POST {bms_url}/api/sql  { sql, app, params: { name: { value, value_type } } }
 *     - อ่านอย่างเดียว (SELECT/WITH ...) ทีละ 1 คำสั่ง
 *     - HTTP 200 ไม่ได้แปลว่าสำเร็จ: ต้องดู MessageCode ใน body เสมอ
 *
 * ความปลอดภัย
 *  - Bearer เก็บใน session ฝั่งเซิร์ฟเวอร์เท่านั้น ไม่ส่งให้ browser และไม่เขียนลง log
 *  - ไม่อ่าน/ไม่เก็บ result.auth_key
 *  - bms_url ต้องเป็น https และอยู่ในโดเมนที่อนุญาต (bms.urlSuffixes) + hospital_code ต้องตรงกับที่ตั้งไว้
 */
import { allowedHospitals, bmsCfg, BmsConf } from './config';

export type Dialect = 'mysql' | 'pg';
export interface BmsSession {
  url: string;            // bms_url (ไม่มี / ท้าย)
  token: string;          // bms_session_code หรือ key_value
  hospcode: string;
  name: string;
  position: string;
  doctorCode: string;
  dbType: string;         // ค่าที่ PasteJSON รายงาน (อาจไม่ตรงความจริง)
  dialect: Dialect;       // ตรวจจริงด้วย SELECT VERSION()
  version: string;
  exp: number;            // epoch ms ที่ session หมดอายุ
}

/** session ของ HOSxP หมดอายุ / token ใช้ไม่ได้ → ต้องเปิดระบบใหม่จาก HOSxP */
export class BmsExpired extends Error {}
/** BMS API ปฏิเสธคำขอ (SQL ผิด, ตารางต้องห้าม, ฯลฯ) */
export class BmsError extends Error {
  constructor(message: string, public code: number) { super(message); }
}

const ID_RE = /^[A-Za-z0-9._~-]{6,200}$/;
export const validSessionId = (v: unknown): v is string => typeof v === 'string' && ID_RE.test(v);

/** ตรวจ bms_url: https (หรือ http://127.0.0.1 สำหรับทดสอบ) และ hostname ลงท้ายด้วยโดเมนที่อนุญาต */
export function checkBmsUrl(raw: string, conf: Pick<BmsConf, 'urlSuffixes'> = bmsCfg): string {
  let u: URL;
  try { u = new URL(raw); } catch { throw new BmsError('BMS API URL ไม่ถูกต้อง', 0); }
  const local = u.hostname === '127.0.0.1' || u.hostname === 'localhost';
  if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) throw new BmsError('BMS API URL ต้องเป็น https', 0);
  if (u.username || u.password) throw new BmsError('BMS API URL ไม่ถูกต้อง', 0);
  const ok = conf.urlSuffixes.some(sfx => {
    const x = sfx.trim().toLowerCase();
    return x !== '' && (u.hostname === x.replace(/^\./, '') || (x.startsWith('.') && u.hostname.endsWith(x)));
  });
  if (!ok) throw new BmsError(`BMS API URL (${u.hostname}) ไม่อยู่ในโดเมนที่อนุญาต — ตั้งค่า BMS_URL_SUFFIXES`, 0);
  return u.origin + u.pathname.replace(/\/+$/, '');
}

async function getJson(url: string, init: RequestInit, timeoutMs: number): Promise<{ status: number; body: any }> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs), redirect: 'error' });
  } catch (e: any) {
    const why = e?.name === 'TimeoutError' ? 'หมดเวลารอ' : (e?.cause?.code ?? e?.message ?? 'เชื่อมต่อไม่ได้');
    throw new BmsError(`ติดต่อ ${new URL(url).host} ไม่ได้ (${why})`, 0);
  }
  const text = await res.text();
  let body: any = null;
  try { body = text ? JSON.parse(text) : null; } catch { /* ไม่ใช่ JSON */ }
  return { status: res.status, body };
}

/** PasteJSON: bms-session-id → session (ยังไม่ตรวจ dialect) */
export async function pasteJson(sessionId: string, conf: BmsConf = bmsCfg): Promise<Omit<BmsSession, 'dialect' | 'version'>> {
  if (!validSessionId(sessionId)) throw new BmsError('bms-session-id ไม่ถูกต้อง', 400);
  const u = new URL(conf.pasteUrl);
  u.searchParams.set('Action', 'GET');
  u.searchParams.set('code', sessionId);
  const { status, body } = await getJson(u.toString(), { method: 'GET', headers: { Accept: 'application/json' } }, Math.min(conf.timeoutMs, 30000));
  if (!body || typeof body !== 'object') throw new BmsError(`PasteJSON ตอบกลับไม่ถูกต้อง (HTTP ${status})`, status);
  const mc = Number(body.MessageCode);
  if (mc === 500) throw new BmsExpired('session ของ HOSxP หมดอายุ — กรุณาเปิดระบบใหม่จาก HOSxP');
  if (mc !== 200) throw new BmsError(`PasteJSON: ${String(body.Message ?? 'ไม่ทราบสาเหตุ').slice(0, 200)} (MessageCode ${mc})`, mc);
  const r = body.result ?? {};
  const ui = r.user_info ?? {};
  if (!ui.bms_url) throw new BmsError('BMS API URL is missing from the session response', 0);
  const token = String(ui.bms_session_code || r.key_value || '');
  if (!token) throw new BmsError('Bearer token is missing from the session response', 0);
  const sec = Number(r.expired_second);
  return {
    url: checkBmsUrl(String(ui.bms_url), conf),
    token,
    hospcode: String(ui.hospital_code ?? '').trim(),
    name: String(ui.name ?? '').trim(),
    position: String(ui.position ?? '').trim(),
    doctorCode: String(ui.doctor_code ?? '').trim(),
    dbType: String(ui.bms_database_type ?? '').trim(),
    // อ่านอายุจาก expired_second เสมอ (ห้าม hardcode) — ถ้าไม่มีค่า ถือว่า 1 ชั่วโมงเพื่อความปลอดภัย
    exp: Date.now() + (Number.isFinite(sec) && sec > 0 ? sec : 3600) * 1000,
  };
}

/* ---------- /api/sql ---------- */
export type ValueType = string;
export interface BmsParam { value: unknown; value_type: ValueType }

/**
 * ชนิด value_type ของพารามิเตอร์ (คู่มือ BMS Session API: string, text, integer, float, date, time, datetime)
 */
export function valueTypeOf(v: unknown): ValueType {
  if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'float';
  if (typeof v === 'boolean') return 'integer';
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return 'date';
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}$/.test(v)) return 'datetime';
  return 'string';
}

/** แปลง SQL แบบ ? (+ array สำหรับ IN (?)) เป็น :p1, :p2_0 ... แบบที่ /api/sql ใช้ */
export function toNamed(sql: string, params: unknown[]): { sql: string; params: Record<string, BmsParam> } {
  const out: Record<string, BmsParam> = {};
  let i = 0, res = '', quote = '';
  for (let k = 0; k < sql.length; k++) {
    const ch = sql[k];
    if (quote) { res += ch; if (ch === quote) quote = ''; continue; }
    if (ch === "'" || ch === '"' || ch === '`') { quote = ch; res += ch; continue; }
    if (ch !== '?') { res += ch; continue; }
    if (i >= params.length) throw new Error('จำนวนพารามิเตอร์ไม่ครบ');
    const v = params[i++];
    const name = 'p' + i;
    if (Array.isArray(v)) {
      if (!v.length) { res += 'NULL'; continue; }          // IN (NULL) = ไม่ตรงกับอะไรเลย
      res += v.map((x, j) => { out[`${name}_${j}`] = { value: x, value_type: valueTypeOf(x) }; return `:${name}_${j}`; }).join(', ');
    } else {
      out[name] = { value: v ?? null, value_type: valueTypeOf(v) };
      res += ':' + name;
    }
  }
  if (i !== params.length) throw new Error('จำนวนพารามิเตอร์เกิน');
  return { sql: res, params: out };
}

/**
 * ทำวันที่ให้เป็นรูปแบบเดียวกับโหมด MySQL (dateStrings): 'YYYY-MM-DD' หรือ 'YYYY-MM-DD HH:MM:SS' ตามเวลาไทย
 * BMS API อาจส่งคอลัมน์ DATE มาเป็น ISO ที่มีเขตเวลา เช่น '2026-11-14T17:00:00.000Z' (= 15 พ.ย. เวลาไทย)
 * ถ้าตัดแค่ 10 ตัวอักษรแรกจะได้วันที่เลื่อนไป 1 วัน → ต้องแปลงเป็นเวลาไทยก่อน
 */
const ISO_TS = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/;
const TH_FMT = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
export function normDate(v: string): string {
  const m = ISO_TS.exec(v);
  if (!m) return v;
  if (!m[5]) return m[2] === '00' && m[3] === '00' && m[4] === '00' ? m[1] : `${m[1]} ${m[2]}:${m[3]}:${m[4]}`;
  // เที่ยงคืน UTC พอดี = รูปแบบที่หลายระบบใช้แทนคอลัมน์ DATE → คงวันที่เดิม
  if (m[2] === '00' && m[3] === '00' && m[4] === '00' && /^(Z|[+-]00:?00)$/.test(m[5])) return m[1];
  const d = new Date(v.replace(' ', 'T'));
  if (Number.isNaN(d.getTime())) return v;
  const p = Object.fromEntries(TH_FMT.formatToParts(d).map(x => [x.type, x.value]));
  const day = `${p.year}-${p.month}-${p.day}`;
  return p.hour === '00' && p.minute === '00' && p.second === '00' ? day : `${day} ${p.hour}:${p.minute}:${p.second}`;
}
function normRow(r: Record<string, unknown>) {
  for (const k of Object.keys(r)) {
    const v = r[k];
    if (typeof v === 'string' && v.length >= 19 && v.length <= 35) r[k] = normDate(v);
  }
  return r;
}

/** ตารางที่ /api/sql ไม่อนุญาต (คู่มือ BMS: Data types and error codes) */
export const BMS_BLACKLIST = ['opduser', 'opdconfig', 'sys_var', 'user_var', 'user_jwt'];

/* ---------- marketplace token (mkt_) ----------
 * ตามคู่มือ BMS Session API (chapters/marketplace, endpoints, rest-crud):
 *  - Authorization: Bearer = bms_session_code เสมอ (ไม่ใช้ marketplace token เป็น Bearer)
 *  - /api/sql   → ฟิลด์ "marketplace-token" ใน JSON body
 *  - /api/rest  → POST/PUT: ฟิลด์ "marketplace-token" ใน JSON body · GET/DELETE: ?marketplace-token=
 *  - ไม่มี token = อ่านอย่างเดียว (และข้อมูลอ่อนไหวถูกปิดบัง)
 * token อยู่ในหน่วยความจำเท่านั้น (ไม่เก็บใน storage/URL/log) — โหมด SPA ตั้ง provider ใน spa/main.ts
 */
export type MktProvider = (force?: boolean) => Promise<string | undefined>;
let mktProvider: MktProvider | null = null;
export const setMktProvider = (p: MktProvider | null) => { mktProvider = p; };
async function mkt(force = false): Promise<string | undefined> {
  if (!mktProvider) return undefined;
  try { return (await mktProvider(force)) || undefined; } catch { return undefined; }
}
export const hasMktProvider = () => mktProvider !== null;
/**
 * ทางสำรอง: HOSxP API บางรุ่นยังไม่รับ mkt_ (ตอบ "Marketplace token has no write access") แม้ Marketplace ออกสิทธิ์ READWRITE ให้แล้ว
 * → ลองใหม่ 1 ครั้งด้วยค่า marketplace-token เดิมที่ HOSxP ส่งมา (แบบเดิมของโค้ดตัวอย่าง BMS) ถ้าผ่าน ใช้ค่านั้นต่อทั้ง session
 */
let mktFallback: { get: () => string | undefined; used: (ok: boolean) => void } | null = null;
export const setMktFallback = (f: typeof mktFallback) => { mktFallback = f; };

/** แลก API key ของ Add-on (hxp_) + bms-session-id เป็น access token (mkt_) อายุ ~15 นาที */
export const MKT_TOKEN_URL = 'https://hosxp-marketplace.bmscloud.in.th/api/v1/addon/token';
export interface MktGrant { token: string; expiresAt: number; tables: Array<{ tableName: string; accessType: string }> }
export async function exchangeMkt(hxp: string, bmsSessionId: string, url = MKT_TOKEN_URL, timeoutMs = 20000): Promise<MktGrant> {
  const { status, body } = await getJson(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${hxp}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ bmsSessionId }),
  }, timeoutMs);
  const d = body && typeof body === 'object' ? (body.data && typeof body.data === 'object' ? body.data : body) : null;
  const token = d && typeof d.token === 'string' ? d.token : '';
  if (status < 200 || status >= 300 || !token) {
    const m = String((body && (body.message ?? body.Message ?? body.error)) ?? '').slice(0, 200);
    throw new BmsError(`ขอ marketplace token ไม่สำเร็จ (HTTP ${status})${m ? ': ' + m : ''}`, status);
  }
  const exp = Date.parse(String(d.expiresAt ?? ''));
  return {
    token,
    expiresAt: Number.isFinite(exp) ? exp : 0,
    tables: Array.isArray(d.grantedTables) ? d.grantedTables : [],
  };
}

const isForbidden = (status: number, r: any) => status === 403 || Number(r?.MessageCode) === 403;

export async function bmsSql(s: Pick<BmsSession, 'url' | 'token'>, sql: string, params: Record<string, BmsParam> = {},
  conf: Pick<BmsConf, 'app' | 'timeoutMs'> = bmsCfg, raw = false): Promise<Record<string, unknown>[]> {
  const call = async (force: boolean) => {
    const body: Record<string, unknown> = { sql, app: conf.app };
    if (Object.keys(params).length) body.params = params;
    const t = await mkt(force);
    if (t) body['marketplace-token'] = t;
    const res = await getJson(s.url + '/api/sql', {
      method: 'POST',
      headers: { Authorization: `Bearer ${s.token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
    }, conf.timeoutMs);
    return { ...res, t };
  };
  let { status, body: r, t } = await call(false);
  if (t && isForbidden(status, r)) ({ status, body: r } = await call(true));   // token หมดอายุ → ขอใหม่ 1 ครั้ง
  if (status === 501 || status === 401) throw new BmsExpired('session ของ HOSxP หมดอายุหรือใช้ไม่ได้ — กรุณาเปิดระบบใหม่จาก HOSxP');
  if (!r || typeof r !== 'object') throw new BmsError(`BMS API ตอบกลับไม่ถูกต้อง (HTTP ${status})`, status);
  const mc = Number(r.MessageCode);
  if (mc !== 200) {
    const m = String(r.Message ?? '').slice(0, 300);
    if (mc === 401 || mc === 501 || (mc === 500 && /session|token|expire|unauthori/i.test(m))) throw new BmsExpired('session ของ HOSxP หมดอายุ — กรุณาเปิดระบบใหม่จาก HOSxP');
    throw new BmsError(`BMS API: ${m || 'ไม่ทราบสาเหตุ'} (MessageCode ${mc})`, mc);
  }
  const data = Array.isArray(r.data) ? r.data : [];
  return data.map((x: Record<string, unknown>) => (raw ? { ...x } : normRow({ ...x })));
}

/**
 * เขียนข้อมูลผ่าน BMS API: /api/sql อ่านได้อย่างเดียว การเขียนต้องใช้ /api/rest/{table}
 *  POST /api/rest/{table}            เพิ่มแถว (body = { คอลัมน์: ค่า, "marketplace-token": mkt_ })
 *  PUT  /api/rest/{table}/{pk}       แก้แถว  (body เหมือน POST)
 *  DELETE /api/rest/{table}/{pk}?marketplace-token=mkt_   ลบแถว
 * Bearer = bms_session_code · เขียนได้เฉพาะตารางที่ Add-on ได้สิทธิ์ READWRITE ใน HOSxP Marketplace
 */
export async function bmsRest(s: Pick<BmsSession, 'url' | 'token'>, method: 'POST' | 'PUT' | 'DELETE', table: string,
  pk: string | number | null, row: Record<string, unknown> | null, conf: Pick<BmsConf, 'app' | 'timeoutMs'> = bmsCfg): Promise<unknown> {
  if (!/^[A-Za-z0-9_]{1,64}$/.test(table)) throw new BmsError('ชื่อตารางไม่ถูกต้อง: ' + table, 400);
  const path = `${s.url}/api/rest/${table}${pk === null ? '' : '/' + encodeURIComponent(String(pk))}`;
  const call = async (force: boolean) => {
    const t = await mkt(force);
    const inBody = method !== 'DELETE';
    const url = !inBody && t ? `${path}?marketplace-token=${encodeURIComponent(t)}` : path;
    const payload = inBody ? { ...(row ?? {}), ...(t ? { 'marketplace-token': t } : {}) } : null;
    const res = await getJson(url, {
      method,
      headers: { Authorization: `Bearer ${s.token}`, Accept: 'application/json', ...(payload ? { 'Content-Type': 'application/json' } : {}) },
      body: payload ? JSON.stringify(payload) : undefined,
    }, conf.timeoutMs);
    return { ...res, t };
  };
  let { status, body: r, t } = await call(false);
  const msgOf = (x: any) => String((x && (x.Message ?? x.message ?? x.error)) ?? '').slice(0, 300);
  const noWrite = (st: number, x: any) => /no write access/i.test(msgOf(x)) || (isForbidden(st, x) && /write/i.test(msgOf(x)));
  if (t && isForbidden(status, r) && !noWrite(status, r)) ({ status, body: r, t } = await call(true));   // token หมดอายุ → ขอใหม่ 1 ครั้ง
  const alt = mktFallback?.get();
  if (t && alt && alt !== t && noWrite(status, r)) {
    const res = await (async () => {
      const inBody = method !== 'DELETE';
      const url = !inBody ? `${path}?marketplace-token=${encodeURIComponent(alt)}` : path;
      const payload = inBody ? { ...(row ?? {}), 'marketplace-token': alt } : null;
      return getJson(url, {
        method,
        headers: { Authorization: `Bearer ${s.token}`, Accept: 'application/json', ...(payload ? { 'Content-Type': 'application/json' } : {}) },
        body: payload ? JSON.stringify(payload) : undefined,
      }, conf.timeoutMs);
    })();
    const ok = res.status >= 200 && res.status < 300 && [200, 201, 204, res.status].includes(Number(res.body?.MessageCode ?? res.status));
    mktFallback!.used(ok);
    if (ok) ({ status, body: r } = res);
  }
  const mc = r && typeof r === 'object' && 'MessageCode' in r ? Number(r.MessageCode) : status;
  const msg = msgOf(r);
  if (status === 401 || (status === 501 && /session|expire/i.test(msg) && !/marketplace/i.test(msg))) throw new BmsExpired('session ของ HOSxP หมดอายุหรือใช้ไม่ได้ — กรุณาเปิดระบบใหม่จาก HOSxP');
  if (status < 200 || status >= 300 || (mc !== 200 && mc !== 201 && mc !== 204 && mc !== status)) {
    const why = !t
      ? ' — ยังไม่ได้รับ marketplace token: ต้องเปิดระบบจากเมนู Add-on ใน HOSxP (Add-on ที่เปิดใช้งานแล้ว) จึงจะบันทึกได้'
      : status === 403 || mc === 403 || /author|permission|marketplace/i.test(msg)
        ? ' — ตรวจว่า Add-on เปิดใช้งานแล้ว และได้สิทธิ์ READWRITE ตาราง ' + table + ' ใน Marketplace' : '';
    throw new BmsError(`บันทึกข้อมูลผ่าน BMS API ไม่สำเร็จ (${method} ${table}${pk === null ? '' : '/' + pk}): ${msg || 'HTTP ' + status}${why}`, mc || status);
  }
  return r;
}

/** ตรวจชนิดฐานข้อมูลจริง (bms_database_type อาจรายงานไม่ตรง) */
export async function detectDialect(s: Pick<BmsSession, 'url' | 'token'>, conf: Pick<BmsConf, 'app' | 'timeoutMs'> = bmsCfg) {
  const rows = await bmsSql(s, 'SELECT VERSION() AS v', {}, conf);
  const version = String(Object.values(rows[0] ?? {})[0] ?? '');
  return { version, dialect: (/postgres/i.test(version) ? 'pg' : 'mysql') as Dialect };
}

/** PasteJSON + ตรวจ dialect + ตรวจรหัสโรงพยาบาล */
export async function openSession(sessionId: string, conf: BmsConf = bmsCfg): Promise<BmsSession> {
  const base = await pasteJson(sessionId, conf);
  // รหัสสถานพยาบาลใช้แยกข้อมูลของแต่ละโรงพยาบาล → ต้องมีและถูกรูปแบบเสมอ
  if (!/^\d{5}$/.test(base.hospcode)) throw new BmsError('session ของ HOSxP ไม่มีรหัสสถานพยาบาล 5 หลัก', 403);
  const allow = allowedHospitals(conf.hospitalCode);
  if (allow !== 'any' && !(allow ?? []).includes(base.hospcode))
    throw new BmsError(`สถานพยาบาลรหัส ${base.hospcode} ยังไม่ได้รับสิทธิ์ใช้ระบบนี้`, 403);
  const d = await detectDialect(base, conf);
  return { ...base, ...d };
}
