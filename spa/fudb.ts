/** ฐานบันทึกการติดตามโหมด SPA = ตารางในฐาน HOSxP เอง อ่าน/เขียนผ่าน BMS API (/api/sql) ด้วย session ของผู้ใช้ */
import { BmsSession, bmsSql, toNamed } from '../src/bms';
import type { FuDb } from '../src/db';

export function bmsFuDb(s: BmsSession): FuDb {
  return {
    kind: s.dialect === 'pg' ? 'pg' : 'mysql',
    async query(sql: string, params: unknown[] = []) {
      const n = toNamed(sql, params);
      const rows = await bmsSql(s, n.sql, n.params);
      return [rows, []];
    },
    end: async () => undefined,
  };
}
