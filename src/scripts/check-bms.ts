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
import { bmsSql, normDate, openSession } from '../bms';
import { bmsSrc } from '../hossrc';
import { fetchAppts, VISIT_SQL } from '../appt';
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
  // รูปแบบวันที่ที่ API ส่งมา (แสดงเฉพาะรูปแบบ ตัวเลขเป็น 9 — ไม่แสดงข้อมูลจริง)
  const shape = (v: unknown) => (v === null || v === undefined ? String(v) : `${typeof v} "${String(v).replace(/\d/g, '9')}"`);
  for (const [label, sql] of [['oapp', 'SELECT vstdate, nextdate, MIN(vstdate) AS mn FROM oapp WHERE nextdate IS NOT NULL GROUP BY vstdate, nextdate LIMIT 1'],
    ['ovst', 'SELECT vstdate, vsttime FROM ovst ORDER BY vn DESC LIMIT 1']] as const) {
    try {
      const r = (await bmsSql(s, sql, {}, conf, true))[0] ?? {};
      console.log(`\n  รูปแบบวันที่ ${label}: ` + Object.entries(r).map(([k, v]) => `${k}=${shape(v)}${typeof v === 'string' && normDate(v) !== v ? ' → แปลงเป็นเวลาไทย' : ''}`).join(' · '));
    } catch (e) { console.log(`  รูปแบบวันที่ ${label}: อ่านไม่ได้ — ${errMsg(e)}`); }
  }
  const clinics = (await src.q('SELECT clinic FROM clinic ORDER BY clinic LIMIT 3')).map(r => String(r.clinic));
  if (clinics.length) {
    const today = todayYmd(), from = addDays(today, -90);
    let t0 = Date.now();
    const a = await fetchAppts(src, [clinics, from, today]);
    console.log(`\n  นัด 90 วันล่าสุด (คลินิก ${clinics.join(', ')}): ${a.length} แถว · ${Date.now() - t0} ms`);
    // ตรวจว่า API ตัดผลลัพธ์หรือไม่: ดึงแบบเดิม (ไม่แบ่งหน้า) เทียบกับ COUNT(*) และแบบแบ่งหน้า
    const vp = [addDays(from, -365), today, clinics];
    t0 = Date.now();
    const one = await src.q(VISIT_SQL(), vp);
    const t1 = Date.now() - t0;
    const cnt = Number(Object.values((await src.q(`SELECT COUNT(*) AS n FROM (${VISIT_SQL()}) t`, vp))[0] ?? {})[0] ?? 0);
    t0 = Date.now();
    const all = await src.qAll(VISIT_SQL(), vp, 'o.vstdate, o.hn, cv.clinic');
    console.log(`  การมาคลินิก 15 เดือน: COUNT = ${cnt} แถว · ดึงครั้งเดียวได้ ${one.length} แถว (${t1} ms) · แบ่งหน้าได้ ${all.length} แถว (${Date.now() - t0} ms)`);
    if (one.length < cnt) console.log(`  ⚠ API ตัดผลลัพธ์ที่ ${one.length} แถว — ระบบใช้การแบ่งหน้าแล้ว${all.length < cnt ? ' แต่ยังได้ไม่ครบ: ตั้ง BMS_PAGE_SIZE ให้น้อยกว่า ' + one.length : ''}`);
  }
  console.log('\nเสร็จสิ้น');
}
main().catch(e => { console.error('✗', errMsg(e)); process.exit(1); });
