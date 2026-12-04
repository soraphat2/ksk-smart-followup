/**
 * ตรวจการเชื่อมต่อ BMS Session API ด้วย session จริงของโรงพยาบาล
 *   npm run check-bms
 * แล้ววาง bms-session-id (ไม่ต้องใส่ในคำสั่ง เพื่อไม่ให้ค้างใน history)
 * แสดง: ผู้ใช้, รหัสสถานพยาบาล, ชนิดฐานข้อมูลจริง, ตารางที่อ่านได้, เวลาที่ใช้ของ query หลัก
 * ไม่แสดง Bearer token และไม่แสดงข้อมูลผู้ป่วย (นับจำนวนแถวเท่านั้น)
 */
import '../tz';
import readline from 'node:readline';
import { setupBmsConf } from '../config';
import { openSession } from '../bms';
import { bmsSrc } from '../hossrc';
import { APPT_SQL, VISIT_SQL } from '../appt';
import { addDays, errMsg, todayYmd } from '../util';

const TABLES = ['oapp', 'ovst', 'clinic_visit', 'clinic', 'patient', 'opdscreen', 'lab_head', 'lab_order', 'lab_items',
  'ovstdiag', 'opitemrece', 'drugitems', 'thaiaddress', 'patient_line_token', 'patient_relation_address'];   // opdconfig อยู่ในรายการต้องห้ามของ API

async function main() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const sid = (await new Promise<string>(r => rl.question('bms-session-id: ', r))).trim();
  rl.close();
  const conf = { ...setupBmsConf(), hospitalCode: '' };
  const s = await openSession(sid, conf);
  console.log(`\n✓ PasteJSON: ${s.name} (${s.position || '-'}) · รหัสสถานพยาบาล ${s.hospcode || '-'}`);
  console.log(`  bms_url: ${new URL(s.url).host} · รายงานว่าเป็น ${s.dbType || '-'} · ตรวจจริง: ${s.dialect === 'pg' ? 'PostgreSQL' : 'MySQL/MariaDB'} ${s.version}`);
  console.log(`  session หมดอายุ: ${new Date(s.exp).toLocaleString('th-TH')}\n`);
  const src = bmsSrc(s);
  for (const t of TABLES) {
    try { await src.q(`SELECT 1 AS x FROM ${t} LIMIT 1`); console.log(`  ✓ ${t}`); }
    catch (e) { console.log(`  ✗ ${t} — ${errMsg(e)}`); }
  }
  const clinics = (await src.q('SELECT clinic FROM clinic ORDER BY clinic LIMIT 3')).map(r => String(r.clinic));
  if (clinics.length) {
    const today = todayYmd(), from = addDays(today, -90);
    let t0 = Date.now();
    const a = await src.q(APPT_SQL(), [clinics, from, today]);
    console.log(`\n  นัด 90 วันล่าสุด (คลินิก ${clinics.join(', ')}): ${a.length} แถว · ${Date.now() - t0} ms`);
    t0 = Date.now();
    const v = await src.q(VISIT_SQL(), [addDays(from, -365), today, clinics]);
    console.log(`  การมาคลินิก 15 เดือน: ${v.length} แถว · ${Date.now() - t0} ms`);
  }
  console.log('\nเสร็จสิ้น');
}
main().catch(e => { console.error('✗', errMsg(e)); process.exit(1); });
