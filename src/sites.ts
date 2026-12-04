/**
 * ค่าตั้งรายโรงพยาบาล (หลายโรงพยาบาลใช้ระบบเดียวกันผ่าน BMS Session API)
 *
 * ลำดับการหาค่าของโรงพยาบาล hospcode:
 *   1) ตาราง site_config ในฐานบันทึกการติดตาม (แก้ได้ที่หน้า "ตั้งค่าโรงพยาบาล")
 *   2) ค่ากลางจาก config/site.json / SITE_PRESET ถ้า hospital.code ตรงกัน (หรือระบบโหมดโรงพยาบาลเดียว)
 *   3) ตรวจจาก HOSxP ของโรงพยาบาลนั้นอัตโนมัติ แล้วบันทึกเป็น source = 'auto' ให้ผู้ใช้ตรวจภายหลัง
 */
import { bmsCfg, buildCtx, CLINIC_PALETTE, DEFAULT_CTX, defaultSite, DEFAULT_LABS, Site, SiteCtx } from './config';
import { ensureFu, fu, q, T } from './db';
import { HosSrc } from './hossrc';
import { errMsg } from './util';

const TTL = 5 * 60 * 1000;
const cache = new Map<string, { at: number; ctx: SiteCtx }>();
const pending = new Map<string, Promise<SiteCtx>>();
export const isMulti = () => bmsCfg.enabled;

export function invalidateSite(hospcode: string) { cache.delete(hospcode); }

/** รวมค่าที่บันทึกไว้เข้ากับค่าเริ่มต้น (ค่าที่ขาดใช้ค่าเริ่มต้น) */
function fromStored(json: string, hospcode: string): Site {
  const base = defaultSite();
  const v = JSON.parse(json) as Partial<Site>;
  const site: Site = {
    ...base, ...v,
    hospital: { ...base.hospital, ...(v.hospital ?? {}), code: hospcode },
    labs: { ...base.labs, ...(v.labs ?? {}) },
    htCheck: { ...base.htCheck, ...(v.htCheck ?? {}) },
    area: { ...base.area, ...(v.area ?? {}) },
    followup: { ...base.followup, ...(v.followup ?? {}) },
    defaults: { ...base.defaults, ...(v.defaults ?? {}) },
  };
  return site;
}

async function loadStored(hospcode: string): Promise<{ site: Site; source: string } | null> {
  const st = await ensureFu();
  if (!st.ready) return null;
  const r = (await q(fu, `SELECT site_json, source FROM ${T.site} WHERE hospcode = ?`, [hospcode]))[0];
  return r ? { site: fromStored(String(r.site_json), hospcode), source: String(r.source) } : null;
}

export async function saveSite(hospcode: string, site: Site, source: 'manual' | 'auto', by: string | null) {
  const st = await ensureFu();
  if (!st.ready) throw new Error('ฐานบันทึกการติดตามยังไม่พร้อม: ' + st.error);
  site.hospital.code = hospcode;
  await fu.query(`INSERT INTO ${T.site} (hospcode, site_json, source, updated_by) VALUES (?, ?, ?, ?)
                  ON DUPLICATE KEY UPDATE site_json = VALUES(site_json), source = VALUES(source), updated_by = VALUES(updated_by)`,
    [hospcode, JSON.stringify(site), source, by]);
  invalidateSite(hospcode);
}

/** ค่าของโรงพยาบาล hospcode สำหรับคำขอนี้ (src ใช้ตรวจค่าอัตโนมัติเมื่อยังไม่มีค่า) */
export async function ctxFor(hospcode: string, src: HosSrc | null): Promise<SiteCtx> {
  const hit = cache.get(hospcode);
  if (hit && Date.now() - hit.at < TTL) return hit.ctx;
  // หลายคำขอพร้อมกันจากโรงพยาบาลใหม่ → ตรวจ/บันทึกครั้งเดียว
  const p = pending.get(hospcode);
  if (p) return p;
  const job = (async () => {
    let ctx: SiteCtx | null = null;
    try {
      const st = await loadStored(hospcode);
      if (st) ctx = buildCtx(st.site, hospcode, st.source === 'auto');
    } catch (e) { console.error('[site_config]', errMsg(e)); }
    if (!ctx && (!isMulti() || DEFAULT_CTX.hospcode === hospcode)) ctx = { ...DEFAULT_CTX, hospcode };
    if (!ctx && src) {
      const site = await detectSite(src, hospcode);
      try { await saveSite(hospcode, site, 'auto', null); } catch (e) { console.error('[site_config] บันทึกค่าอัตโนมัติไม่สำเร็จ:', errMsg(e)); }
      ctx = buildCtx(site, hospcode, true);
      console.log(`[site] โรงพยาบาลใหม่ ${hospcode} (${site.hospital.name}) — ตั้งค่าอัตโนมัติ: คลินิก ${site.clinics.length}, LAB ${Object.values(site.labs).filter(l => l.codes.length).length}`);
    }
    if (!ctx) ctx = buildCtx({ ...defaultSite(), hospital: { ...defaultSite().hospital, code: hospcode } }, hospcode, true);
    cache.set(hospcode, { at: Date.now(), ctx });
    return ctx;
  })();
  pending.set(hospcode, job);
  try { return await job; } finally { pending.delete(hospcode); }
}

/* ====================== ตรวจค่าจาก HOSxP อัตโนมัติ ====================== */
const CLINIC_RULES: Array<[abbr: string, name: string, re: RegExp]> = [
  ['DM', 'เบาหวาน', /เบาหวาน|diabet|\bdm\b|ncd.?dm/i],
  ['HT', 'ความดันโลหิตสูง', /ความดัน|hypertens|\bht\b/i],
  ['AS', 'หอบหืด (Asthma)', /หอบ|asthma/i],
  ['COPD', 'COPD', /copd|ปอดอุดกั้น|ถุงลมโป่งพอง/i],
];
const LAB_RULES: Record<string, { re: RegExp; not?: RegExp }> = {
  FBS: { re: /\bfbs\b|fasting.*(sugar|glucose)|^glucose|blood sugar|น้ำตาล/i, not: /urine|ogtt|2\s*hr|pp|post/i },
  HBA1C: { re: /hb\s*a\s*1\s*c|\ba1c\b/i },
  CHOL: { re: /cholesterol|^chol\b/i, not: /hdl|ldl/i },
  TG: { re: /triglycer|^tg\b/i },
  HDL: { re: /\bhdl/i },
  LDL: { re: /\bldl/i },
  CREA: { re: /creatinine|^cr\b/i, not: /urine|clearance|ratio|upcr|uacr|albumin/i },
  EGFR: { re: /\be?gfr\b|egfr/i },
  BUN: { re: /\bbun\b|urea nitrogen/i },
  URIC: { re: /uric/i },
  MALB: { re: /micro\s*-?\s*alb|uacr|albumin.*creatinine/i },
  UPCR: { re: /upcr|protein.*creatinine/i },
};
const DRUG_RULES: Array<[group: string, re: RegExp]> = [
  ['Amlodipine', /amlodipine|แอมโลดิปี/i], ['Nifedipine', /nifedipine|นิเฟดิปี/i], ['Felodipine', /felodipine/i], ['Manidipine', /manidipine/i],
  ['Enalapril', /enalapril|อีนาลาพริล|เอนาลาพริล/i], ['Lisinopril', /lisinopril/i], ['Captopril', /captopril/i], ['Ramipril', /ramipril/i],
  ['Losartan', /losartan|โลซาร์แทน|ลอซาร์แทน/i], ['Valsartan', /valsartan/i], ['Irbesartan', /irbesartan/i], ['Telmisartan', /telmisartan/i], ['Candesartan', /candesartan/i],
  ['HCTZ', /hydrochlorothiazide|\bhctz\b|ไฮโดรคลอโรไท/i], ['Moduretic', /moduretic|amiloride/i], ['Indapamide', /indapamide/i],
  ['Atenolol', /atenolol|อะทีโนลอล/i], ['Metoprolol', /metoprolol/i], ['Bisoprolol', /bisoprolol/i], ['Carvedilol', /carvedilol/i], ['Propranolol', /propranolol/i],
  ['Doxazosin', /doxazosin|ด็อกซาโซซิน/i], ['Prazosin', /prazosin/i], ['Hydralazine', /hydralazine|ไฮดราลาซีน/i], ['Methyldopa', /methyldopa/i],
];
const clean = (v: unknown) => String(v ?? '').trim();
async function tryQ(src: HosSrc, sql: string, params: unknown[] = []) {
  try { return await src.q(sql, params, true); } catch { return []; }
}

export async function detectSite(src: HosSrc, hospcode: string): Promise<Site> {
  const site = defaultSite();
  site.hospital.code = hospcode;
  site.labs = JSON.parse(JSON.stringify(DEFAULT_LABS));

  // ชื่อโรงพยาบาลและพื้นที่ (ตาราง hospcode ของ HOSxP)
  const h = (await tryQ(src, 'SELECT name, chwpart, amppart FROM hospcode WHERE hospcode = ?', [hospcode]))[0];
  if (h) {
    const nm = clean(h.name);
    if (nm) { site.hospital.name = nm.startsWith('โรงพยาบาล') || nm.startsWith('รพ') ? nm : 'โรงพยาบาล' + nm; site.hospital.shortName = site.hospital.name.replace(/^โรงพยาบาล/, 'รพ.'); }
    site.area.chw = clean(h.chwpart); site.area.amp = clean(h.amppart);
  }

  // คลินิกหลัก จากชื่อคลินิก
  const clinics = (await tryQ(src, 'SELECT clinic, name FROM clinic ORDER BY clinic')).map(r => [clean(r.clinic), clean(r.name)] as const);
  const used = new Set<string>();
  for (const [abbr, label, re] of CLINIC_RULES) {
    const c = clinics.find(([code, name]) => !used.has(code) && re.test(name));
    if (!c) continue;
    used.add(c[0]);
    site.clinics.push({ code: c[0], abbr, name: c[1] || label, color: CLINIC_PALETTE[site.clinics.length % CLINIC_PALETTE.length] });
  }

  // รหัส LAB จากชื่อรายการ
  const labs = (await tryQ(src, 'SELECT lab_items_code, lab_items_name FROM lab_items ORDER BY lab_items_code LIMIT 5000'))
    .map(r => [clean(r.lab_items_code), clean(r.lab_items_name)] as const);
  for (const [k, rule] of Object.entries(LAB_RULES)) {
    site.labs[k].codes = labs.filter(([, n]) => rule.re.test(n) && !(rule.not?.test(n))).map(([c]) => c).slice(0, 6);
  }

  // ยาลดความดัน (ใช้ตรวจ "มาก่อนนัด" ของคลินิกความดัน)
  const ht = site.clinics.find(c => c.abbr === 'HT');
  if (ht) {
    const drugs: Record<string, string> = {};
    for (const r of await tryQ(src, 'SELECT icode, name FROM drugitems ORDER BY icode LIMIT 20000')) {
      const n = clean(r.name);
      const hit = DRUG_RULES.find(([, re]) => re.test(n));
      if (hit && Object.keys(drugs).length < 40) drugs[clean(r.icode)] = hit[0];
    }
    if (Object.keys(drugs).length) site.htCheck = { enabled: true, clinic: ht.code, icd: 'I10', drugs };
  }

  // หน่วยบริการปฐมภูมิในอำเภอเดียวกัน (รพ.สต./สอน.) — จับคู่ทั้งตำบล
  if (site.area.chw && site.area.amp) {
    const tmbName = new Map((await tryQ(src, 'SELECT addressid, name FROM thaiaddress WHERE chwpart = ? AND amppart = ? AND codetype = ?', [site.area.chw, site.area.amp, '3']))
      .map(r => [clean(r.addressid).slice(4, 6), clean(r.name)]));
    const units = await tryQ(src, `SELECT hospcode, name, tmbpart FROM hospcode WHERE chwpart = ? AND amppart = ? AND hospcode <> ?
                                   ORDER BY hospcode LIMIT 60`, [site.area.chw, site.area.amp, hospcode]);
    for (const u of units) {
      const name = clean(u.name), tmb = clean(u.tmbpart);
      if (!/ส่งเสริมสุขภาพ|รพ\.?สต|สถานีอนามัย|ศูนย์สุขภาพชุมชน|สอน\.|อนามัย/.test(name) || !/^\d{2}$/.test(tmb)) continue;
      const code = clean(u.hospcode);
      site.area.units.push({ code, name: name.replace(/^โรงพยาบาลส่งเสริมสุขภาพตำบล/, 'รพ.สต.'), tmb: tmbName.get(tmb) ?? tmb });
      (site.area.map[tmb] ??= []).push({ unit: code, moo: '*' });
    }
    const amp = (await tryQ(src, 'SELECT name FROM thaiaddress WHERE addressid = ?', [site.area.chw + site.area.amp + '00']))[0];
    if (amp && clean(amp.name)) site.area.label = 'อ.' + clean(amp.name).replace(/^(อำเภอ|อ\.)\s*/, '');
  }
  return site;
}
