/** พิมพ์/เขียนไฟล์ SQL สร้างตารางของระบบในฐาน HOSxP (โหมด SPA) → sql/hosxp_tables_mysql.sql, sql/hosxp_tables_postgresql.sql */
import fs from 'node:fs';
import path from 'node:path';
import { hosxpTableDdl } from '../db';

const prefix = process.env.FU_TABLE_PREFIX ?? 'ksk_';
const dir = path.resolve(__dirname, '../../sql');
for (const [kind, file] of [['mysql', 'hosxp_tables_mysql.sql'], ['pg', 'hosxp_tables_postgresql.sql']] as const) {
  fs.writeFileSync(path.join(dir, file), hosxpTableDdl(kind, prefix).script, 'utf8');
  console.log('เขียน sql/' + file);
}
