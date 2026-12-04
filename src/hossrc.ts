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
}

export function mysqlSrc(): HosSrc {
  return { kind: 'mysql', dialect: 'mysql', q: (sql, params = [], tis = false) => mq(tis ? hosTis : hos, sql, params) };
}

export function bmsSrc(s: BmsSession): HosSrc {
  return {
    kind: 'bms',
    dialect: s.dialect,
    q: async (sql, params = []) => {
      if (Date.now() > s.exp) throw new BmsExpired('session ของ HOSxP หมดอายุ — กรุณาเปิดระบบใหม่จาก HOSxP');
      const n = toNamed(sql, params);
      return bmsSql(s, n.sql, n.params);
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
