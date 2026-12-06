/**
 * ฐานบันทึกการติดตามโหมด SPA = ตาราง ksk_* ในฐาน HOSxP เอง ผ่าน BMS API ด้วย session ของผู้ใช้
 *  - อ่าน: /api/sql (SELECT)
 *  - เขียน: /api/rest/{table} (POST เพิ่ม · PUT /{pk} แก้ · DELETE /{pk} ลบ) — /api/sql อ่านได้อย่างเดียว
 */
import { BmsSession, bmsRest, bmsSql, toNamed } from '../src/bms';
import { HOSXP_PK, type FuDb, type FuWriter, type HosxpTableKey } from '../src/db';

const SUFFIX: Record<string, HosxpTableKey> = {
  missed_appt_followup: 'followup', rpst_geo: 'geo', access_log: 'log', site_config: 'site', site_admin: 'admin',
};
const bare = (t: string) => t.replace(/[`"]/g, '');
function pkOf(table: string): string {
  const name = bare(table);
  const k = Object.entries(SUFFIX).find(([sfx]) => name.endsWith(sfx));
  if (!k) throw new Error('ไม่รู้จักตาราง ' + name);
  return HOSXP_PK[k[1]];
}
/** เวลาไทยรูปแบบ 'YYYY-MM-DD HH:MM:SS' สำหรับคอลัมน์ updated_at ตอนแก้แถว */
const nowTh = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 19).replace('T', ' ');

export function bmsFuDb(s: BmsSession): FuDb {
  const query = async (sql: string, params: unknown[] = []): Promise<[any, any]> => {
    const n = toNamed(sql, params);
    return [await bmsSql(s, n.sql, n.params), []];
  };
  /** หาคีย์หลักของแถวตามเงื่อนไข (อ่านด้วย /api/sql) */
  const findPks = async (table: string, where: Record<string, unknown>, limit = 500) => {
    const pk = pkOf(table), cols = Object.keys(where);
    const [rows] = await query(`SELECT ${pk} AS pk FROM ${table} WHERE ${cols.map(c => `${c} = ?`).join(' AND ')} LIMIT ${limit}`, cols.map(c => where[c]));
    return (rows as Array<{ pk: unknown }>).map(r => r.pk).filter(v => v !== null && v !== undefined) as Array<string | number>;
  };
  const writer: FuWriter = {
    async insert(table, row) { await bmsRest(s, 'POST', bare(table), null, row); },
    async upsert(table, row, keys, update, touch) {
      const where = Object.fromEntries(keys.map(k => [k, row[k]]));
      const [pk] = await findPks(table, where, 1);
      if (pk === undefined) { await bmsRest(s, 'POST', bare(table), null, row); return; }
      const set: Record<string, unknown> = Object.fromEntries(update.map(c => [c, row[c] ?? null]));
      if (touch) set[touch] = nowTh();
      await bmsRest(s, 'PUT', bare(table), pk, set);
    },
    async remove(table, where) {
      for (const pk of await findPks(table, where)) await bmsRest(s, 'DELETE', bare(table), pk, null);
    },
  };
  return { kind: s.dialect === 'pg' ? 'pg' : 'mysql', query, end: async () => undefined, writer };
}
