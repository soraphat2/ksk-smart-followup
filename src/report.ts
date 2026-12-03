/**
 * หน้าหลัก: ดึงนัดครั้งเดียว + visit ของคลินิก แล้วสรุปทุกส่วนในโค้ด (เทียบเท่า index.php เดิม)
 * คืนค่าเป็น view model สำหรับ views/index.ejs หรือข้อมูล CSV
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  CLINICS, ClinicMeta, FU_METHODS, FU_RESULTS, FU_TARGET, HT_CLINIC, HT_DRUGS, HT_ICD, LIST_LIMIT, OTHER_PALETTE, RISK_LABS, RISK_MONTHS,
  RISK_OPS, RISK_VITALS, ROOT, RPST_UNITS, SITE, TH_FULL, TH_MON,
} from './config';
import { ensureFu, fu, hos, hosTis, q, Row, T } from './db';
import { parseParams } from './params';
import { Addr, ApptRow, ApptStatus, apptStatus, isMiss, mooNum, rpstOf } from './appt';
import {
  addDays, addYears, arr, buildQs, chunk, cmpTuple, csvLine, errMsg, nf, pad2, rkFmt, safeJson, str, thDate, todayYmd,
} from './util';

/* ---------- แคชรายการที่เปลี่ยนไม่บ่อย (10 นาที) ---------- */
const TTL = 10 * 60 * 1000;
let clinicCache: { at: number; list: Array<[string, string]> } | null = null;
async function otherClinicList(): Promise<Array<[string, string]>> {
  if (clinicCache && Date.now() - clinicCache.at < TTL) return clinicCache.list;
  const m = new Map<string, string>();
  try {
    for (const r of await q(hosTis, 'SELECT clinic, name FROM clinic ORDER BY clinic')) {
      const code = String(r.clinic ?? '');
      if (code === '') continue;
      const nm = String(r.name ?? '').trim();
      m.set(code, nm !== '' ? nm : code);
    }
  } catch (e) { console.error('[clinic]', errMsg(e)); }
  clinicCache = { at: Date.now(), list: [...m] };
  return clinicCache.list;
}
let labCache: { at: number; list: Array<[string, string]> } | null = null;
async function labItemList(): Promise<Array<[string, string]>> {
  if (labCache && Date.now() - labCache.at < TTL) return labCache.list;
  let list: Array<[string, string]> = [];
  try {
    list = (await q(hosTis, 'SELECT lab_items_code, lab_items_name FROM lab_items ORDER BY lab_items_name LIMIT 4000'))
      .map(r => [String(r.lab_items_code), String(r.lab_items_name ?? '')]);
  } catch (e) { console.error('[lab_items]', errMsg(e)); }
  labCache = { at: Date.now(), list };
  return list;
}
let geoCache: { mtime: number; data: unknown } | null = null;
function tambonGeo(): unknown {
  if (!SITE.area.geojson) return null;
  const f = path.join(ROOT, 'data', path.basename(SITE.area.geojson));   // ไฟล์ต้องอยู่ในโฟลเดอร์ data/
  try {
    const st = fs.statSync(f);
    if (geoCache && geoCache.mtime === st.mtimeMs) return geoCache.data;
    const tg = JSON.parse(fs.readFileSync(f, 'utf8'));
    const data = tg && Array.isArray(tg.features) ? tg : null;
    geoCache = { mtime: st.mtimeMs, data };
    return data;
  } catch { return null; }
}

/* ---------- ชนิดข้อมูล ---------- */
interface RiskHit { t: string; v: number; dt: string }
interface Criterion { label: string; keys: string[]; field: string | null; op: string; a: number; b: number | null }
interface Pt {
  clinic: string; hn: string; name: string;
  n_miss: number; n_early: number; n_late: number; n_no: number;
  first: string; last: string; lv_cln: string | null; lv_any: string | null; fu: number;
  risk?: RiskHit[];
  // สำหรับแสดงผล
  fp?: number; ago?: number;
}
interface PerClinic { n_app: number; hn: Set<string>; noshow: number; pending: number; early: number; late: number; ontime: number }

export type ReportResult =
  | { kind: 'html'; vm: Record<string, unknown> }
  | { kind: 'csv'; filename: string; body: string; action: string };

export async function buildReport(query: Record<string, unknown>, user: { username: string; name: string }, csrf: string): Promise<ReportResult> {
  const P = parseParams(query);
  const { grace, wantEarly, wantLate, wantNo, start, end } = P;
  const fy = P.fy;
  const today = todayYmd();
  const T0 = Date.now();
  const TM: Array<[string, number]> = [];

  /* ---------- รายการคลินิก ---------- */
  const CLN = new Map<string, ClinicMeta>(CLINICS);
  const otherClinics = (await otherClinicList()).filter(([code]) => !CLINICS.has(code));
  otherClinics.forEach(([code, nm], i) => CLN.set(code, [nm.slice(0, 12), nm, 'badge-other', OTHER_PALETTE[i % OTHER_PALETTE.length]]));
  const sel = new Set(P.clinSel);
  let clinics = [...CLN.keys()].filter(c => sel.has(c));
  if (!clinics.length) clinics = [...CLINICS.keys()];
  const meta = (c: string): ClinicMeta => CLN.get(c) ?? [c, c, 'badge-other', '#64748b'];

  const clinicName = new Map<string, string>();
  for (const [c, m] of CLN) clinicName.set(c, m[1]);
  try {
    for (const r of await q(hosTis, 'SELECT clinic, name FROM clinic WHERE clinic IN (?)', [clinics]))
      clinicName.set(String(r.clinic), String(r.name ?? ''));
  } catch { /* ใช้ชื่อ default */ }

  const fuSt = await ensureFu();

  /* ---------- SQL หลัก: นัดทั้งหมด + visit ของคลินิก (สแกนครั้งเดียว แล้วจับคู่ในโค้ด) ---------- */
  const visFrom = addYears(start, -1);
  const SQL_APPT = `SELECT a.clinic, a.hn, a.nextdate, MIN(a.vstdate) AS appdate
FROM oapp a
WHERE a.clinic IN (?) AND a.nextdate BETWEEN ? AND ?
GROUP BY a.hn, a.clinic, a.nextdate`;
  const SQL_VISIT = `SELECT DISTINCT o.hn, cv.clinic, o.vstdate
FROM ovst o JOIN clinic_visit cv ON cv.vn = o.vn
WHERE o.vstdate BETWEEN ? AND CURDATE() AND cv.clinic IN (?)`;
  const inShow = hos.escape(clinics);
  const SQL_BASE = `-- (1) นัด\n${SQL_APPT.replace('IN (?)', `IN (${inShow})`).replace('BETWEEN ? AND ?', ':start AND :end')};\n\n`
    + `-- (2) การมารับบริการของคลินิก\n${SQL_VISIT.replace('BETWEEN ?', 'BETWEEN :visFrom').replace('IN (?)', `IN (${inShow})`)};`;

  let rows: ApptRow[] = (await q(hos, SQL_APPT, [clinics, start, end])).map(r => ({
    clinic: String(r.clinic), hn: String(r.hn), nextdate: String(r.nextdate), appdate: String(r.appdate),
    v_on: null, v_early: null, v_late: null,
  }));
  TM.push(['นัด', Date.now()]);
  const clVis = new Map<string, string[]>();   // "clinic|hn" => [vstdate เรียงน้อยไปมาก]
  if (rows.length) {
    const [vr] = await hos.query({ sql: SQL_VISIT, rowsAsArray: true }, [visFrom, clinics]);
    for (const r of vr as unknown[][]) {
      const k = `${r[1]}|${r[0]}`;
      let a = clVis.get(k);
      if (!a) { a = []; clVis.set(k, a); }
      a.push(String(r[2]));
    }
    for (const a of clVis.values()) a.sort();
  }
  TM.push(['visit คลินิก', Date.now()]);

  for (const r of rows) {
    const lo = addDays(r.nextdate, -grace), hi = addDays(r.nextdate, grace);
    for (const d of clVis.get(`${r.clinic}|${r.hn}`) ?? []) {
      if (d <= r.appdate) continue;
      if (d < lo) r.v_early = d;                          // ครั้งล่าสุดก่อนช่วงตรงนัด
      else if (d <= hi) { if (!r.v_on) r.v_on = d; }
      else { r.v_late = d; break; }                       // ครั้งแรกหลังช่วงตรงนัด
    }
  }
  TM.push(['จับคู่', Date.now()]);

  /* ---------- กรองกลุ่มเสี่ยง (ค่า LAB / สัญญาณชีพล่าสุด) ---------- */
  const rkArr = (k: string) => arr(query[k]) ?? [];
  const gi = rkArr('ri'), gc = rkArr('rc'), go = rkArr('ro'), ga = rkArr('ra'), gb = rkArr('rb');
  const riskMode = str(query.rmode) === 'any' ? 'any' : 'all';
  let criteria: Criterion[] = [];
  gi.forEach((key, i) => {
    const op = go[i] ?? 'ge';
    let a = (ga[i] ?? '').trim().replace(/,/g, '');
    let b = (gb[i] ?? '').trim().replace(/,/g, '');
    const isNum = (s: string) => s !== '' && Number.isFinite(Number(s));
    if (!(op in RISK_OPS) || !isNum(a)) return;
    if (op === 'between') {
      if (!isNum(b)) return;
      if (+a > +b) [a, b] = [b, a];
    }
    let label: string, keys: string[], field: string | null = null;
    if (RISK_LABS[key]) { label = RISK_LABS[key][0]; keys = RISK_LABS[key][2].map(c => 'L:' + c); }
    else if (RISK_VITALS[key]) { label = RISK_VITALS[key][0]; field = RISK_VITALS[key][2]; keys = ['V:' + field]; }
    else if (key === 'LAB') {
      const code = (gc[i] ?? '').replace(/[^0-9A-Za-z_-]/g, '');
      if (code === '') return;
      label = 'LAB ' + code; keys = ['L:' + code];
    } else return;
    criteria.push({ label, keys, field, op, a: +a, b: op === 'between' ? +b : null });
  });
  criteria = criteria.slice(0, 8);
  const rkDesc = (c: Criterion) => `${c.label} ${RISK_OPS[c.op]} ${rkFmt(c.a)}${c.b !== null ? ' – ' + rkFmt(c.b) : ''}`;
  const riskDesc = criteria.map(rkDesc).join(riskMode === 'any' ? '  หรือ  ' : '  และ  ');
  const riskQs: Record<string, unknown> = criteria.length ? { ri: gi, rc: gc, ro: go, ra: ga, rb: gb, rmode: riskMode } : {};
  let riskActive = false, riskErr = '', nBeforeRisk = 0;
  const riskHits = new Map<string, RiskHit[]>();

  if (criteria.length && rows.length) {
    try {
      const missHn = new Set<string>();
      for (const r of rows) if (isMiss(apptStatus(r, grace, today)[0], wantEarly, wantLate, wantNo)) missHn.add(r.hn);
      const allHn = [...missHn];
      nBeforeRisk = allHn.length;

      const codeSet = new Set<string>(), vfSet = new Set<string>();
      for (const c of criteria) {
        for (const k of c.keys) if (k[0] === 'L') codeSet.add(k.slice(2));
        if (c.field) vfSet.add(c.field);
      }
      const codes = [...codeSet], vf = [...vfSet];
      const latest = new Map<string, Map<string, [number, string]>>();
      const put = (hn: string, k: string, v: [number, string]) => {
        let m = latest.get(hn); if (!m) { m = new Map(); latest.set(hn, m); } m.set(k, v);
      };
      for (const part of chunk(allHn, 400)) {
        if (codes.length) {
          const lr = await q(hos, `SELECT lh.hn, lh.order_date AS dt, lo.lab_items_code AS cd, lo.lab_order_result AS res
              FROM lab_head lh JOIN lab_order lo ON lo.lab_order_number = lh.lab_order_number
              WHERE lh.hn IN (?) AND lo.lab_items_code IN (?)
                AND lo.lab_order_result IS NOT NULL AND lo.lab_order_result <> ''
                AND lh.order_date >= DATE_SUB(CURDATE(), INTERVAL ${RISK_MONTHS} MONTH)
              ORDER BY lh.order_date, lh.lab_order_number`, [part, codes]);
          for (const r of lr) {
            const m = /-?\d+(?:\.\d+)?/.exec(String(r.res ?? ''));
            if (m) put(String(r.hn), 'L:' + r.cd, [parseFloat(m[0]), String(r.dt)]);
          }
        }
        if (vf.length) {
          // vf มาจาก RISK_VITALS เท่านั้น จึงต่อเป็นชื่อคอลัมน์ได้อย่างปลอดภัย
          const selCols = vf.map(f => 's.' + f).join(', ');
          const vr = await q(hos, `SELECT o.hn, o.vstdate AS dt, ${selCols}
              FROM ovst o JOIN opdscreen s ON s.vn = o.vn
              WHERE o.hn IN (?) AND o.vstdate >= DATE_SUB(CURDATE(), INTERVAL ${RISK_MONTHS} MONTH)
              ORDER BY o.vstdate, o.vsttime`, [part]);
          for (const r of vr) for (const f of vf) {
            const v = r[f];
            if (v === null || v === undefined || v === '' || !Number.isFinite(Number(v))) continue;
            put(String(r.hn), 'V:' + f, [Number(v), String(r.dt)]);
          }
        }
      }
      const hit = (c: Criterion, v: number) => {
        switch (c.op) {
          case 'ge': return v >= c.a;
          case 'gt': return v > c.a;
          case 'le': return v <= c.a;
          case 'lt': return v < c.a;
          case 'eq': return Math.abs(v - c.a) < 1e-9;
          default: return v >= c.a && v <= (c.b as number);
        }
      };
      for (const hk of allHn) {
        const hits: RiskHit[] = [];
        for (const c of criteria) {
          let best: [number, string] | null = null;
          for (const k of c.keys) {
            const x = latest.get(hk)?.get(k);
            if (x && (best === null || x[1] >= best[1])) best = x;
          }
          if (best && hit(c, best[0])) hits.push({ t: c.label, v: best[0], dt: best[1] });
        }
        if (riskMode === 'any' ? hits.length > 0 : hits.length === criteria.length) riskHits.set(hk, hits);
      }
      rows = rows.filter(r => riskHits.has(r.hn));
      riskActive = true;
    } catch (e) {
      riskErr = 'ดึงค่า LAB/สัญญาณชีพไม่สำเร็จ';
      console.error('[risk]', errMsg(e));
    }
  }
  const nRiskHn = riskHits.size;

  /* ---------- สรุปผล ---------- */
  const perClinic = new Map<string, PerClinic>();
  for (const c of clinics) perClinic.set(c, { n_app: 0, hn: new Set(), noshow: 0, pending: 0, early: 0, late: 0, ontime: 0 });
  const monthly = new Map<string, Map<string, number>>();
  const patientsMap = new Map<string, Pt>();
  const hnMissClinics = new Map<string, Set<string>>();

  for (const r of rows) {
    const c = r.clinic;
    const pc = perClinic.get(c);
    if (!pc) continue;
    pc.n_app++;
    pc.hn.add(r.hn);
    const [stt] = apptStatus(r, grace, today);
    pc[stt as ApptStatus]++;
    if (!isMiss(stt, wantEarly, wantLate, wantNo)) continue;

    const ym = r.nextdate.slice(0, 7);
    let mm = monthly.get(ym); if (!mm) { mm = new Map(); monthly.set(ym, mm); }
    mm.set(c, (mm.get(c) ?? 0) + 1);

    const k = `${c}|${r.hn}`;
    let p = patientsMap.get(k);
    if (!p) {
      p = { clinic: c, hn: r.hn, name: '-', n_miss: 0, n_early: 0, n_late: 0, n_no: 0, first: r.nextdate, last: r.nextdate, lv_cln: null, lv_any: null, fu: 0 };
      patientsMap.set(k, p);
    }
    p.n_miss++;
    if (stt === 'early') p.n_early++;
    if (stt === 'late') p.n_late++;
    if (stt === 'noshow') p.n_no++;
    if (r.nextdate < p.first) p.first = r.nextdate;
    if (r.nextdate > p.last) p.last = r.nextdate;

    let hs = hnMissClinics.get(r.hn); if (!hs) { hs = new Set(); hnMissClinics.set(r.hn, hs); }
    hs.add(c);
  }
  let patients = [...patientsMap.values()];
  const hns = [...hnMissClinics.keys()];

  /* ---------- ชื่อ / ที่อยู่ / เบอร์ (เฉพาะคนที่ขาดนัด) ---------- */
  const names = new Map<string, string>(), addr = new Map<string, Row>(), phone = new Map<string, string>();
  for (const part of chunk(hns, 1000)) {
    const pr = await q(hosTis, `SELECT hn, pname, fname, lname, chwpart, amppart, tmbpart, moopart,
                                       mobile_phone_number, hometel, informtel
                                FROM patient WHERE hn IN (?)`, [part]);
    for (const r of pr) {
      const hn = String(r.hn);
      names.set(hn, `${r.pname ?? ''}${r.fname ?? ''} ${r.lname ?? ''}`.trim());
      addr.set(hn, { chwpart: r.chwpart, amppart: r.amppart, tmbpart: r.tmbpart, moopart: r.moopart });
      let ph = '';   // เบอร์แรกที่ถูกต้อง: มือถือ > บ้าน > ญาติ
      for (const f of ['mobile_phone_number', 'hometel', 'informtel']) {
        const v = String(r[f] ?? '').trim();
        if (/^[0-9-]{9,}$/.test(v)) { ph = v; break; }
      }
      phone.set(hn, ph);
    }
  }
  for (const p of patients) p.name = names.get(p.hn) ?? '-';

  /* ---------- วันที่มารับบริการล่าสุด ---------- */
  const lastAny = new Map<string, string>();
  try {
    for (const part of chunk(hns, 1000)) {
      for (const r of await q(hos, 'SELECT hn, MAX(vstdate) AS d FROM ovst WHERE hn IN (?) AND vstdate >= ? GROUP BY hn', [part, visFrom]))
        lastAny.set(String(r.hn), String(r.d));
    }
  } catch (e) { console.error('[lastAny]', errMsg(e)); }
  TM.push(['มาล่าสุด', Date.now()]);
  for (const p of patients) {
    const vv = clVis.get(`${p.clinic}|${p.hn}`) ?? [];
    p.lv_cln = vv.length ? vv[vv.length - 1] : null;
    p.lv_any = lastAny.get(p.hn) ?? null;
  }
  patients.sort((a, b) => cmpTuple([b.n_miss, a.hn], [a.n_miss, b.hn]));

  /* ---------- การติดตาม ---------- */
  const fuCnt = new Map<string, number>();
  const fuRecs = new Map<string, Row[]>();
  if (fuSt.ready && hns.length) {
    for (const part of chunk(hns, 1000)) {
      for (const r of await q(fu, `SELECT hn, COUNT(*) AS c FROM ${T.followup} WHERE fy = ? AND hn IN (?) GROUP BY hn`, [fy, part]))
        fuCnt.set(String(r.hn), Number(r.c));
      for (const r of await q(fu, `SELECT hn, followup_date, method, result, new_appt_date, staff, note
            FROM ${T.followup} WHERE fy = ? AND hn IN (?)`, [fy, part])) {
        const k = String(r.hn);
        const a = fuRecs.get(k); if (a) a.push(r); else fuRecs.set(k, [r]);
      }
    }
  }
  for (const p of patients) p.fu = fuCnt.get(p.hn) ?? 0;

  const fuHnInfo = new Map<string, { name: string; clinics: Set<string>; n_miss: number }>();
  for (const p of patients) {
    if (!fuRecs.get(p.hn)?.length) continue;
    let inf = fuHnInfo.get(p.hn);
    if (!inf) { inf = { name: p.name, clinics: new Set(), n_miss: 0 }; fuHnInfo.set(p.hn, inf); }
    inf.name = p.name;
    inf.clinics.add(meta(p.clinic)[0]);
    inf.n_miss += p.n_miss;
  }
  const fuLog: Row[] = [];
  const fuByResult = new Map<string, number>(), fuByMethod = new Map<string, number>();
  for (const [k, inf] of fuHnInfo) {
    for (const f of fuRecs.get(k) ?? []) {
      fuLog.push({ hn: k, name: inf.name, clinics: [...inf.clinics].join('/'), n_miss: inf.n_miss, date: f.followup_date,
        method: f.method, result: f.result, new: f.new_appt_date, staff: f.staff, note: f.note });
      fuByResult.set(f.result, (fuByResult.get(f.result) ?? 0) + 1);
      fuByMethod.set(f.method, (fuByMethod.get(f.method) ?? 0) + 1);
    }
  }
  fuLog.sort((a, b) => cmpTuple([b.date, a.hn], [a.date, b.hn]));

  if (str(query.export) === 'fucsv') {
    let body = '﻿' + csvLine(['HN', 'ชื่อ-สกุล', 'คลินิก', 'ขาดนัด (นัด)', 'วันที่ติดตาม', 'ช่องทาง', 'ผลการติดตาม', 'วันนัดใหม่', 'ผู้ติดตาม', 'หมายเหตุ']);
    for (const r of fuLog) body += csvLine([r.hn, r.name, r.clinics, r.n_miss, r.date, r.method, r.result, r.new, r.staff, r.note]);
    return { kind: 'csv', filename: `followed_up_FY${fy}.csv`, body, action: 'export_fucsv' };
  }

  /* ---------- สรุปยอดรายหน่วยบริการ (รพ.สต.) ---------- */
  const rpstRows = new Map<string, { code: string; name: string; tmb: string; hnset: Set<string>; appt: number; fu_none: number; clinic: Record<string, number> }>();
  for (const [code, name, tmb] of RPST_UNITS) rpstRows.set(code, { code, name, tmb, hnset: new Set(), appt: 0, fu_none: 0, clinic: {} });
  const rpstOut = new Set<string>(), rpstUnk = new Set<string>();
  for (const p of patients) {
    const a = addr.get(p.hn);
    const code = a ? rpstOf(a as Addr) : 'UNK';
    if (code === 'OUT') { rpstOut.add(p.hn); continue; }
    const r = rpstRows.get(code);
    if (!r) { rpstUnk.add(p.hn); continue; }
    if (!r.hnset.has(p.hn)) {
      r.hnset.add(p.hn);
      if ((fuCnt.get(p.hn) ?? 0) === 0) r.fu_none++;
    }
    r.appt += p.n_miss;
    const ab = meta(p.clinic)[0];
    r.clinic[ab] = (r.clinic[ab] ?? 0) + 1;
  }
  const ptAgg = new Map<string, { hn: string; name: string; clinics: Set<string>; n_miss: number; last: string; fu: number; phone: string; moo: number | '' }>();
  for (const p of patients) {
    let a = ptAgg.get(p.hn);
    if (!a) {
      const moo = addr.has(p.hn) ? mooNum(addr.get(p.hn)!.moopart) : 0;
      a = { hn: p.hn, name: p.name, clinics: new Set(), n_miss: 0, last: p.last, fu: p.fu, phone: phone.get(p.hn) ?? '', moo: moo || '' };
      ptAgg.set(p.hn, a);
    }
    a.clinics.add(meta(p.clinic)[0]);
    a.n_miss += p.n_miss;
    if (p.last > a.last) a.last = p.last;
  }
  const mkPts = (set: Set<string>) => {
    const o = [...set].filter(k => ptAgg.has(k)).map(k => { const a = ptAgg.get(k)!; return { ...a, clinics: [...a.clinics].join('/') }; });
    o.sort((x, y) => cmpTuple([x.fu, -x.n_miss, x.hn], [y.fu, -y.n_miss, y.hn]));   // ยังไม่ได้ติดตามก่อน
    return o;
  };
  const geo = new Map<string, [number, number]>();
  if (fuSt.ready) {
    try { for (const r of await q(fu, `SELECT code, lat, lng FROM ${T.geo}`)) geo.set(String(r.code), [Number(r.lat), Number(r.lng)]); }
    catch { /* ผู้ใช้ปักหมุดใหม่ได้ */ }
  }
  const rpstMeta = {
    units: [...rpstRows.values()].map(r => ({
      code: r.code, name: r.name, tmb: r.tmb, n_hn: r.hnset.size, appt: r.appt, fu_none: r.fu_none, clinic: r.clinic,
      lat: geo.get(r.code)?.[0] ?? null, lng: geo.get(r.code)?.[1] ?? null, pts: mkPts(r.hnset),
    })),
    outside: rpstOut.size, unknown: rpstUnk.size, canSave: fuSt.ready,
    outsidePts: mkPts(rpstOut), unknownPts: mkPts(rpstUnk), tmbGeo: tambonGeo(),
  };
  const clinicAbbr = clinics.length > 6 ? `${clinics.length} คลินิก` : clinics.map(c => meta(c)[0]).join(' / ');

  /* ---------- ป้ายความเสี่ยงรายคน ---------- */
  if (riskActive) {
    for (const p of patients) p.risk = riskHits.get(p.hn) ?? [];
    patients.sort((x, y) => cmpTuple([-(x.risk!.length), x.fu, -x.n_miss, x.hn], [-(y.risk!.length), y.fu, -y.n_miss, y.hn]));
  }
  const labList = await labItemList();
  const riskJs = {
    labs: Object.entries(RISK_LABS).map(([k, v]) => [k, v[0], v[1]]),
    vitals: Object.entries(RISK_VITALS).map(([k, v]) => [k, v[0], v[1]]),
    ops: RISK_OPS,
    init: gi.map((ri, i) => ({ ri, rc: gc[i] ?? '', ro: go[i] ?? 'ge', ra: ga[i] ?? '', rb: gb[i] ?? '' })),
  };

  /* ---------- CSV ---------- */
  if (str(query.export) === 'csv') {
    let body = '﻿' + csvLine(['คลินิก', 'HN', 'ชื่อ-สกุล', 'มาก่อนนัด', 'มาหลังนัด', 'ไม่มาตามนัด', 'นัดแรกที่ขาด', 'นัดล่าสุดที่ขาด',
      'มารับบริการล่าสุด (คลินิกนี้)', 'มารับบริการล่าสุด (ทุกแผนก)', 'ติดตามแล้ว (ครั้ง)', '% การติดตาม']);
    for (const p of patients) {
      body += csvLine([clinicName.get(p.clinic) ?? p.clinic, p.hn, p.name, p.n_early, p.n_late, p.n_no, p.first, p.last,
        p.lv_cln, p.lv_any, p.fu, Math.round(Math.min(p.fu, FU_TARGET) / FU_TARGET * 100)]);
    }
    return { kind: 'csv', filename: `missed_appt_FY${fy}.csv`, body, action: 'export_csv' };
  }

  /* ---------- KPI ---------- */
  const tot = { n_app: 0, noshow: 0, pending: 0, early: 0, late: 0, ontime: 0 };
  const hnAll = new Set<string>();
  for (const pc of perClinic.values()) {
    for (const k of Object.keys(tot) as Array<keyof typeof tot>) tot[k] += pc[k];
    pc.hn.forEach(h => hnAll.add(h));
  }
  const nMiss = (wantEarly ? tot.early : 0) + (wantLate ? tot.late : 0) + (wantNo ? tot.noshow : 0);
  const nMissHn = hnMissClinics.size;
  const nBoth = [...hnMissClinics.values()].filter(s => s.size >= 2).length;
  const missRate = tot.n_app ? nMiss / tot.n_app * 100 : 0;
  let fuDone = 0, fuPart = 0, fuNone = 0, fuSum = 0;
  for (const hn of hnMissClinics.keys()) {
    const n = fuCnt.get(hn) ?? 0;
    fuSum += Math.min(n, FU_TARGET);
    if (n >= FU_TARGET) fuDone++; else if (n > 0) fuPart++; else fuNone++;
  }
  const fuPct = nMissHn ? fuSum / (FU_TARGET * nMissHn) * 100 : 0;
  const pctOf = (n: number) => (nMissHn ? n / nMissHn * 100 : 0);

  /* ---------- กราฟรายเดือน ---------- */
  const months: string[] = [];
  let [cy, cm] = start.slice(0, 7).split('-').map(Number);
  const lastYm = end.slice(0, 7);
  while (`${cy}-${pad2(cm)}` <= lastYm && months.length < 60) {
    months.push(`${cy}-${pad2(cm)}`);
    if (++cm > 12) { cm = 1; cy++; }
  }
  const labels = months.map(ym => `${TH_MON[ym.slice(5)]} ${String(+ym.slice(0, 4) + 543).slice(2)}`);
  const datasets = clinics.map(c => ({
    label: meta(c)[0], data: months.map(ym => monthly.get(ym)?.get(c) ?? 0), backgroundColor: meta(c)[3], stack: 's',
  }));

  /* ---------- เตรียมข้อมูลแสดงผล ---------- */
  const now = new Date();
  const asOf = `${now.getDate()} ${TH_FULL[now.getMonth() + 1]} ${now.getFullYear() + 543} เวลา ${pad2(now.getHours())}:${pad2(now.getMinutes())} น.`;
  const nowMs = Date.now();
  const shown = patients.slice(0, LIST_LIMIT).map(p => ({
    ...p,
    fp: Math.round(Math.min(p.fu, FU_TARGET) / FU_TARGET * 100),
    ago: p.lv_cln ? Math.floor((nowMs - new Date(p.lv_cln + 'T00:00:00').getTime()) / 86400000) : 0,
  }));
  const tmAll = (Date.now() - T0) / 1000;
  let prev = T0;
  const tmTip = TM.map(([k, t]) => { const s = `${k} ${nf((t - prev) / 1000, 2)} วิ`; prev = t; return s; });
  tmTip.push(`อื่น ๆ ${nf((Date.now() - prev) / 1000, 2)} วิ`);

  const baseQs = { fy, clinic: clinics, m: 1, early: +wantEarly, late: +wantLate, noshow: +wantNo, grace, d1: P.d1, d2: P.d2 };
  const RISK_KEYS = new Set(['ri', 'rc', 'ro', 'ra', 'rb', 'rmode']);
  const clearRiskQs = Object.fromEntries(Object.entries(query).filter(([k]) => !RISK_KEYS.has(k)));

  const boot = {
    csrf,
    chart: { labels, datasets },
    donut: { total: tot.n_app, data: [tot.ontime, tot.early, tot.late, tot.noshow, tot.pending] },
    FU: { target: FU_TARGET, fy, ready: fuSt.ready, methods: FU_METHODS, results: FU_RESULTS },
    RPM: rpstMeta,
    RK: riskJs,
    htAbbr: HT_CLINIC ? meta(HT_CLINIC)[0] : '',
    htIcd: HT_ICD, htDrugs: [...new Set(Object.values(HT_DRUGS))],
    labs: Object.entries(RISK_LABS).map(([k, v]) => [k, v[0], v[1]]),
    area: { label: SITE.area.label, center: SITE.area.center, zoom: SITE.area.zoom },
  };

  const vm = {
    user, csrf, P, fy, grace, start, end, clinics, meta, clinicName,
    mainClinics: [...CLINICS], otherClinics, nOtherSel: clinics.filter(c => !CLINICS.has(c)).length,
    riskMode, RISK_MONTHS, labList, riskErr, riskActive, riskDesc, nRiskHn, nBeforeRisk,
    csvHref: '?' + buildQs({ ...baseQs, export: 'csv', ...riskQs }),
    fuCsvHref: '?' + buildQs({ ...baseQs, export: 'fucsv' }),
    clearRiskHref: '?' + buildQs(clearRiskQs),
    tot, hnAllCount: hnAll.size, nMiss, missRate, nMissHn, nBoth,
    fuReady: fuSt.ready, FU_TARGET, fuPct, fuSum, fuDone, fuPart, fuNone, pctOf,
    legend: [['ตรงนัด', tot.ontime, '#1fa971'], ['มาก่อน', tot.early, '#3b82f6'], ['มาหลัง', tot.late, '#f59a3c'],
      ['ไม่มาตามนัด', tot.noshow, '#e5484d'], ['ยังไม่ถึงกำหนด', tot.pending, '#c3c9d3']] as Array<[string, number, string]>,
    perClinic: [...perClinic].map(([c, pc]) => ({ c, pc, nHn: pc.hn.size })),
    patients: shown, patientsCount: patients.length, LIST_LIMIT, visFrom,
    SITE, hasArea: RPST_UNITS.length > 0,
    asOf, tmAll, tmTip: tmTip.join(' · '), hasLogo: fs.existsSync(path.join(ROOT, 'public', 'logo.png')),
    clinicAbbr, fuHnCount: fuHnInfo.size, fuLog, fuByResult: [...fuByResult], fuByMethod: [...fuByMethod], FU_RESULTS,
    SQL_BASE, bootJson: safeJson(boot),
    nf, thDate, rkFmt,
  };
  return { kind: 'html', vm };
}
