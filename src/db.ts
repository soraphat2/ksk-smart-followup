/**
 * การเชื่อมต่อฐานข้อมูล
 *  - hos     : HOSxP (utf8mb4) — ใช้กับข้อมูลตัวเลข/วันที่
 *  - hosTis  : HOSxP แบบ tis620 — ตาราง patient / clinic / drugitems / lab_items เก็บภาษาไทยเป็น TIS-620
 *              (เทียบเท่า SET NAMES tis620 + iconv ใน PHP เดิม)
 *  - fu      : ฐานข้อมูลบันทึกการติดตาม (ฐานแยก หรือตาราง ksk_fu_* ในฐาน hos)
 * ทุก query ใช้ placeholder (?) — ห้ามต่อสตริงค่าจากผู้ใช้เข้า SQL
 */
import mysql, { Pool, PoolOptions } from 'mysql2/promise';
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

export let hos: Pool;
export let hosTis: Pool;
export let fu: Pool;
export let T = { followup: '', geo: '', users: '', log: '', site: '' };
export const tableNames = (prefix: string) => ({
  followup: '`' + prefix + 'missed_appt_followup`',
  geo: '`' + prefix + 'rpst_geo`',
  users: '`' + prefix + 'app_users`',
  log: '`' + prefix + 'access_log`',
  site: '`' + prefix + 'site_config`',
});

/** สร้างการเชื่อมต่อตามค่าตั้งปัจจุบัน (เรียกหลัง loadConfig/applyConfig) */
export async function initDb() {
  const old = [hos, hosTis, fu].filter(Boolean);
  hos = makePool(cfg.hos, 'utf8', 10);
  hosTis = makePool(cfg.hos, 'tis620', 5);
  fu = makePool(cfg.fu, 'utf8', 5);
  T = tableNames(fuCfg.prefix);
  fuReady = false; fuError = '';
  await Promise.all(old.map(p => p.end().catch(() => undefined)));
}

export type Row = Record<string, any>;
export async function q<T = Row>(pool: Pool, sql: string, params: unknown[] = []): Promise<T[]> {
  const [rows] = await pool.query(sql, params);
  return rows as T[];
}

/* ---------- ตารางของฐานข้อมูลการติดตาม ---------- */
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
];

/**
 * ตารางจากเวอร์ชันก่อน (โรงพยาบาลเดียว) ยังไม่มีคอลัมน์ hospcode → เพิ่มคอลัมน์
 * และกำหนดข้อมูลเดิมให้เป็นของโรงพยาบาล legacyHosp (รหัสของค่ากลาง)
 */
async function addHospcode(pool: Pool, table: string, legacyHosp: string, after: string, extra: string[] = []) {
  try { await pool.query(`ALTER TABLE ${table} ADD COLUMN hospcode VARCHAR(10) NOT NULL DEFAULT '' AFTER ${after}`); }
  catch (e: any) { if (e?.errno === 1060) return; throw e; }   // 1060 = มีคอลัมน์อยู่แล้ว
  if (legacyHosp) await pool.query(`UPDATE ${table} SET hospcode = ? WHERE hospcode = ''`, [legacyHosp]);
  for (const sql of extra) await pool.query(sql);
}

/** สร้างตาราง (ถ้ายังไม่มี) + เพิ่มคอลัมน์ created_by ให้ตารางจากเวอร์ชัน PHP เดิม */
export async function createFuTables(pool: Pool, prefix: string, legacyHosp = ''): Promise<Array<{ table: string; label: string; ok: boolean; error?: string }>> {
  const t = tableNames(prefix);
  const out: Array<{ table: string; label: string; ok: boolean; error?: string }> = [];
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
export async function checkFuTables(pool: Pool, prefix: string) {
  const t = tableNames(prefix);
  for (const name of Object.values(t)) await pool.query(`SELECT 1 FROM ${name} LIMIT 1`);
  await pool.query(`SELECT created_by, hospcode FROM ${t.followup} LIMIT 1`);
  await pool.query(`SELECT hospcode FROM ${t.geo} LIMIT 1`);
  await pool.query(`SELECT hospcode FROM ${t.log} LIMIT 1`);
}

let fuReady = false;
let fuError = '';
export async function ensureFu(): Promise<{ ready: boolean; error: string }> {
  if (fuReady) return { ready: true, error: '' };
  try {
    if (fuCfg.autoCreate) {
      const r = await createFuTables(fu, fuCfg.prefix, DEFAULT_CTX.hospcode);
      const bad = r.find(x => !x.ok);
      if (bad) throw new Error(`${bad.table}: ${bad.error}`);
    } else {
      await checkFuTables(fu, fuCfg.prefix);
    }
    fuReady = true;
    fuError = '';
  } catch (e) {
    fuError = errMsg(e);
    console.error('[ฐานบันทึกการติดตาม] เชื่อมต่อ/สร้างตารางไม่สำเร็จ:', fuError);
  }
  return { ready: fuReady, error: fuError };
}

/** บันทึกการเข้าถึงข้อมูลผู้ป่วย (PDPA audit trail) — ไม่ทำให้หน้าเว็บล้มถ้าบันทึกไม่ได้ */
export async function logAccess(username: string | undefined, action: string, hn: string | null, detail: string | null, ip: string | undefined, hospcode = curHosp()) {
  try {
    await fu.query(`INSERT INTO ${T.log} (hospcode, username, action, hn, detail, ip) VALUES (?, ?, ?, ?, ?, ?)`,
      [hospcode ?? '', username ?? null, action, hn, detail ? detail.slice(0, 255) : null, ip ?? null]);
  } catch (e) {
    console.error('[access_log]', errMsg(e));
  }
}
