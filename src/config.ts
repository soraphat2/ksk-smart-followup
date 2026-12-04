/**
 * ค่าตั้งระบบ
 *  - config/settings.json : การเชื่อมต่อฐานข้อมูล, session, การเข้าสู่ระบบ (มีรหัสผ่าน — ห้ามขึ้น git)
 *                           สร้างโดยหน้าติดตั้งครั้งแรก (/setup)
 *  - config/site.json     : ข้อมูลเฉพาะโรงพยาบาล (ชื่อ, คลินิก, รหัส LAB, รหัสยา, พื้นที่ รพ.สต.)
 *  - ตัวแปรใน .env / environment มีผล "ทับ" ค่าใน settings.json (รองรับการติดตั้งแบบเดิม)
 *
 * ค่าทั้งหมดเป็น `export let` แล้วถูกกำหนดใหม่ใน applyConfig() — โมดูลอื่นอ่านค่าล่าสุดได้เสมอ
 * (ใช้ตอนหน้าติดตั้งบันทึกค่าแล้วเปิดระบบต่อทันทีโดยไม่ต้องรีสตาร์ท)
 */
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';

export const ROOT = path.resolve(__dirname, '..');
export const CONFIG_DIR = path.join(ROOT, 'config');
export const SETTINGS_FILE = path.join(CONFIG_DIR, 'settings.json');
export const SITE_FILE = path.join(CONFIG_DIR, 'site.json');

/* ====================== ชนิดข้อมูล ====================== */
export interface DbConf {
  host: string; port: number; database: string; user: string; password: string;
  /** ชนิดฐาน (ใช้กับฐานบันทึกการติดตามเท่านั้น): mysql (ค่าเริ่มต้น — MySQL/MariaDB) หรือ pg (PostgreSQL) */
  type?: 'mysql' | 'pg';
  /** TLS: off = ไม่ใช้ · on = เข้ารหัส (ไม่ตรวจใบรับรอง เช่น MySQL 8 ในคลัสเตอร์ที่ใช้ใบรับรอง self-signed) · verify = เข้ารหัส + ตรวจใบรับรอง */
  ssl?: 'off' | 'on' | 'verify';
  /** ยอมให้ขอ RSA public key จาก server (MySQL 8 caching_sha2_password แบบไม่ใช้ TLS) — ใช้เมื่อเปิด TLS ไม่ได้เท่านั้น */
  allowPublicKey?: boolean;
}
export type AuthMode = 'bms' | 'hosxp' | 'local';
/** วิธีอ่านข้อมูล HOSxP: ต่อ MySQL ตรง หรือผ่าน BMS Session API (HOSxP ส่ง bms-session-id มาตอนเปิดระบบ) */
export type HosSource = 'mysql' | 'bms';
export interface BmsConf {
  /** URL ของ PasteJSON (แปลง bms-session-id → bms_url + Bearer) */
  pasteUrl: string;
  /** รหัสสถานพยาบาลที่รับ: '' หรือ '*' = ทุกโรงพยาบาลที่มี session ของ HOSxP · '11011' หรือ '11011,10957' = เฉพาะรายชื่อ */
  hospitalCode: string;
  /** ชื่อแอปที่ส่งในฟิลด์ app ของ /api/sql (ใช้ทำ log ฝั่ง BMS) */
  app: string;
  /** โดเมนที่ยอมให้เป็น bms_url (กัน session ปลอมชี้ไปเครื่องอื่น) */
  urlSuffixes: string[];
  timeoutMs: number;
  /** จำกัดตำแหน่งที่ใช้ระบบได้ (position ใน HOSxP) — ว่าง = ทุกคนที่เปิดจาก HOSxP ได้ */
  allowPositions: string[];
}
export interface Settings {
  server: { port: number; host: string; sessionSecret: string; sessionHours: number; cookieSecure: boolean; trustProxy: boolean | number };
  /** source = mysql: ใช้ host/user ด้านล่าง · source = bms: อ่านผ่าน BMS API (host ว่างได้ ถ้ากรอกไว้จะใช้เป็นทางสำรองของบัญชีสำรอง) */
  hosxp: DbConf & { source: HosSource };
  bms: BmsConf;
  followup: DbConf & { tablePrefix: string; autoCreate: boolean };
  auth: { modes: AuthMode[]; allowUsers: string[]; allowGroups: string[]; groupColumn: string; recheckMinutes: number };
}
export interface SiteClinic { code: string; abbr: string; name: string; color: string }
export interface SiteUnit { code: string; name: string; tmb: string }
export interface Site {
  appName: string;
  /** code = รหัสสถานพยาบาล 5 หลัก (ใช้แยกข้อมูลเมื่อหลายโรงพยาบาลใช้ระบบเดียวกัน) */
  hospital: { code: string; name: string; shortName: string; footer: string };
  clinics: SiteClinic[];
  /** key => { ชื่อ, หน่วย, รหัส lab_items_code } — key ใช้ภายใน (FBS, HBA1C, ...) */
  labs: Record<string, { label: string; unit: string; codes: string[] }>;
  htCheck: { enabled: boolean; clinic: string; icd: string; drugs: Record<string, string> };
  area: {
    label: string; chw: string; amp: string; center: [number, number]; zoom: number; geojson: string;
    units: SiteUnit[];
    /** รหัสตำบล 2 หลัก => [{ unit: รหัสหน่วย, moo: '*' ทั้งตำบล หรือ [หมู่ที่] }] */
    map: Record<string, Array<{ unit: string; moo: '*' | number[] }>>;
  };
  followup: { target: number; methods: string[]; results: string[] };
  defaults: { grace: number };
}

/* ====================== ค่าเริ่มต้น ====================== */
export const DEFAULT_LABS: Site['labs'] = {
  FBS: { label: 'FBS / Glucose', unit: 'mg/dL', codes: [] },
  HBA1C: { label: 'HbA1c', unit: '%', codes: [] },
  CHOL: { label: 'Cholesterol', unit: 'mg/dL', codes: [] },
  TG: { label: 'Triglyceride', unit: 'mg/dL', codes: [] },
  HDL: { label: 'HDL-C', unit: 'mg/dL', codes: [] },
  LDL: { label: 'LDL-C', unit: 'mg/dL', codes: [] },
  CREA: { label: 'Creatinine', unit: 'mg/dL', codes: [] },
  EGFR: { label: 'eGFR', unit: 'mL/min', codes: [] },
  BUN: { label: 'BUN', unit: 'mg/dL', codes: [] },
  URIC: { label: 'Uric acid', unit: 'mg/dL', codes: [] },
  MALB: { label: 'Urine microalbumin', unit: '', codes: [] },
  UPCR: { label: 'UPCR', unit: '', codes: [] },
};
export function defaultSite(): Site {
  return {
    appName: 'KSK Smart Follow-up',
    hospital: { code: '', name: 'โรงพยาบาล', shortName: 'รพ.', footer: 'KSK Smart Follow-up · ต้นฉบับพัฒนาโดย กลุ่มงานสุขภาพดิจิทัล โรงพยาบาลเขาสวนกวาง' },
    clinics: [],
    labs: JSON.parse(JSON.stringify(DEFAULT_LABS)),
    htCheck: { enabled: false, clinic: '', icd: 'I10', drugs: {} },
    area: { label: 'เขตรับผิดชอบ', chw: '', amp: '', center: [13.75, 100.5], zoom: 10, geojson: '', units: [], map: {} },
    followup: {
      target: 2,
      methods: ['โทรศัพท์', 'LINE', 'SMS', 'เยี่ยมบ้าน/อสม.', 'จดหมาย'],
      results: ['ติดต่อได้ - รับทราบ/จะมา', 'ติดต่อได้ - ไม่สะดวกมา', 'ติดต่อไม่ได้', 'เบอร์ผิด/ไม่มีเบอร์', 'ย้ายที่อยู่', 'เสียชีวิต'],
    },
    defaults: { grace: 14 },
  };
}
export function defaultSettings(): Settings {
  return {
    server: { port: 3000, host: '0.0.0.0', sessionSecret: '', sessionHours: 8, cookieSecure: false, trustProxy: false },
    hosxp: { source: 'mysql', host: '', port: 3306, database: 'hos', user: '', password: '' },
    bms: { pasteUrl: 'https://hosxp.net/phapi/PasteJSON', hospitalCode: '', app: 'KSK.SmartFollowup', urlSuffixes: ['.hosxp.net'], timeoutMs: 120000, allowPositions: [] },
    followup: { host: '', port: 3306, database: 'ksk_followup', user: '', password: '', tablePrefix: '', autoCreate: true },
    auth: { modes: ['hosxp', 'local'], allowUsers: [], allowGroups: [], groupColumn: 'groupname', recheckMinutes: 15 },
  };
}

/** แปลง BMS_HOSPITAL_CODE → 'any' หรือรายการรหัส; null = รูปแบบผิด */
export function allowedHospitals(v: string): 'any' | string[] | null {
  const t = v.trim();
  if (t === '' || t === '*') return 'any';
  const a = t.split(',').map(x => x.trim()).filter(Boolean);
  return a.length && a.every(x => /^\d{5}$/.test(x)) ? a : null;
}

/* ====================== ค่าที่โมดูลอื่นใช้ ====================== */
export type ClinicMeta = [abbr: string, name: string, badge: string, color: string];
export const OTHER_PALETTE = ['#0ea5e9', '#ec4899', '#84cc16', '#f43f5e', '#a855f7', '#eab308', '#06b6d4', '#f97316', '#64748b', '#10b981'];
export const CLINIC_PALETTE = ['#2f80ed', '#f59a3c', '#8b5cf6', '#14b8a6', '#e5484d', '#0ea5e9', '#84cc16', '#ec4899'];

/** ค่าของโรงพยาบาลหนึ่งแห่งในรูปที่โมดูลอื่นใช้ — เลือกตามคำขอ (หลายโรงพยาบาลใช้ระบบเดียวกันได้) */
export interface SiteCtx {
  hospcode: string;
  /** true = ระบบเดาค่าจาก HOSxP เอง ยังไม่มีคนตรวจ */
  auto: boolean;
  SITE: Site;
  CLINICS: Map<string, ClinicMeta>;
  RPST_CHW: string; RPST_AMP: string;
  RPST_UNITS: Array<[code: string, name: string, tmb: string]>;
  RPST_AREA: Record<string, Array<[string, '*' | number[]]>>;
  RISK_LABS: Record<string, [label: string, unit: string, codes: string[]]>;
  HT_DRUGS: Record<string, string>; HT_CLINIC: string; HT_ICD: string;
  FU_TARGET: number; FU_METHODS: string[]; FU_RESULTS: string[];
  DEFAULT_GRACE: number;
}
export function buildCtx(site: Site, hospcode = site.hospital.code || '', auto = false): SiteCtx {
  const badge: Record<string, string> = { DM: 'badge-dm', HT: 'badge-ht', AS: 'badge-as', COPD: 'badge-copd' };
  return {
    hospcode, auto, SITE: site,
    CLINICS: new Map(site.clinics.map((c, i) => [String(c.code),
      [c.abbr, c.name, badge[c.abbr] ?? 'badge-other', c.color || CLINIC_PALETTE[i % CLINIC_PALETTE.length]] as ClinicMeta])),
    RPST_CHW: site.area.chw, RPST_AMP: site.area.amp,
    RPST_UNITS: site.area.units.map(u => [u.code, u.name, u.tmb]),
    RPST_AREA: Object.fromEntries(Object.entries(site.area.map).map(([t, a]) => [t, a.map(x => [x.unit, x.moo] as [string, '*' | number[]])])),
    RISK_LABS: Object.fromEntries(Object.entries(site.labs).filter(([, v]) => v.codes.length)
      .map(([k, v]) => [k, [v.label, v.unit, v.codes.map(String)]])),
    HT_DRUGS: site.htCheck.enabled ? site.htCheck.drugs : {},
    HT_CLINIC: site.htCheck.enabled ? site.htCheck.clinic : '',
    HT_ICD: (site.htCheck.icd || 'I10').toUpperCase(),
    FU_TARGET: site.followup.target, FU_METHODS: site.followup.methods, FU_RESULTS: site.followup.results,
    DEFAULT_GRACE: site.defaults.grace,
  };
}
/** ค่าของโรงพยาบาลในคำขอปัจจุบัน (ตั้งโดย middleware) — นอกคำขอใช้ค่ากลาง */
export const siteStore = new AsyncLocalStorage<SiteCtx>();
export let DEFAULT_CTX: SiteCtx = buildCtx(defaultSite());
export const sc = (): SiteCtx => siteStore.getStore() ?? DEFAULT_CTX;
/** รหัส รพ. ของคำขอปัจจุบัน (ใช้แยกข้อมูลในฐานบันทึกการติดตาม) */
export const curHosp = () => sc().hospcode;

export let SETTINGS: Settings = defaultSettings();
export let SITE: Site = defaultSite();
export let cfg = { port: 3000, host: '0.0.0.0', sessionSecret: '', sessionHours: 8, cookieSecure: false, trustProxy: false as boolean | number,
  hos: SETTINGS.hosxp as DbConf, fu: SETTINGS.followup as DbConf };
export let fuCfg = { prefix: '', autoCreate: true };
export let authCfg = SETTINGS.auth;
export let bmsCfg: BmsConf & { enabled: boolean } = { ...SETTINGS.bms, enabled: false };
/** มีการตั้งค่า MySQL ของ HOSxP ไว้หรือไม่ (โหมด bms ใช้เป็นทางสำรองได้) */
export let hosMysqlReady = false;
export let CLINICS = new Map<string, ClinicMeta>();
export let RPST_CHW = '';
export let RPST_AMP = '';
export let RPST_UNITS: Array<[code: string, name: string, tmb: string]> = [];
export let RPST_AREA: Record<string, Array<[string, '*' | number[]]>> = {};
export let RISK_LABS: Record<string, [label: string, unit: string, codes: string[]]> = {};
export let HT_DRUGS: Record<string, string> = {};
export let HT_CLINIC = '';
export let HT_ICD = 'I10';
export let FU_TARGET = 2;
export let FU_METHODS: string[] = [];
export let FU_RESULTS: string[] = [];
export let DEFAULT_GRACE = 14;

export const LIST_LIMIT = 3000;
export const RISK_MONTHS = 24;
// key => [ชื่อ, หน่วย, คอลัมน์ opdscreen] — คอลัมน์ต้องมาจากรายการนี้เท่านั้น (ใช้ประกอบ SQL)
export const RISK_VITALS: Record<string, [label: string, unit: string, column: string]> = {
  SBP: ['SBP (ความดันตัวบน)', 'mmHg', 'bps'],
  DBP: ['DBP (ความดันตัวล่าง)', 'mmHg', 'bpd'],
  PULSE: ['ชีพจร', 'ครั้ง/นาที', 'pulse'],
  RR: ['อัตราหายใจ', 'ครั้ง/นาที', 'rr'],
  TEMP: ['อุณหภูมิ', '°C', 'temperature'],
  SPO2: ['SpO₂', '%', 'spo2'],
  BW: ['น้ำหนัก', 'กก.', 'bw'],
  HT: ['ส่วนสูง', 'ซม.', 'height'],
  BMI: ['BMI', 'กก./ม²', 'bmi'],
  WAIST: ['รอบเอว', 'ซม.', 'waist'],
};
export const RISK_OPS: Record<string, string> = { ge: '≥', gt: '>', le: '≤', lt: '<', eq: '=', between: 'ระหว่าง' };
export const TH_MON: Record<string, string> = {
  '01': 'ม.ค.', '02': 'ก.พ.', '03': 'มี.ค.', '04': 'เม.ย.', '05': 'พ.ค.', '06': 'มิ.ย.',
  '07': 'ก.ค.', '08': 'ส.ค.', '09': 'ก.ย.', '10': 'ต.ค.', '11': 'พ.ย.', '12': 'ธ.ค.',
};
export const TH_FULL = ['', 'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];

/* ====================== โหลด / ตรวจ / บันทึก ====================== */
function readJson<T>(file: string): Partial<T> | null {
  if (!fs.existsSync(file)) return null;
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { throw new Error(`อ่านไฟล์ ${path.relative(ROOT, file)} ไม่ได้: ${e instanceof Error ? e.message : e}`); }
}
/**
 * ค่าโรงพยาบาลจาก environment (ใช้บน container/คลัสเตอร์ที่ไฟล์ไม่ถาวร) — ทับ config/site.json
 *  SITE_PRESET=khaosuankwang  → ใช้ config/examples/khaosuankwang.site.json
 *  SITE_JSON={...}            → JSON ทั้งก้อน (หรือ base64 ของ JSON)
 */
function siteFromEnv(): Partial<Site> | null {
  let out: Partial<Site> | null = null;
  const preset = E('SITE_PRESET');
  if (preset) {
    if (!/^[A-Za-z0-9_-]{1,60}$/.test(preset)) throw new Error('SITE_PRESET ใช้ได้เฉพาะ a-z 0-9 _ -');
    const f = path.join(CONFIG_DIR, 'examples', `${preset}.site.json`);
    out = readJson<Site>(f);
    if (!out) throw new Error(`ไม่พบไฟล์ ${path.relative(ROOT, f)} (SITE_PRESET=${preset})`);
  }
  const raw = E('SITE_JSON');
  if (raw) {
    const txt = raw.trim().startsWith('{') ? raw : Buffer.from(raw.trim(), 'base64').toString('utf8');
    try { out = merge(out ?? {}, JSON.parse(txt)); }
    catch (e) { throw new Error(`SITE_JSON ไม่ใช่ JSON ที่ถูกต้อง: ${e instanceof Error ? e.message : e}`); }
  }
  return out;
}
/** รวมค่าแบบลึก: ค่าใน b ทับ a (array ทับทั้งก้อน) */
function merge<T>(a: T, b: unknown): T {
  if (b === undefined || b === null) return a;
  if (typeof b !== 'object' || Array.isArray(b)) return b as T;
  const out: Record<string, unknown> = { ...(a as Record<string, unknown>) };
  for (const [k, v] of Object.entries(b as Record<string, unknown>)) {
    const cur = out[k];
    out[k] = cur && typeof cur === 'object' && !Array.isArray(cur) && v && typeof v === 'object' && !Array.isArray(v) ? merge(cur, v) : v;
  }
  return out as T;
}
const E = (n: string) => { const v = process.env[n]; return v !== undefined && v !== '' ? v : undefined; };
const list = (s: string) => s.split(',').map(x => x.trim()).filter(Boolean);

/** ค่าจาก environment / .env ทับ settings.json (การติดตั้งแบบเดิมที่ใช้ .env ยังทำงานได้) */
function envOverrides(s: Settings): Settings {
  const o = JSON.parse(JSON.stringify(s)) as Settings;
  const num = (n: string, cur: number) => (E(n) !== undefined ? Number(E(n)) : cur);
  const bool = (n: string, cur: boolean) => (E(n) !== undefined ? E(n) === '1' : cur);
  const str = (n: string, cur: string) => E(n) ?? cur;
  o.server.port = num('PORT', o.server.port);
  o.server.host = str('HOST', o.server.host);
  o.server.sessionSecret = str('SESSION_SECRET', o.server.sessionSecret);
  o.server.sessionHours = num('SESSION_HOURS', o.server.sessionHours);
  o.server.cookieSecure = bool('COOKIE_SECURE', o.server.cookieSecure);
  // TRUST_PROXY: 0 = ไม่มี proxy · 1,2,... = จำนวนชั้นของ proxy ข้างหน้า · true = เชื่อทุกชั้น (ใช้เมื่อเข้าถึงแอปได้ทาง proxy เท่านั้น เช่น Kubernetes ingress)
  const tp = E('TRUST_PROXY');
  if (tp !== undefined) o.server.trustProxy = /^(true|all)$/i.test(tp) ? true : /^\d+$/.test(tp) ? (Number(tp) === 0 ? false : Number(tp)) : false;
  for (const [k, pre] of [['hosxp', 'HOS_DB_'], ['followup', 'FU_DB_']] as const) {
    o[k].host = str(pre + 'HOST', o[k].host);
    o[k].port = num(pre + 'PORT', o[k].port);
    o[k].database = str(pre + 'NAME', o[k].database);
    o[k].user = str(pre + 'USER', o[k].user);
    o[k].password = process.env[pre + 'PASS'] !== undefined && E(pre + 'USER') !== undefined ? (process.env[pre + 'PASS'] ?? '') : o[k].password;
    if (k === 'followup') {
      const ty = E('FU_DB_TYPE');
      if (ty !== undefined) o.followup.type = /^(pg|postgres|postgresql)$/i.test(ty) ? 'pg' : 'mysql';
      if (o.followup.type === 'pg' && E('FU_DB_PORT') === undefined && o.followup.port === 3306) o.followup.port = 5432;
    }
    const ssl = E(pre + 'SSL');
    if (ssl !== undefined) o[k].ssl = /^verify$/i.test(ssl) ? 'verify' : /^(1|true|on|yes)$/i.test(ssl) ? 'on' : 'off';
    if (E(pre + 'ALLOW_PUBKEY') !== undefined) o[k].allowPublicKey = bool(pre + 'ALLOW_PUBKEY', false);
  }
  if (E('HOS_SOURCE')) o.hosxp.source = E('HOS_SOURCE') === 'bms' ? 'bms' : 'mysql';
  o.bms.pasteUrl = str('BMS_PASTE_URL', o.bms.pasteUrl);
  o.bms.hospitalCode = str('BMS_HOSPITAL_CODE', o.bms.hospitalCode);
  o.bms.app = str('BMS_APP', o.bms.app);
  if (E('BMS_URL_SUFFIXES')) o.bms.urlSuffixes = list(E('BMS_URL_SUFFIXES')!);
  o.bms.timeoutMs = num('BMS_TIMEOUT_MS', o.bms.timeoutMs);
  if (process.env.BMS_ALLOW_POSITIONS !== undefined) o.bms.allowPositions = list(process.env.BMS_ALLOW_POSITIONS);
  if (process.env.FU_TABLE_PREFIX !== undefined) o.followup.tablePrefix = process.env.FU_TABLE_PREFIX;
  o.followup.autoCreate = bool('FU_AUTO_CREATE', o.followup.autoCreate);
  if (E('AUTH_MODE')) o.auth.modes = list(E('AUTH_MODE')!).map(x => x.toLowerCase()) as AuthMode[];
  if (process.env.HOSXP_ALLOW_USERS !== undefined) o.auth.allowUsers = list(process.env.HOSXP_ALLOW_USERS);
  if (process.env.HOSXP_ALLOW_GROUPS !== undefined) o.auth.allowGroups = list(process.env.HOSXP_ALLOW_GROUPS);
  o.auth.groupColumn = str('HOSXP_GROUP_COLUMN', o.auth.groupColumn);
  o.auth.recheckMinutes = num('HOSXP_RECHECK_MINUTES', o.auth.recheckMinutes);
  return o;
}

/** ค่า BMS สำหรับหน้าติดตั้ง (ค่าเริ่มต้น + .env) */
export const setupBmsConf = (): BmsConf => envOverrides(defaultSettings()).bms;

/** ตรวจค่าที่จำเป็น — คืนรายการปัญหา (ว่าง = ใช้งานได้) */
export function validateSettings(s: Settings): string[] {
  const err: string[] = [];
  const bms = s.hosxp.source === 'bms';
  if (bms) {
    if (!allowedHospitals(s.bms.hospitalCode)) err.push('BMS_HOSPITAL_CODE ต้องเป็น * (ทุกโรงพยาบาล) หรือรหัส 5 หลักคั่นด้วย ,');
    if (!/^https:\/\//.test(s.bms.pasteUrl) && !/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(s.bms.pasteUrl)) err.push('BMS_PASTE_URL ต้องเป็น https');
    if (!s.bms.urlSuffixes.length) err.push('ต้องระบุโดเมนของ bms_url ที่ยอมรับ (BMS_URL_SUFFIXES)');
    if (!s.auth.modes.includes('bms')) err.push('โหมด BMS API ต้องเปิดวิธีเข้าสู่ระบบ bms (AUTH_MODE=bms,local)');
    if (s.auth.modes.includes('hosxp') && !s.hosxp.host) err.push('การ login ด้วยรหัส HOSxP (hosxp) ต้องตั้งค่า MySQL ของ HOSxP ด้วย');
  } else {
    if (!s.hosxp.host) err.push('ยังไม่ได้ระบุ host ของฐาน HOSxP');
    if (!s.hosxp.user) err.push('ยังไม่ได้ระบุผู้ใช้ฐาน HOSxP');
    if (s.auth.modes.includes('bms')) err.push('วิธีเข้าสู่ระบบ bms ใช้ได้เฉพาะเมื่อ HOS_SOURCE=bms');
  }
  if (s.hosxp.host && !s.hosxp.user) err.push('ยังไม่ได้ระบุผู้ใช้ฐาน HOSxP');
  if (!s.followup.host) err.push('ยังไม่ได้ระบุ host ของฐานบันทึกการติดตาม');
  if (!s.followup.user) err.push('ยังไม่ได้ระบุผู้ใช้ฐานบันทึกการติดตาม');
  if (!/^[A-Za-z0-9_$]{1,64}$/.test(s.hosxp.database)) err.push('ชื่อฐาน HOSxP ไม่ถูกต้อง');
  if (!/^[A-Za-z0-9_$]{1,64}$/.test(s.followup.database)) err.push('ชื่อฐานบันทึกการติดตามไม่ถูกต้อง');
  if (!/^[A-Za-z0-9_]{0,20}$/.test(s.followup.tablePrefix)) err.push('คำนำหน้าตารางใช้ได้เฉพาะ a-z 0-9 _ ไม่เกิน 20 ตัว');
  if (!s.auth.modes.length || s.auth.modes.some(m => m !== 'bms' && m !== 'hosxp' && m !== 'local')) err.push('วิธีเข้าสู่ระบบต้องเป็น bms, hosxp และ/หรือ local');
  if (!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(s.auth.groupColumn)) err.push('ชื่อคอลัมน์กลุ่มของ opduser ไม่ถูกต้อง');
  if (s.server.sessionSecret.length < 32) err.push('SESSION_SECRET ต้องยาวอย่างน้อย 32 ตัวอักษร');
  return err;
}

/** ระบบตั้งค่าแล้วหรือยัง (มี settings.json หรือกำหนดผ่าน .env) */
export function isConfigured(): boolean {
  return fs.existsSync(SETTINGS_FILE) || !!E('HOS_DB_HOST') || E('HOS_SOURCE') === 'bms';
}

/** กำหนดค่าทั้งหมดให้โมดูลอื่นใช้ */
export function applyConfig(settings: Settings, site: Site) {
  SETTINGS = settings;
  SITE = site;
  cfg = { ...settings.server, hos: settings.hosxp, fu: settings.followup };
  fuCfg = { prefix: settings.followup.tablePrefix, autoCreate: settings.followup.autoCreate };
  authCfg = { ...settings.auth, allowUsers: settings.auth.allowUsers.map(u => u.toLowerCase()) };
  bmsCfg = { ...settings.bms, enabled: settings.hosxp.source === 'bms' };
  hosMysqlReady = !!settings.hosxp.host && !!settings.hosxp.user;
  // รหัส รพ. ของค่ากลาง: จาก site.json/preset หรือ BMS_HOSPITAL_CODE ที่ระบุไว้ 1 แห่ง
  const al = allowedHospitals(settings.bms.hospitalCode);
  if (!site.hospital.code && Array.isArray(al) && al.length === 1) site.hospital.code = al[0];
  DEFAULT_CTX = buildCtx(site);
  ({ CLINICS, RPST_CHW, RPST_AMP, RPST_UNITS, RPST_AREA, RISK_LABS, HT_DRUGS, HT_CLINIC, HT_ICD,
    FU_TARGET, FU_METHODS, FU_RESULTS, DEFAULT_GRACE } = DEFAULT_CTX);
}

/** โหลดค่าจากไฟล์ + environment; โยน error เมื่อค่าไม่ครบ */
export function loadConfig(): { settings: Settings; site: Site } {
  const settings = envOverrides(merge(defaultSettings(), readJson<Settings>(SETTINGS_FILE)));
  const site = merge(merge(defaultSite(), readJson<Site>(SITE_FILE)), siteFromEnv());
  const err = validateSettings(settings);
  if (err.length) throw new Error('ค่าตั้งระบบไม่ครบ:\n  - ' + err.join('\n  - '));
  applyConfig(settings, site);
  return { settings, site };
}

/** บันทึกไฟล์ค่าตั้ง (ไฟล์ settings เก็บรหัสผ่าน: จำกัดสิทธิ์ไฟล์บนระบบที่รองรับ) */
export function saveConfig(settings: Settings, site: Site) {
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.writeFileSync(SITE_FILE, JSON.stringify(site, null, 2), 'utf8');
}

export const newSecret = () => crypto.randomBytes(48).toString('hex');
