/**
 * แหล่งข้อมูล HOSxP แบบเดียวกันทั้ง 2 โหมด
 *  - mysql : ต่อฐาน HOSxP ตรง (pool utf8 + pool tis620 สำหรับตารางภาษาไทย)
 *  - bms   : ผ่าน BMS Session API ของผู้ใช้ที่เปิดระบบจาก HOSxP
 *
 * SQL ที่ส่งผ่าน q() ต้องเขียนแบบกลาง (ใช้ได้ทั้ง MySQL/MariaDB และ PostgreSQL):
 *  - ใช้ ? เป็น placeholder (array = IN (?)) — ไม่ใช้ backtick, ไม่ใช้ฟังก์ชันวันที่ของฐาน (คำนวณวันที่ในโค้ดแล้วส่งเป็นพารามิเตอร์)
 *  - alias ตัวพิมพ์เล็กเสมอ (PostgreSQL แปลงเป็นตัวเล็ก)
 */
import { Request } from 'express';
import { bmsCfg, cfg, hosMysqlReady } from './config';
import { BmsExpired, BmsSession, bmsSql, Dialect, toNamed } from './bms';
import { hos, hosTis, q as mq, Row } from './db';

export interface HosSrc {
  kind: 'mysql' | 'bms';
  dialect: Dialect;
  /** tis = ตารางที่เก็บภาษาไทยแบบ TIS-620 (patient, clinic, drugitems, lab_items ...) — มีผลเฉพาะโหมด mysql */
  q(sql: string, params?: unknown[], tis?: boolean): Promise<Row[]>;
  /**
   * query ที่อาจได้หลายพันแถว: sql ต้องไม่มี ORDER BY / LIMIT — order ต้องเรียงแถวได้แน่นอน (ไม่ซ้ำ)
   * โหมด bms ดึงเป็นหน้า ๆ (LIMIT/OFFSET) เพราะ /api/sql อาจตัดผลที่ใหญ่เกินไป และมี timeout 60 วินาทีต่อคำขอ
   */
  qAll(sql: string, params: unknown[], order: string, tis?: boolean): Promise<Row[]>;
}

/** จำนวนแถวต่อหน้าของโหมด bms (BMS_PAGE_SIZE) */
export const pageSize = () => Math.min(Math.max(Number(process.env.BMS_PAGE_SIZE) || 2000, 100), 20000);

export function mysqlSrc(): HosSrc {
  const q = (sql: string, params: unknown[] = [], tis = false) => mq(tis ? hosTis : hos, sql, params);
  return { kind: 'mysql', dialect: 'mysql', q, qAll: (sql, params, order, tis) => q(`${sql}\nORDER BY ${order}`, params, tis) };
}

/** จำนวนหน้าที่ดึงพร้อมกันต่อคำสั่ง (BMS_PAGE_PAR) และจำนวนคำขอ BMS API พร้อมกันสูงสุดต่อ session (BMS_MAX_INFLIGHT) */
const pagePar = () => Math.min(Math.max(Number(process.env.BMS_PAGE_PAR) || 4, 1), 8);
const maxInflight = () => Math.min(Math.max(Number(process.env.BMS_MAX_INFLIGHT) || 6, 1), 16);

export function bmsSrc(s: BmsSession): HosSrc {
  // จำกัดคำขอพร้อมกัน ไม่ให้ยิง BMS API ถี่เกินไป (คำขอที่เกินรอคิว)
  let inflight = 0;
  const waiting: Array<() => void> = [];
  const slot = async <T>(fn: () => Promise<T>): Promise<T> => {
    if (inflight >= maxInflight()) await new Promise<void>(ok => waiting.push(ok));
    inflight++;
    try { return await fn(); } finally { inflight--; waiting.shift()?.(); }
  };
  const q = async (sql: string, params: unknown[] = []) => {
    if (Date.now() > s.exp) throw new BmsExpired('session ของ HOSxP หมดอายุ — กรุณาเปิดระบบใหม่จาก HOSxP');
    const n = toNamed(sql, params);
    return slot(() => bmsSql(s, n.sql, n.params));
  };
  return {
    kind: 'bms',
    dialect: s.dialect,
    q,
    /**
     * ดึงทุกแถวแบบแบ่งหน้า (BMS API ตัดผลลัพธ์ที่ใหญ่เกิน)
     * หน้าแรกก่อน — ถ้าเต็มหน้า ดึงหน้าถัดไปทีละชุด (BMS_PAGE_PAR หน้าพร้อมกัน) จนเจอหน้าที่ไม่เต็ม
     */
    qAll: async (sql, params, order) => {
      const size = pageSize(), par = pagePar(), MAX = 500;
      const page = (i: number) => q(`${sql}\nORDER BY ${order}\nLIMIT ${size} OFFSET ${i * size}`, params);
      const out: Row[] = await page(0);
      if (out.length < size) return out;
      for (let next = 1; next < MAX; next += par) {
        const batch = await Promise.all(Array.from({ length: Math.min(par, MAX - next) }, (_, k) => page(next + k)));
        for (const rows of batch) {
          out.push(...rows);
          if (rows.length < size) return out;   // หน้าที่เหลือในชุดนี้ว่างอยู่แล้ว
        }
      }
      throw new Error(`ข้อมูลมากเกินไป (เกิน ${MAX * size} แถว) — กรุณาเลือกช่วงวันที่ให้สั้นลง`);
    },
  };
}

/** ผู้ใช้ที่ไม่ได้เปิดจาก HOSxP (บัญชีสำรอง) ในโหมด bms และไม่มี MySQL สำรอง */
export class NeedBmsSession extends Error {}

/** เลือกแหล่งข้อมูลของคำขอนี้ */
export function srcFor(req: Request): HosSrc {
  const b = req.session.bms;
  if (bmsCfg.enabled) {
    if (b) return bmsSrc(b);
    if (hosMysqlReady) return mysqlSrc();
    throw new NeedBmsSession('บัญชีนี้อ่านข้อมูล HOSxP ไม่ได้ — กรุณาเปิดระบบจากเมนูใน HOSxP หรือวาง bms-session-id ที่หน้าเข้าสู่ระบบ');
  }
  if (!cfg.hos.host) throw new NeedBmsSession('ยังไม่ได้ตั้งค่าการเชื่อมต่อ HOSxP');
  return mysqlSrc();
}

/** escape สำหรับแสดง SQL ตัวอย่างบนหน้าจอเท่านั้น (ไม่ใช้รันจริง) */
export const showList = (a: string[]) => a.map(x => `'${String(x).replace(/'/g, "''")}'`).join(', ');
