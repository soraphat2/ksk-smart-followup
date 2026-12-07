/**
 * การเชื่อมต่อฐานข้อมูล
 *  - hos     : HOSxP (utf8mb4) — ใช้กับข้อมูลตัวเลข/วันที่
 *  - hosTis  : HOSxP แบบ tis620 — ตาราง patient / clinic / drugitems / lab_items เก็บภาษาไทยเป็น TIS-620
 *              (เทียบเท่า SET NAMES tis620 + iconv ใน PHP เดิม)
 *  - fu      : ฐานข้อมูลบันทึกการติดตาม — MySQL/MariaDB หรือ PostgreSQL (FU_DB_TYPE=pg)
 * ทุก query ใช้ placeholder (?) — ห้ามต่อสตริงค่าจากผู้ใช้เข้า SQL (โหมด PostgreSQL แปลง ? เป็น $1, $2 ... ให้)
 */
import mysql, { Pool, PoolOptions } from 'mysql2/promise';
import pg from 'pg';
import iconv from 'iconv-lite';
import { cfg, curHosp, DbConf, DEFAULT_CTX, fuCfg } from './config';
import { errMsg } from './util';

const STR_TYPES = new Set(['VAR_STRING', 'STRING', 'VARCHAR', 'BLOB', 'TINY_BLOB', 'MEDIUM_BLOB', 'LONG_BLOB']);
const tisCast = (field: any, next: () => unknown) => {
  if (STR_TYPES.has(field.type)) {
    const b: Buffer | null = field.buffer();
    return b === null ? null : iconv.decode(b, 'tis620');
  }
  return next();
};

/* server HOSxP หลายแห่งตั้ง skip-character-set-client-handshake (บังคับ tis620/latin1 ทุก connection)
 * ทำให้ภาษาไทยแบบ UTF-8 ถูกแปลงซ้ำจนเพี้ยน — จึงสั่ง SET NAMES เองทุกครั้งที่เปิด connection ใหม่ (เหมือน PHP เดิม)
 * mysql2 ส่งคำสั่งตามลำดับในแต่ละ connection: SET NAMES จะรันก่อน query แรกของงานเสมอ */
function forceCharset(pool: Pool, names: string) {
  pool.pool.on('connection', (conn: any) => {
    conn.query(`SET NAMES ${names}`, (err: unknown) => { if (err) console.error(`[SET NAMES ${names}]`, errMsg(err)); });
  });
  return pool;
}

/** สร้าง pool: kind = 'utf8' (ค่าทั่วไป) หรือ 'tis620' (ภาษาไทยจากตาราง HOSxP) */
export function makePool(c: DbConf, kind: 'utf8' | 'tis620', limit = 5): Pool {
  const base: PoolOptions = { host: c.host, port: c.port, user: c.user, password: c.password, database: c.database,
    dateStrings: true, connectionLimit: limit, waitForConnections: true, connectTimeout: 10000 };
  if (c.ssl === 'on' || c.ssl === 'verify') base.ssl = { rejectUnauthorized: c.ssl === 'verify' };
  if (c.allowPublicKey) base.allowPublicKeyRetrieval = true;
  return kind === 'tis620'
    ? forceCharset(mysql.createPool({ ...base, charset: 'TIS620_THAI_CI', typeCast: tisCast }), 'tis620')
    : forceCharset(mysql.createPool({ ...base, charset: 'UTF8MB4_GENERAL_CI' }), 'utf8mb4');
}

/* ---------- ฐานบันทึกการติดตาม: MySQL หรือ PostgreSQL ผ่านรูปแบบเดียวกัน ---------- */
export type FuKind = 'mysql' | 'pg';
/** query คืน [rows, fields] เหมือน mysql2 — โค้ดส่วนอื่นใช้ได้ทั้งสองแบบ */
export interface FuDb { kind: FuKind; query(sql: string, params?: unknown[]): Promise<[any, any]>; end(): Promise<void>; writer?: FuWriter }
/**
 * ช่องทางเขียนข้อมูลแบบไม่ใช้ SQL (โหมด SPA: BMS API /api/rest/{table} — /api/sql อ่านได้อย่างเดียว)
 * table = ชื่อตารางตาม T (อาจมีเครื่องหมายคำพูด)
 */
export interface FuWriter {
  insert(table: string, row: Record<string, unknown>): Promise<void>;
  upsert(table: string, row: Record<string, unknown>, keys: string[], update: string[], touch?: string): Promise<void>;
  remove(table: string, where: Record<string, unknown>): Promise<void>;
}

/** เขียนด้วย SQL ปกติ (โหมด Dedicated / on-prem) — ไม่ถูกรวมใน bundle ของ SPA (ใช้เฉพาะตอนสร้างการเชื่อมต่อฝั่งเซิร์ฟเวอร์) */
function sqlWriter(db: FuDb): FuWriter {
  return {
    async insert(table, row) {
      const cols = Object.keys(row);
      await db.query(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, cols.map(c => row[c] ?? null));
    },
    async upsert(table, row, keys, update, touch = '') {
      const cols = Object.keys(row);
      await db.query(upsertSql(db.kind, table, cols, keys, update, touch), cols.map(c => row[c] ?? null));
    },
    async remove(table, where) {
      const cols = Object.keys(where);
      await db.query(`DELETE FROM ${table} WHERE ${cols.map(c => `${c} = ?`).join(' AND ')}`, cols.map(c => where[c]));
    },
  };
}
const withSqlWriter = (db: FuDb): FuDb => Object.assign(db, { writer: sqlWriter(db) });

function mysqlFu(pool: Pool): FuDb {
  return withSqlWriter({ kind: 'mysql', query: (sql, params = []) => pool.query(sql, params as any[]) as Promise<[any, any]>, end: () => pool.end() });
}

/** ? → $1, $2 ... (array = IN (?) → $1, $2, $3) โดยข้ามข้อความในเครื่องหมายคำพูด */
export function toPg(sql: string, params: unknown[]): { text: string; values: unknown[] } {
  const values: unknown[] = [];
  let out = '', quote = '', i = 0;
  for (const ch of sql) {
    if (quote) { out += ch; if (ch === quote) quote = ''; continue; }
    if (ch === "'" || ch === '"') { quote = ch; out += ch; continue; }
    if (ch !== '?') { out += ch; continue; }
    if (i >= params.length) throw new Error('จำนวนพารามิเตอร์ไม่ครบ');
    const v = params[i++];
    if (Array.isArray(v)) { out += v.length ? v.map(x => { values.push(x); return '$' + values.length; }).join(', ') : 'NULL'; }
    else { values.push(v === undefined ? null : v); out += '$' + values.length; }
  }
  return { text: out, values };
}

/* ให้ค่าที่ได้เหมือนโหมด MySQL (dateStrings): DATE → 'YYYY-MM-DD', TIMESTAMP → 'YYYY-MM-DD HH:MM:SS', BIGINT/NUMERIC → number */
const PG_PARSE: Record<number, (v: string) => unknown> = {
  1082: v => v, 1114: v => v.slice(0, 19), 1184: v => v.slice(0, 19), 20: v => Number(v), 1700: v => Number(v),
};
const pgTypes = { getTypeParser: (oid: number, format?: any) => PG_PARSE[oid] ?? (pg.types.getTypeParser as any)(oid, format) };

function pgFu(c: DbConf): FuDb {
  const pool = new pg.Pool({
    host: c.host, port: c.port, user: c.user, password: c.password, database: c.database,
    max: 5, connectionTimeoutMillis: 10000, idleTimeoutMillis: 30000, types: pgTypes as any,
    options: '-c TimeZone=Asia/Bangkok',   // ให้ CURRENT_TIMESTAMP เป็นเวลาไทยเหมือนโหมด MySQL
    ssl: c.ssl === 'on' || c.ssl === 'verify' ? { rejectUnauthorized: c.ssl === 'verify' } : undefined,
  });
  pool.on('error', e => console.error('[postgres]', errMsg(e)));
  return withSqlWriter({
    kind: 'pg',
    query: async (sql, params = []) => { const n = toPg(sql, params); const r = await pool.query(n.text, n.values); return [r.rows, r.fields]; },
    end: () => pool.end(),
  });
}

export function makeFu(c: DbConf): FuDb {
  return c.type === 'pg' ? pgFu(c) : mysqlFu(makePool(c, 'utf8', 5));
}

/** INSERT ... ถ้าซ้ำ key ให้แก้ค่า — เขียนตามชนิดฐาน */
export function upsertSql(kind: FuKind, table: string, cols: string[], keys: string[], update: string[], touch = '') {
  const head = `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`;
  if (kind === 'pg') {
    const set = update.map(c => `${c} = EXCLUDED.${c}`).concat(touch ? [`${touch} = CURRENT_TIMESTAMP`] : []);
    return `${head} ON CONFLICT (${keys.join(', ')}) DO UPDATE SET ${set.join(', ')}`;
  }
  return `${head} ON DUPLICATE KEY UPDATE ${update.map(c => `${c} = VALUES(${c})`).join(', ')}`;
}

/* ---------- เขียนข้อมูลฐานบันทึกการติดตาม (ใช้ SQL ปกติ หรือ writer ของโหมด SPA) ---------- */
export async function fuInsert(table: string, row: Record<string, unknown>) {
  return fu.writer!.insert(table, row);
}
export async function fuUpsert(table: string, row: Record<string, unknown>, keys: string[], update: string[], touch = '') {
  return fu.writer!.upsert(table, row, keys, update, touch);
}
export async function fuDelete(table: string, where: Record<string, unknown>) {
  return fu.writer!.remove(table, where);
}

export let hos: Pool;
export let hosTis: Pool;
export let fu: FuDb;
export let T = { followup: '', geo: '', users: '', log: '', site: '', admin: '' };
export const tableNames = (prefix: string, kind: FuKind = 'mysql') => {
  // ชื่อตัวพิมพ์เล็ก/ตัวเลข/_ ไม่ต้องครอบ (SQL มาตรฐาน ใช้ได้ทุกฐาน) — ครอบเฉพาะคำนำหน้าที่มีอักขระอื่น
  const plain = /^[a-z0-9_]*$/.test(prefix);
  const qt = (n: string) => (plain ? prefix + n : kind === 'pg' ? `"${prefix}${n}"` : '`' + prefix + n + '`');
  return { followup: qt('missed_appt_followup'), geo: qt('rpst_geo'), users: qt('app_users'), log: qt('access_log'), site: qt('site_config'), admin: qt('site_admin') };
};

/** สร้างการเชื่อมต่อตามค่าตั้งปัจจุบัน (เรียกหลัง loadConfig/applyConfig) */
/** สร้าง/ตรวจตารางฝั่งเซิร์ฟเวอร์ (ตั้งใน initDb) — แยกไว้ ไม่ให้คำสั่งสร้าง/แก้ตารางติดไปใน bundle ของ SPA */
let serverPrep: (() => Promise<void>) | null = null;
export async function initDb() {
  serverPrep = async () => {
    if (fuCfg.autoCreate) {
      const r = await createFuTables(fu, fuCfg.prefix, DEFAULT_CTX.hospcode);
      const bad = r.find(x => !x.ok);
      if (bad) throw new Error(`${bad.table}: ${bad.error}`);
    } else {
      await checkFuTables(fu, fuCfg.prefix);
    }
  };
  const old = [hos, hosTis, fu].filter(Boolean);
  hos = makePool(cfg.hos, 'utf8', 10);
  hosTis = makePool(cfg.hos, 'tis620', 5);
  fu = makeFu(cfg.fu);
  T = tableNames(fuCfg.prefix, fu.kind);
  fuReady = false; fuError = '';
  await Promise.all(old.map(p => p.end().catch(() => undefined)));
}

export type Row = Record<string, any>;
export async function q<T = Row>(pool: Pool | FuDb, sql: string, params: unknown[] = []): Promise<T[]> {
  const [rows] = await (pool as FuDb).query(sql, params);
  return rows as T[];
}

/* ---------- ตารางของฐานข้อมูลการติดตาม ---------- */
/** PostgreSQL: ตารางชุดเดียวกัน (ชื่อ index ขึ้นต้นด้วย prefix เพราะ index ใน PostgreSQL ต้องไม่ซ้ำทั้ง schema) */
export const FU_TABLE_DDL_PG = (t: ReturnType<typeof tableNames>, prefix: string) => {
  const ix = (n: string) => `"${prefix}${n}"`;
  return [
    { key: 'followup', name: t.followup, label: 'บันทึกการติดตาม', sql: [`CREATE TABLE IF NOT EXISTS ${t.followup} (
        id SERIAL PRIMARY KEY,
        hospcode VARCHAR(10) NOT NULL DEFAULT '',
        fy SMALLINT NOT NULL,
        hn VARCHAR(20) NOT NULL,
        followup_date DATE NOT NULL,
        method VARCHAR(40) NOT NULL,
        result VARCHAR(60) NOT NULL,
        new_appt_date DATE NULL,
        staff VARCHAR(100) NULL,
        note VARCHAR(500) NULL,
        created_by VARCHAR(50) NULL,
        created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP)`,
      `CREATE INDEX IF NOT EXISTS ${ix('fu_h_fy_hn')} ON ${t.followup} (hospcode, fy, hn)`] },
    { key: 'geo', name: t.geo, label: 'พิกัดหมุดหน่วยบริการ', sql: [`CREATE TABLE IF NOT EXISTS ${t.geo} (
        hospcode VARCHAR(10) NOT NULL DEFAULT '',
        code VARCHAR(10) NOT NULL,
        lat DOUBLE PRECISION NOT NULL,
        lng DOUBLE PRECISION NOT NULL,
        updated_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (hospcode, code))`] },
    { key: 'users', name: t.users, label: 'บัญชีสำรอง (ผู้ดูแล)', sql: [`CREATE TABLE IF NOT EXISTS ${t.users} (
        username VARCHAR(50) NOT NULL PRIMARY KEY,
        password_hash VARCHAR(100) NOT NULL,
        display_name VARCHAR(100) NOT NULL,
        active SMALLINT NOT NULL DEFAULT 1,
        created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP)`] },
    { key: 'log', name: t.log, label: 'log การเข้าถึงข้อมูล (PDPA)', sql: [`CREATE TABLE IF NOT EXISTS ${t.log} (
        id BIGSERIAL PRIMARY KEY,
        hospcode VARCHAR(10) NOT NULL DEFAULT '',
        username VARCHAR(50) NULL,
        action VARCHAR(40) NOT NULL,
        hn VARCHAR(20) NULL,
        detail VARCHAR(255) NULL,
        ip VARCHAR(45) NULL,
        created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP)`,
      `CREATE INDEX IF NOT EXISTS ${ix('log_hn')} ON ${t.log} (hn)`,
      `CREATE INDEX IF NOT EXISTS ${ix('log_user_time')} ON ${t.log} (username, created_at)`,
      `CREATE INDEX IF NOT EXISTS ${ix('log_h_time')} ON ${t.log} (hospcode, created_at)`] },
    { key: 'site', name: t.site, label: 'ค่าตั้งรายโรงพยาบาล', sql: [`CREATE TABLE IF NOT EXISTS ${t.site} (
        hospcode VARCHAR(10) NOT NULL PRIMARY KEY,
        site_json TEXT NOT NULL,
        source VARCHAR(10) NOT NULL DEFAULT 'manual',
        updated_by VARCHAR(50) NULL,
        updated_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP)`] },
    { key: 'admin', name: t.admin, label: 'ผู้ดูแลระบบรายโรงพยาบาล', sql: [`CREATE TABLE IF NOT EXISTS ${t.admin} (
        hospcode VARCHAR(10) NOT NULL,
        user_key VARCHAR(60) NOT NULL,
        display_name VARCHAR(120) NULL,
        added_by VARCHAR(50) NULL,
        added_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (hospcode, user_key))`] },
  ];
};

export const FU_TABLE_DDL = (t: ReturnType<typeof tableNames>) => [
  { key: 'followup', name: t.followup, label: 'บันทึกการติดตาม', sql: `CREATE TABLE IF NOT EXISTS ${t.followup} (
      id INT AUTO_INCREMENT PRIMARY KEY,
      hospcode VARCHAR(10) NOT NULL DEFAULT '',
      fy SMALLINT NOT NULL,
      hn VARCHAR(20) NOT NULL,
      followup_date DATE NOT NULL,
      method VARCHAR(40) NOT NULL,
      result VARCHAR(60) NOT NULL,
      new_appt_date DATE NULL,
      staff VARCHAR(100) NULL,
      note VARCHAR(500) NULL,
      created_by VARCHAR(50) NULL,
      created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
      KEY idx_fy_hn (fy, hn),
      KEY idx_h_fy_hn (hospcode, fy, hn)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4` },
  { key: 'geo', name: t.geo, label: 'พิกัดหมุดหน่วยบริการ', sql: `CREATE TABLE IF NOT EXISTS ${t.geo} (
      hospcode VARCHAR(10) NOT NULL DEFAULT '',
      code VARCHAR(10) NOT NULL,
      lat DOUBLE NOT NULL,
      lng DOUBLE NOT NULL,
      updated_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (hospcode, code)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4` },
  { key: 'users', name: t.users, label: 'บัญชีสำรอง (ผู้ดูแล)', sql: `CREATE TABLE IF NOT EXISTS ${t.users} (
      username VARCHAR(50) NOT NULL PRIMARY KEY,
      password_hash VARCHAR(100) NOT NULL,
      display_name VARCHAR(100) NOT NULL,
      active TINYINT(1) NOT NULL DEFAULT 1,
      created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4` },
  { key: 'log', name: t.log, label: 'log การเข้าถึงข้อมูล (PDPA)', sql: `CREATE TABLE IF NOT EXISTS ${t.log} (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      hospcode VARCHAR(10) NOT NULL DEFAULT '',
      username VARCHAR(50) NULL,
      action VARCHAR(40) NOT NULL,
      hn VARCHAR(20) NULL,
      detail VARCHAR(255) NULL,
      ip VARCHAR(45) NULL,
      created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
      KEY idx_hn (hn), KEY idx_user_time (username, created_at), KEY idx_h_time (hospcode, created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4` },
  { key: 'site', name: t.site, label: 'ค่าตั้งรายโรงพยาบาล', sql: `CREATE TABLE IF NOT EXISTS ${t.site} (
      hospcode VARCHAR(10) NOT NULL PRIMARY KEY,
      site_json MEDIUMTEXT NOT NULL,
      source VARCHAR(10) NOT NULL DEFAULT 'manual',
      updated_by VARCHAR(50) NULL,
      updated_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4` },
  { key: 'admin', name: t.admin, label: 'ผู้ดูแลระบบรายโรงพยาบาล', sql: `CREATE TABLE IF NOT EXISTS ${t.admin} (
      hospcode VARCHAR(10) NOT NULL,
      user_key VARCHAR(60) NOT NULL,
      display_name VARCHAR(120) NULL,
      added_by VARCHAR(50) NULL,
      added_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (hospcode, user_key)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4` },
];

/**
 * ตารางจากเวอร์ชันก่อน (โรงพยาบาลเดียว) ยังไม่มีคอลัมน์ hospcode → เพิ่มคอลัมน์
 * และกำหนดข้อมูลเดิมให้เป็นของโรงพยาบาล legacyHosp (รหัสของค่ากลาง)
 */
async function addHospcode(pool: Pool | FuDb, table: string, legacyHosp: string, after: string, extra: string[] = []) {
  try { await pool.query(`ALTER TABLE ${table} ADD COLUMN hospcode VARCHAR(10) NOT NULL DEFAULT '' AFTER ${after}`); }
  catch (e: any) { if (e?.errno === 1060) return; throw e; }   // 1060 = มีคอลัมน์อยู่แล้ว
  if (legacyHosp) await pool.query(`UPDATE ${table} SET hospcode = ? WHERE hospcode = ''`, [legacyHosp]);
  for (const sql of extra) await pool.query(sql);
}

/** สร้างตาราง (ถ้ายังไม่มี) + เพิ่มคอลัมน์ created_by ให้ตารางจากเวอร์ชัน PHP เดิม */
export async function createFuTables(pool: Pool | FuDb, prefix: string, legacyHosp = ''): Promise<Array<{ table: string; label: string; ok: boolean; error?: string }>> {
  const out: Array<{ table: string; label: string; ok: boolean; error?: string }> = [];
  if ((pool as FuDb).kind === 'pg') {
    const t = tableNames(prefix, 'pg');
    for (const d of FU_TABLE_DDL_PG(t, prefix)) {
      try {
        for (const sql of d.sql) await (pool as FuDb).query(sql);
        out.push({ table: d.name.replace(/"/g, ''), label: d.label, ok: true });
      } catch (e) { out.push({ table: d.name.replace(/"/g, ''), label: d.label, ok: false, error: errMsg(e) }); }
    }
    return out;
  }
  const t = tableNames(prefix);
  for (const d of FU_TABLE_DDL(t)) {
    try {
      await pool.query(d.sql);
      if (d.key === 'followup') {
        try { await pool.query(`ALTER TABLE ${t.followup} ADD COLUMN created_by VARCHAR(50) NULL AFTER note`); }
        catch (e: any) { if (e?.errno !== 1060) throw e; }   // 1060 = มีคอลัมน์อยู่แล้ว
        await addHospcode(pool, t.followup, legacyHosp, 'id', [`ALTER TABLE ${t.followup} ADD KEY idx_h_fy_hn (hospcode, fy, hn)`]);
      }
      if (d.key === 'geo') await addHospcode(pool, t.geo, legacyHosp, 'code',
        [`ALTER TABLE ${t.geo} MODIFY hospcode VARCHAR(10) NOT NULL DEFAULT '' FIRST`, `ALTER TABLE ${t.geo} DROP PRIMARY KEY, ADD PRIMARY KEY (hospcode, code)`]);
      if (d.key === 'log') await addHospcode(pool, t.log, legacyHosp, 'id', [`ALTER TABLE ${t.log} ADD KEY idx_h_time (hospcode, created_at)`]);
      out.push({ table: d.name.replace(/`/g, ''), label: d.label, ok: true });
    } catch (e) {
      out.push({ table: d.name.replace(/`/g, ''), label: d.label, ok: false, error: errMsg(e) });
    }
  }
  return out;
}

/** ตรวจว่าตารางครบและใช้งานได้ (กรณีไม่ให้ระบบสร้างตารางเอง) */
export async function checkFuTables(pool: Pool | FuDb, prefix: string) {
  const t = tableNames(prefix, (pool as FuDb).kind === 'pg' ? 'pg' : 'mysql');
  // site_admin เป็นตารางใหม่ (v2.4) — ถ้าไม่มี ระบบยังทำงานได้ (ใช้ผู้ดูแลจาก SITE_ADMINS / บัญชีสำรอง)
  for (const [k, name] of Object.entries(t)) if (k !== 'admin') await pool.query(`SELECT 1 FROM ${name} LIMIT 1`);
  await pool.query(`SELECT created_by, hospcode FROM ${t.followup} LIMIT 1`);
  await pool.query(`SELECT hospcode FROM ${t.geo} LIMIT 1`);
  await pool.query(`SELECT hospcode FROM ${t.log} LIMIT 1`);
}

let fuReady = false;
let fuError = '';

/* ---------- โหมด SPA: ตารางของระบบอยู่ในฐาน HOSxP ของแต่ละโรงพยาบาล (อ่าน/เขียนผ่าน BMS API) ---------- */
/** ตารางที่ต้องสร้างในฐาน HOSxP (ไม่มีตารางผู้ใช้สำรอง เพราะเข้าระบบจาก HOSxP เท่านั้น) */
export const HOSXP_TABLE_KEYS = ['followup', 'geo', 'log', 'site', 'admin'] as const;
export type HosxpTableKey = typeof HOSXP_TABLE_KEYS[number];
const TABLE_DESC: Record<HosxpTableKey, string> = {
  followup: 'บันทึกการติดตามผู้ป่วยขาดนัด — เพิ่มแถวใหม่ทุกครั้งที่กด "บันทึกการติดตาม" (ลบได้เฉพาะผู้บันทึก/ผู้ดูแล)',
  geo: 'พิกัดหมุดหน่วยบริการ (รพ.สต.) บนแผนที่ — ผู้ดูแลระบบปักหมุด',
  log: 'บันทึกการเข้าถึงข้อมูลผู้ป่วย (PDPA audit trail) — เพิ่มแถวเท่านั้น',
  site: 'ค่าตั้งของโรงพยาบาล (คลินิก / LAB / ยา / พื้นที่) — 1 แถวต่อโรงพยาบาล',
  admin: 'รายชื่อผู้ดูแลระบบของโรงพยาบาล',
};
let spaKeys: readonly HosxpTableKey[] | null = null;
let spaMissing: string[] = [];
let spaCheckedAt = 0;
/** ใช้ฐานบันทึกการติดตามที่กำหนดเอง (โหมด SPA: ผ่าน BMS API ไปยังฐาน HOSxP) — ระบบไม่สร้างตารางเอง */
export function useFuDb(db: FuDb, keys: readonly HosxpTableKey[] = HOSXP_TABLE_KEYS) {
  fu = db;
  T = tableNames(fuCfg.prefix, db.kind);
  spaKeys = keys;
  fuReady = false; fuError = ''; spaMissing = []; spaCheckedAt = 0;
}
/** ตารางที่ยังไม่มี (โหมด SPA) */
export const missingTables = () => spaMissing.slice();
/** คีย์หลักคอลัมน์เดียวของแต่ละตาราง — BMS API /api/rest/{table}/{pk} แก้/ลบแถวด้วยคีย์หลักนี้ */
export const HOSXP_PK: Record<HosxpTableKey, string> = { followup: 'id', geo: 'id', log: 'id', site: 'hospcode', admin: 'id' };
/** ตารางที่ฐานของระบบเองใช้คีย์หลักหลายคอลัมน์ → ในฐาน HOSxP เปลี่ยนเป็น id + UNIQUE (REST ระบุแถวด้วยค่าเดียว) */
function singlePk(sql: string, kind: FuKind, key: string) {
  const m = /PRIMARY KEY \(hospcode, (\w+)\)/.exec(sql);
  if (!m) return sql;
  const idCol = kind === 'pg' ? 'id SERIAL PRIMARY KEY,' : 'id INT AUTO_INCREMENT PRIMARY KEY,';
  const uq = kind === 'pg' ? `UNIQUE (hospcode, ${m[1]})` : `UNIQUE KEY uq_${key}_hosp (hospcode, ${m[1]})`;
  return sql.replace(/\(\n(\s+)hospcode/, (_x, sp) => `(\n${sp}${idCol}\n${sp}hospcode`).replace(m[0], uq);
}
/** คำสั่งสร้างตารางของระบบในฐาน HOSxP — ให้ผู้ดูแลฐานข้อมูลของโรงพยาบาลนำไปรัน */
export function hosxpTableDdl(kind: FuKind, prefix: string, keys: readonly HosxpTableKey[] = HOSXP_TABLE_KEYS) {
  const want = new Set<string>(keys);
  const head = (k: FuKind) => `-- KSK Smart Follow-up — ตารางที่ต้องสร้างเพิ่มในฐาน HOSxP (${k === 'pg' ? 'PostgreSQL' : 'MySQL / MariaDB'})
-- รันโดยผู้ดูแลฐานข้อมูล HOSxP · ใช้ IF NOT EXISTS จึงรันซ้ำได้ · ระบบอ่าน/เขียนตารางเหล่านี้ผ่าน BMS API
-- (ต้องลงทะเบียนตารางเหล่านี้เป็น "อ่าน+เขียน" ใน HOSxP Marketplace ของ Add-on นี้)
`;
  if (kind === 'pg') {
    const t = tableNames(prefix, 'pg');
    const items = FU_TABLE_DDL_PG(t, prefix).filter(d => want.has(d.key))
      .map(d => ({ key: d.key as HosxpTableKey, name: d.name.replace(/"/g, ''), label: d.label, desc: TABLE_DESC[d.key as HosxpTableKey], sql: d.sql.map(x => singlePk(x, 'pg', d.key).replace(/\n {8}/g, '\n    ') + ';').join('\n') }));
    return { items, script: head('pg') + items.map(i => `\n-- ${i.name}: ${i.desc}\n${i.sql}`).join('\n') + '\n' };
  }
  const t = tableNames(prefix, 'mysql');
  const items = FU_TABLE_DDL(t).filter(d => want.has(d.key))
    .map(d => ({ key: d.key as HosxpTableKey, name: d.name.replace(/`/g, ''), label: d.label, desc: TABLE_DESC[d.key as HosxpTableKey], sql: singlePk(d.sql, 'mysql', d.key).replace(/\n {6}/g, '\n    ').replace(/\n {4}\) ENGINE/, '\n) ENGINE') + ';' }));
  return { items, script: head('mysql') + items.map(i => `\n-- ${i.name}: ${i.desc}\n${i.sql}`).join('\n') + '\n' };
}
/** คำสั่งเพิ่มผู้ดูแลคนแรก (ให้ผู้ดูแลฐานข้อมูลรัน) — คำสั่งเดียว ค่าใส่แทน ? แบบ escape แล้ว ใช้ได้ทุกฐาน */
export function hosxpAdminSql(prefix: string, hospcode: string, userKey: string, displayName: string) {
  const t = tableNames(prefix, 'mysql');
  const tpl = `INSERT INTO ${t.admin} (hospcode, user_key, display_name, added_by) VALUES (?, ?, ?, ?)`;
  const vals = [hospcode, userKey, displayName, 'dba'].map(v => "'" + String(v).replace(/'/g, "''") + "'");
  let i = 0;
  return tpl.replace(/\?/g, () => vals[i++]);
}
/** ตรวจว่าตารางในฐาน HOSxP มีครบหรือยัง (คืนชื่อที่ยังไม่มี/ใช้ไม่ได้) */
export async function checkHosxpTables(): Promise<Array<{ key: string; name: string; ok: boolean; error?: string }>> {
  const out = await Promise.all((spaKeys ?? HOSXP_TABLE_KEYS).map(async k => {   // ตรวจทุกตารางพร้อมกัน
    const name = T[k], bare = name.replace(/[`"]/g, '');
    try { await fu.query(`SELECT 1 FROM ${name} LIMIT 1`); return { key: k as string, name: bare, ok: true }; }
    catch (e) { return { key: k as string, name: bare, ok: false, error: errMsg(e) }; }
  }));
  spaMissing = out.filter(x => !x.ok && x.key !== 'admin').map(x => x.name);
  return out;
}

export async function ensureFu(): Promise<{ ready: boolean; error: string }> {
  if (fuReady) return { ready: true, error: '' };
  if (spaKeys) {
    if (Date.now() - spaCheckedAt < 60_000) return { ready: false, error: fuError };   // ตารางยังไม่ครบ: ไม่ตรวจซ้ำถี่ ๆ
    try {
      spaCheckedAt = Date.now();
      await checkHosxpTables();
      fuReady = spaMissing.length === 0;
      fuError = fuReady ? '' : 'ยังไม่มีตารางในฐาน HOSxP: ' + spaMissing.join(', ');
    } catch (e) { fuError = errMsg(e); }
    return { ready: fuReady, error: fuError };
  }
  try {
    if (!serverPrep) throw new Error('ยังไม่ได้เชื่อมต่อฐานบันทึกการติดตาม');
    await serverPrep();
    fuReady = true;
    fuError = '';
  } catch (e) {
    fuError = errMsg(e);
    console.error('[ฐานบันทึกการติดตาม] เชื่อมต่อ/สร้างตารางไม่สำเร็จ:', fuError);
  }
  return { ready: fuReady, error: fuError };
}

/** บันทึกการเข้าถึงข้อมูลผู้ป่วย (PDPA audit trail) — ไม่ทำให้หน้าเว็บล้มถ้าบันทึกไม่ได้ */
/** แจ้งผู้ใช้เมื่อบันทึก log การเข้าถึงไม่สำเร็จ (โหมด SPA ตั้งให้แสดงแถบแจ้งเตือน) */
let logFailHook: ((msg: string) => void) | null = null;
export const onLogFail = (fn: (msg: string) => void) => { logFailHook = fn; };
export async function logAccess(username: string | undefined, action: string, hn: string | null, detail: string | null, ip: string | undefined, hospcode = curHosp()) {
  try {
    // โหมด SPA: ยังไม่มีตาราง log ในฐาน HOSxP → ไม่ส่งคำขอที่รู้ว่าจะล้ม แต่แจ้งผู้ใช้
    if (spaKeys) {
      const st = await ensureFu();
      if (!st.ready) { logFailHook?.('ยังบันทึก log การเข้าถึงข้อมูลไม่ได้ — ' + st.error + ' (ผู้ดูแลสร้างตารางได้ที่หน้า "ตารางที่ต้องใช้")'); return; }
    }
    await fuInsert(T.log, { hospcode: hospcode ?? '', username: username ?? null, action, hn, detail: detail ? detail.slice(0, 255) : null, ip: ip ?? null });
  } catch (e) {
    console.error('[access_log]', errMsg(e));
    logFailHook?.('บันทึก log การเข้าถึงข้อมูลไม่สำเร็จ: ' + errMsg(e));
  }
}
