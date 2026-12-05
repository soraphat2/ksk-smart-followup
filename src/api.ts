/* API: รายละเอียดผู้ป่วย (popup), บันทึก/ลบการติดตาม, บันทึกพิกัดหมุด รพ.สต. */
import { Router, Request, Response } from 'express';
import { curHosp, sc } from './config';
import { ensureFu, fu, logAccess, q, Row, T, upsertSql } from './db';
import { NeedBmsSession, srcFor } from './hossrc';
import { BmsError, BmsExpired } from './bms';
import { parseParams } from './params';
import { apptStatus, fetchAppts, matchVisits, VISIT_SQL, visitMap } from './appt';
import { denyJson, isAdmin } from './roles';
import { ageYears, errMsg, str, todayYmd, toInt, validDate } from './util';

export const api = Router();

class BadRequest extends Error {}
const HN_RE = /^[0-9A-Za-z-]{1,20}$/;
function needHn(v: unknown): string {
  const hn = str(v).trim();
  if (!HN_RE.test(hn)) throw new BadRequest('HN ไม่ถูกต้อง');
  return hn;
}
const ip = (req: Request) => req.ip;
function fail(req: Request, res: Response, e: unknown, where: string) {
  if (e instanceof BadRequest) return res.status(400).json({ error: e.message });
  if (e instanceof BmsExpired) {   // session ของ HOSxP หมด → ออกจากระบบ ให้เปิดใหม่จาก HOSxP
    void logAccess(req.session.user?.username, 'bms_expired', null, where, req.ip);
    return req.session.destroy(() => res.status(401).json({ error: e.message, login: true }));
  }
  if (e instanceof NeedBmsSession) return res.status(409).json({ error: e.message });
  if (e instanceof BmsError) { console.error(`[${where}]`, e.message); return res.status(502).json({ error: 'อ่านข้อมูลผ่าน BMS API ไม่สำเร็จ: ' + e.message }); }
  console.error(`[${where}]`, errMsg(e));
  return res.status(500).json({ error: 'เกิดข้อผิดพลาดที่เซิร์ฟเวอร์ (ดูรายละเอียดใน log)' });
}

async function fuList(hn: string, fy: number) {
  return q(fu, `SELECT id, followup_date, method, result, new_appt_date, staff, note, created_by, created_at
      FROM ${T.followup} WHERE hospcode = ? AND hn = ? AND fy = ? ORDER BY followup_date DESC, id DESC`, [curHosp(), hn, fy]);
}

/* ---------- รายละเอียดผู้ป่วยรายคน ---------- */
/* ส่ง HN ใน body ของ POST (ไม่อยู่ใน URL → ไม่ติดใน log ของ proxy/เซิร์ฟเวอร์ และประวัติเบราว์เซอร์) */
api.post('/detail', async (req, res) => {
  try {
    const { HT_CLINIC, HT_DRUGS, HT_ICD, RISK_LABS } = sc();
    const b = (req.body ?? {}) as Record<string, unknown>;
    const hn = needHn(b.hn);
    const P = parseParams(b);
    const { grace, start, end, fy } = P;
    const user = req.session.user!;
    await logAccess(user.username, 'view_patient', hn, `fy=${fy}`, ip(req));

    const src = srcFor(req);
    const fuSt = await ensureFu();
    const out: Record<string, unknown> = { hn, vital: null, labs: {}, contact: null, ht: null };
    out.followups = fuSt.ready ? await fuList(hn, fy) : [];
    out.fu_ready = fuSt.ready;

    // ตรวจเงื่อนไขคลินิกความดัน (ตั้งใน site.json → htCheck): คนที่มาก่อนนัด ต้องมีรหัสวินิจฉัยที่กำหนด (หลัก/ร่วม) + ได้รับยาที่กำหนดอย่างน้อย 1 ตัว
    if (str(b.ht) === '1' && HT_CLINIC && Object.keys(HT_DRUGS).length) {
      const today = todayYmd();
      const ar = (await fetchAppts(src, [[HT_CLINIC], start, end, hn], true)).sort((x, y) => (x.nextdate < y.nextdate ? -1 : x.nextdate > y.nextdate ? 1 : 0));
      const minApp = ar.reduce((m, r) => (r.appdate < m ? r.appdate : m), start);
      if (ar.length) matchVisits(ar, visitMap(await src.q(VISIT_SQL(true), [minApp, today, [HT_CLINIC], hn])), grace);
      const early: Array<{ nextdate: string; nv: string; days: number }> = [];
      for (const row of ar) {
        const [st, days, nv] = apptStatus(row, grace, today);
        if (st === 'early' && nv) early.push({ nextdate: row.nextdate, nv, days });
      }
      const appts: unknown[] = [];
      let nPass = 0;
      if (early.length) {
        const dates = [...new Set(early.map(e => e.nv))];
        const vrows = (await src.q(`SELECT o.vn, o.vstdate,
              (SELECT COUNT(*) FROM clinic_visit cv WHERE cv.vn = o.vn AND cv.clinic = ?) AS ht
            FROM ovst o WHERE o.hn = ? AND o.vstdate IN (?) ORDER BY o.vstdate, o.vn`, [HT_CLINIC, hn, dates])).map((v): Row => ({ ...v, vstdate: String(v.vstdate).slice(0, 10) }));
        const vns = vrows.map(v => String(v.vn));
        const dx = new Map<string, Array<{ icd: string; type: number }>>();
        const dr = new Map<string, Map<string, string>>();
        if (vns.length) {
          for (const r of await src.q('SELECT vn, icd10, diagtype FROM ovstdiag WHERE vn IN (?)', [vns])) {
            const k = String(r.vn);
            const a = dx.get(k) ?? []; a.push({ icd: String(r.icd10 ?? '').trim().toUpperCase(), type: Number(r.diagtype) }); dx.set(k, a);
          }
          for (const r of await src.q(`SELECT op.vn, op.icode, di.name FROM opitemrece op
                LEFT JOIN drugitems di ON di.icode = op.icode
                WHERE op.vn IN (?) AND op.icode IN (?)`, [vns, Object.keys(HT_DRUGS)], true)) {
            const k = String(r.vn);
            const m = dr.get(k) ?? new Map(); m.set(String(r.icode), String(r.name ?? '')); dr.set(k, m);
          }
        }
        for (const e of early) {
          const vl: unknown[] = [];
          let apass = false;
          for (const v of vrows) {
            if (String(v.vstdate) !== e.nv) continue;
            const k = String(v.vn);
            let isMain = false, isAny = false;
            const others = new Set<string>();
            for (const d of dx.get(k) ?? []) {
              if (d.icd === HT_ICD) { isAny = true; if (d.type === 1) isMain = true; }
              else if (d.icd !== '') others.add(d.icd);
            }
            const i10 = isMain ? 'หลัก' : isAny ? 'ร่วม' : null;
            const drugs = [...(dr.get(k) ?? new Map<string, string>())].map(([code, nm]) => ({ grp: HT_DRUGS[code] ?? code, name: nm }));
            const isHt = Number(v.ht) > 0;
            const why: string[] = [];
            if (!isHt) why.push('ไม่ใช่ visit คลินิกความดัน');
            if (i10 === null) why.push(`ไม่มีวินิจฉัย ${HT_ICD}`);
            if (!drugs.length) why.push('ไม่ได้รับยาที่กำหนด');
            const pass = !why.length;
            if (pass) apass = true;
            vl.push({ vn: k, ht: isHt, i10, others: [...others].slice(0, 4), drugs, pass, why });
          }
          if (apass) nPass++;
          appts.push({ nextdate: e.nextdate, nv: e.nv, days: e.days, pass: apass, visits: vl });
        }
      }
      out.ht = { appts, n_early: appts.length, n_pass: nPass };
    }

    // 1) สัญญาณชีพล่าสุด
    const vit = await src.q(`SELECT o.vn, o.vstdate, o.vsttime,
               s.bps, s.bpd, s.pulse, s.rr, s.temperature, s.spo2, s.bw, s.height, s.bmi, s.waist
        FROM ovst o JOIN opdscreen s ON s.vn = o.vn
        WHERE o.hn = ? AND (s.bps IS NOT NULL OR s.bw IS NOT NULL OR s.pulse IS NOT NULL)
        ORDER BY o.vstdate DESC, o.vsttime DESC LIMIT 1`, [hn]);
    out.vital = vit[0] ? { ...vit[0], vstdate: String(vit[0].vstdate).slice(0, 10) } : null;

    // 2) LAB ล่าสุดรายกลุ่ม (รหัส lab_items_code ของแต่ละกลุ่มตั้งใน site.json → labs)
    const labGroups = Object.entries(RISK_LABS);
    let lr: Row[] = [];
    if (labGroups.length) {
      const allCodes = labGroups.flatMap(([, v]) => v[2]);
      // ดึงผลทั้งหมดของรหัสที่กำหนด เรียงใหม่→เก่า แล้วเลือกค่าล่าสุดของแต่ละกลุ่มในโค้ด (แทน GROUP_CONCAT ที่ใช้ได้เฉพาะ MySQL)
      const grpOf = new Map<string, string>();
      for (const [k, v] of labGroups) for (const c of v[2]) if (!grpOf.has(c)) grpOf.set(c, k);
      const seen = new Set<string>();
      for (const r of await src.q(`SELECT lh.order_date AS dt, lh.lab_order_number AS lon, lo.lab_items_code AS cd, lo.lab_order_result AS res
          FROM lab_head lh
          JOIN lab_order lo ON lo.lab_order_number = lh.lab_order_number
          WHERE lh.hn = ? AND lo.lab_items_code IN (?)
            AND lo.lab_order_result IS NOT NULL AND lo.lab_order_result <> ''
          ORDER BY lh.order_date DESC, lh.lab_order_number DESC`, [hn, allCodes])) {
        const g = grpOf.get(String(r.cd));
        if (!g || seen.has(g)) continue;
        seen.add(g);
        lr.push({ grp: g, res: r.res, dt: String(r.dt).slice(0, 10) });
      }
    }
    const labs: Record<string, { res: unknown; dt: unknown }> = {};
    for (const r of lr) labs[String(r.grp)] = { res: r.res, dt: r.dt };
    out.labs = labs;

    // 3) ข้อมูลติดต่อ (patient เป็น tis620)
    const cr = await src.q(`SELECT p.pname, p.fname, p.lname, p.sex, p.birthday,
           p.mobile_phone_number, p.hometel, p.worktel,
           p.informname, p.informrelation, p.informtel, p.email,
           p.addrpart, p.addr_soi, p.road, p.moopart, p.tmbpart, p.amppart, p.chwpart,
           (SELECT COUNT(*) FROM patient_line_token lt WHERE lt.hn = p.hn) AS n_line_token,
           (SELECT COUNT(*) FROM patient_relation_address pr WHERE pr.hn = p.hn) AS n_relative
        FROM patient p WHERE p.hn = ? LIMIT 1`, [hn], true);
    const c: Row | undefined = cr[0];
    if (c) {
      const s = (k: string) => String(c[k] ?? '').trim();
      let ta = '';
      const aid = `${c.chwpart ?? ''}${c.amppart ?? ''}${c.tmbpart ?? ''}`;
      if (aid.trim() !== '') {
        try { ta = String((await src.q('SELECT full_name FROM thaiaddress WHERE addressid = ? LIMIT 1', [aid], true))[0]?.full_name ?? ''); }
        catch { /* ไม่มีตาราง — ใช้รหัสแทน */ }
      }
      const area = ta !== '' ? ta : `${c.tmbpart ?? ''} ${c.amppart ?? ''} ${c.chwpart ?? ''}`.trim();
      const address = [s('addrpart'), s('addr_soi'), s('road'), s('moopart') !== '' ? 'ม.' + s('moopart') : '', area]
        .filter(x => x !== '').join(' ');
      // รวมช่องทางติดต่อแบบไม่ซ้ำ + ตรวจรูปแบบเบอร์
      const chan: Array<{ label: string; value: string; valid: boolean }> = [];
      const seen = new Map<string, number>();
      const chanSrc: Array<[string, string]> = [['มือถือ', 'mobile_phone_number'], ['บ้าน', 'hometel'], ['ที่ทำงาน', 'worktel'],
        ['ญาติ' + (s('informname') !== '' ? ` (${s('informname')})` : ''), 'informtel']];
      for (const [label, f] of chanSrc) {
        const v = s(f);
        if (v === '') continue;
        const valid = /^[0-9-]{9,}$/.test(v);
        const key = valid ? v.replace(/\D/g, '') : 'x' + f;
        const at = seen.get(key);
        if (at !== undefined) { chan[at].label += ' / ' + label; continue; }
        seen.set(key, chan.length);
        chan.push({ label, value: v, valid });
      }
      out.contact = {
        name: `${s('pname')}${s('fname')} ${s('lname')}`.trim(),
        sex: c.sex, age_y: ageYears(c.birthday, todayYmd()), email: c.email, address,
        informname: c.informname, informrelation: c.informrelation,
        n_line_token: Number(c.n_line_token), n_relative: Number(c.n_relative), channels: chan,
      };
    }
    res.json(out);
  } catch (e) { fail(req, res, e, 'detail'); }
});

/* ---------- บันทึก / ลบการติดตาม ---------- */
function postFy(v: unknown): number {
  const fy = toInt(v);
  if (fy < 2560 || fy > 2700) throw new BadRequest('ข้อมูลไม่ครบ');
  return fy;
}
api.post('/followup/add', async (req, res) => {
  try {
    const { FU_METHODS, FU_RESULTS } = sc();
    const st = await ensureFu();
    if (!st.ready) throw new BadRequest('ยังเชื่อมฐานข้อมูลบันทึกการติดตามไม่ได้');
    const b = req.body as Record<string, unknown>;
    const hn = needHn(b.hn), fy = postFy(b.fy);
    const d = str(b.followup_date), m = str(b.method), rs = str(b.result), nd = str(b.new_appt_date);
    if (!validDate(d)) throw new BadRequest('วันที่ติดตามไม่ถูกต้อง');
    if (!FU_METHODS.includes(m)) throw new BadRequest('ช่องทางไม่ถูกต้อง');
    if (!FU_RESULTS.includes(rs)) throw new BadRequest('ผลการติดตามไม่ถูกต้อง');
    if (nd !== '' && !validDate(nd)) throw new BadRequest('วันนัดใหม่ไม่ถูกต้อง');
    const user = req.session.user!;
    await fu.query(`INSERT INTO ${T.followup} (hospcode, fy, hn, followup_date, method, result, new_appt_date, staff, note, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [curHosp(), fy, hn, d, m, rs, nd || null, str(b.staff).trim().slice(0, 100) || null, str(b.note).trim().slice(0, 500) || null, user.username]);
    await logAccess(user.username, 'followup_add', hn, `${d} ${m} ${rs}`, ip(req));
    res.json({ ok: true, followups: await fuList(hn, fy) });
  } catch (e) { fail(req, res, e, 'followup_add'); }
});

api.post('/followup/del', async (req, res) => {
  try {
    const st = await ensureFu();
    if (!st.ready) throw new BadRequest('ยังเชื่อมฐานข้อมูลบันทึกการติดตามไม่ได้');
    const b = req.body as Record<string, unknown>;
    const hn = needHn(b.hn), fy = postFy(b.fy), id = toInt(b.id);
    const user = req.session.user!;
    const hc = curHosp();
    const old = await q(fu, `SELECT followup_date, method, result, created_by FROM ${T.followup} WHERE hospcode = ? AND id = ? AND hn = ? AND fy = ?`, [hc, id, hn, fy]);
    // ผู้ใช้งานลบได้เฉพาะบันทึกของตัวเอง ผู้ดูแลลบได้ทุกรายการ
    if (old[0] && !isAdmin(req) && String(old[0].created_by ?? '') !== user.username) {
      void logAccess(user.username, 'followup_del_denied', hn, `id=${id}`, ip(req));
      return void denyJson(res, 'ลบได้เฉพาะบันทึกที่ตัวเองบันทึก (ผู้ดูแลระบบลบได้ทุกรายการ)');
    }
    await fu.query(`DELETE FROM ${T.followup} WHERE hospcode = ? AND id = ? AND hn = ? AND fy = ?`, [hc, id, hn, fy]);
    if (old[0]) await logAccess(user.username, 'followup_del', hn, `id=${id} ${old[0].followup_date} ${old[0].method} ${old[0].result}`, ip(req));
    res.json({ ok: true, followups: await fuList(hn, fy) });
  } catch (e) { fail(req, res, e, 'followup_del'); }
});

/* ---------- พิกัดหมุด รพ.สต. ---------- */
api.post('/rpstgeo', async (req, res) => {
  if (!isAdmin(req)) return void denyJson(res);   // ปักหมุด = ค่าตั้งของโรงพยาบาล → ผู้ดูแลเท่านั้น
  try {
    const st = await ensureFu();
    if (!st.ready) throw new BadRequest('ยังเชื่อมฐานข้อมูลบันทึกพิกัดไม่ได้');
    const b = req.body as Record<string, unknown>;
    const code = str(b.code), lat = Number(str(b.lat)), lng = Number(str(b.lng));
    if (!sc().RPST_UNITS.some(u => u[0] === code)) throw new BadRequest('รหัสหน่วยบริการไม่ถูกต้อง');
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < 5 || lat > 21 || lng < 97 || lng > 106)
      throw new BadRequest('พิกัดอยู่นอกประเทศไทย');
    await fu.query(upsertSql(fu.kind, T.geo, ['hospcode', 'code', 'lat', 'lng'], ['hospcode', 'code'], ['lat', 'lng'], 'updated_at'),
      [curHosp(), code, lat, lng]);
    await logAccess(req.session.user!.username, 'rpst_geo', null, `${code} ${lat},${lng}`, ip(req));
    res.json({ ok: true });
  } catch (e) { fail(req, res, e, 'rpstgeo'); }
});
