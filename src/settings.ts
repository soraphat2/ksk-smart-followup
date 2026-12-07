/**
 * หน้า "ตั้งค่าโรงพยาบาล" — แต่ละโรงพยาบาลแก้ค่าของตัวเอง (คลินิก, LAB, ยาความดัน, พื้นที่, การติดตาม)
 * เก็บในตาราง site_config แยกตาม hospcode (รหัสจาก session ที่ตรวจกับ hosxp.net แล้ว)
 *
 * สิทธิ์แก้ไข: เฉพาะ "ผู้ดูแล" ของโรงพยาบาลนั้น (ดู src/roles.ts) — ผู้ใช้งานทั่วไปดูได้อย่างเดียว
 */
import express, { Request, Router } from 'express';
import { CLINIC_PALETTE, DEFAULT_LABS, RISK_VITALS, sc, Site } from './config';
import { csrfToken } from './auth';
import { logAccess } from './db';
import { srcFor } from './hossrc';
import { detectSite, isMulti, saveSite } from './sites';
import { errMsg, safeJson } from './util';
import { BmsError, BmsExpired } from './bms';
import { addAdmin, canClaim, claimAdmin, envAdminCount, isAdmin, listAdmins, recentUsers, removeAdmin, userKey } from './roles';

export const canEditSite = (req: Request) => isAdmin(req);

/* ---------- ตรวจและทำความสะอาดค่าที่ส่งมาจากหน้าเว็บ ---------- */
class Bad extends Error {}
const S = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max);
const CODE = /^[A-Za-z0-9_-]{1,20}$/;
const lines = (v: unknown, n: number, max: number) =>
  (Array.isArray(v) ? v : String(v ?? '').split('\n')).map(x => S(x, max)).filter(Boolean).slice(0, n);
const int = (v: unknown, lo: number, hi: number, d: number) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= lo && n <= hi ? n : d; };

export function sanitizeSite(raw: any, base: Site): Site {
  if (!raw || typeof raw !== 'object') throw new Bad('ข้อมูลไม่ถูกต้อง');
  const site: Site = JSON.parse(JSON.stringify(base));
  const h = raw.hospital ?? {};
  site.hospital.name = S(h.name, 120) || site.hospital.name;
  site.hospital.shortName = S(h.shortName, 60) || site.hospital.name;

  site.clinics = (Array.isArray(raw.clinics) ? raw.clinics : []).slice(0, 20).map((c: any, i: number) => ({
    code: S(c?.code, 10), abbr: S(c?.abbr, 12) || S(c?.code, 10), name: S(c?.name, 100) || S(c?.code, 10),
    color: /^#[0-9a-fA-F]{6}$/.test(String(c?.color)) ? String(c.color) : CLINIC_PALETTE[i % CLINIC_PALETTE.length],
  })).filter((c: Site['clinics'][number]) => /^[A-Za-z0-9_-]{1,10}$/.test(c.code));
  if (!site.clinics.length) throw new Bad('ต้องมีคลินิกหลักอย่างน้อย 1 คลินิก');
  if (new Set(site.clinics.map(c => c.code)).size !== site.clinics.length) throw new Bad('รหัสคลินิกซ้ำกัน');

  for (const k of Object.keys(DEFAULT_LABS)) {
    const v = raw.labs?.[k] ?? {};
    const codes = (Array.isArray(v.codes) ? v.codes : String(v.codes ?? '').split(',')).map((x: unknown) => S(x, 20)).filter((x: string) => CODE.test(x));
    site.labs[k] = { label: S(v.label, 40) || DEFAULT_LABS[k].label, unit: S(v.unit, 20), codes: [...new Set<string>(codes)].slice(0, 20) };
  }

  const ht = raw.htCheck ?? {};
  const drugs: Record<string, string> = {};
  for (const [ic, g] of Object.entries(ht.drugs && typeof ht.drugs === 'object' ? ht.drugs : {}).slice(0, 60)) {
    if (CODE.test(ic)) drugs[ic] = S(g, 40) || ic;
  }
  const htClinic = S(ht.clinic, 10);
  site.htCheck = {
    enabled: !!ht.enabled && site.clinics.some(c => c.code === htClinic) && Object.keys(drugs).length > 0,
    clinic: htClinic, icd: /^[A-Z]\d{2}(\.\d{1,2})?$/i.test(S(ht.icd, 8)) ? S(ht.icd, 8).toUpperCase() : 'I10', drugs,
  };

  const a = raw.area ?? {};
  const two = (v: unknown) => { const t = S(v, 2); return /^\d{2}$/.test(t) ? t : ''; };
  const c = Array.isArray(a.center) ? a.center.map(Number) : [];
  site.area = {
    label: S(a.label, 60) || 'เขตรับผิดชอบ', chw: two(a.chw), amp: two(a.amp),
    center: c.length === 2 && c[0] >= 5 && c[0] <= 21 && c[1] >= 97 && c[1] <= 106 ? [c[0], c[1]] : base.area.center,
    zoom: int(a.zoom, 5, 18, 10),
    geojson: /^[A-Za-z0-9_.-]{1,80}\.geojson$/.test(S(a.geojson, 90)) ? S(a.geojson, 90) : '',
    units: (Array.isArray(a.units) ? a.units : []).slice(0, 80).map((u: any) => ({ code: S(u?.code, 10), name: S(u?.name, 100), tmb: S(u?.tmb, 60) }))
      .filter((u: Site['area']['units'][number]) => /^[A-Za-z0-9_-]{1,10}$/.test(u.code) && u.name),
    map: {},
  };
  const unitCodes = new Set(site.area.units.map(u => u.code));
  for (const [tmb, arr] of Object.entries(a.map && typeof a.map === 'object' ? a.map : {})) {
    if (!/^\d{2}$/.test(tmb) || !Array.isArray(arr)) continue;
    const ok = arr.slice(0, 10).map((x: any) => ({
      unit: S(x?.unit, 10),
      moo: x?.moo === '*' ? '*' as const : (Array.isArray(x?.moo) ? x.moo : []).map(Number).filter((m: number) => Number.isInteger(m) && m >= 1 && m <= 99),
    })).filter((x: any) => unitCodes.has(x.unit) && (x.moo === '*' || x.moo.length));
    if (ok.length) site.area.map[tmb] = ok;
  }

  const f = raw.followup ?? {};
  site.followup = {
    target: int(f.target, 1, 10, base.followup.target),
    methods: lines(f.methods, 12, 40).length ? lines(f.methods, 12, 40) : base.followup.methods,
    results: lines(f.results, 15, 60).length ? lines(f.results, 15, 60) : base.followup.results,
  };
  site.defaults = { grace: int(raw.defaults?.grace, 0, 90, base.defaults.grace) };
  return site;
}

/* ---------- เส้นทาง ---------- */
export function settingsRouter(): Router {
  const r = Router();
  const deny = (res: express.Response) => res.status(403).json({ error: 'บัญชีนี้ไม่มีสิทธิ์แก้ค่าตั้งของโรงพยาบาล' });
  const failJson = (res: express.Response, e: unknown, where: string) => {
    if (e instanceof Bad) return res.status(400).json({ error: e.message });
    if (e instanceof BmsExpired) return res.status(401).json({ error: e.message, login: true });
    if (e instanceof BmsError) return res.status(502).json({ error: 'อ่าน HOSxP ไม่สำเร็จ: ' + e.message });
    console.error(`[${where}]`, errMsg(e));
    return res.status(500).json({ error: 'เกิดข้อผิดพลาด: ' + errMsg(e) });
  };

  /* คู่มือ + ช่องทางติดต่อผู้พัฒนา + เวอร์ชัน (ค่าติดต่อปรับได้ด้วย CONTACT_* ใน env) */
  r.get('/help', (req, res) => {
    const env = (k: string, d = '') => (process.env[k] ?? '').trim() || d;
    res.render('help', {
      SITE: sc().SITE, user: req.session.user,
      contact: {
        org: env('CONTACT_ORG', 'กลุ่มงานสุขภาพดิจิทัล โรงพยาบาลเขาสวนกวาง จ.ขอนแก่น'),
        name: env('CONTACT_NAME'), phone: env('CONTACT_PHONE'), email: env('CONTACT_EMAIL'), line: env('CONTACT_LINE'),
        issues: env('CONTACT_URL', 'https://github.com/soraphat2/ksk-smart-followup/issues'),
      },
    });
  });

  r.get('/settings', async (req, res, next) => {
    try {
      const ctx = sc(), canEdit = canEditSite(req);
      const admins = await listAdmins(ctx.hospcode);
      const claim = !canEdit && await canClaim(req);
      const known = new Set(admins.map(a => a.user_key));
      const candidates = canEdit ? (await recentUsers(ctx.hospcode)).filter(u => !known.has(u.key)) : [];
      res.render('settings', {
        SITE: ctx.SITE, hospcode: ctx.hospcode, auto: ctx.auto, canEdit, multi: isMulti(),
        user: req.session.user, csrf: csrfToken(req), canClaim: claim, admins, myKey: userKey(req), envAdmins: envAdminCount(ctx.hospcode),
        bootJson: safeJson({ site: ctx.SITE, labKeys: Object.keys(DEFAULT_LABS), vitals: Object.keys(RISK_VITALS), canEdit, csrf: csrfToken(req), candidates }),
      });
    } catch (e) { next(e); }
  });

  /* ---------- ผู้ดูแลระบบของโรงพยาบาล ---------- */
  const KEY_RE = /^(dr|bms|hosxp):.{1,57}$/;
  r.post('/api/site/admin/claim', async (req, res) => {
    try {
      if (!(await claimAdmin(req))) return res.status(403).json({ error: 'โรงพยาบาลนี้มีผู้ดูแลระบบแล้ว — กรุณาติดต่อผู้ดูแลให้เพิ่มสิทธิ์' });
      return res.json({ ok: true });
    } catch (e) { return failJson(res, e, 'admin_claim'); }
  });
  r.post('/api/site/admin/add', express.json({ limit: '4kb' }), async (req, res) => {
    if (!canEditSite(req)) return deny(res);
    try {
      const key = S((req.body as any)?.key, 60), name = S((req.body as any)?.name, 120);
      if (!KEY_RE.test(key)) throw new Bad('รหัสผู้ใช้ไม่ถูกต้อง');
      await addAdmin(req, key, name || key);
      return res.json({ ok: true, admins: await listAdmins(sc().hospcode) });
    } catch (e) { return failJson(res, e, 'admin_add'); }
  });
  r.post('/api/site/admin/remove', express.json({ limit: '4kb' }), async (req, res) => {
    if (!canEditSite(req)) return deny(res);
    try {
      const key = S((req.body as any)?.key, 60), hc = sc().hospcode;
      const list = await listAdmins(hc);
      if (!list.some(a => a.user_key === key)) throw new Bad('ไม่พบผู้ดูแลรายนี้');
      // กันโรงพยาบาลไม่มีผู้ดูแลเหลือ (ถ้าเหลือ 0 คนใดก็ขอสิทธิ์ใหม่ได้)
      if (list.length === 1 && !envAdminCount(hc)) throw new Bad('ต้องมีผู้ดูแลอย่างน้อย 1 คน — เพิ่มผู้ดูแลคนใหม่ก่อน แล้วจึงลบรายนี้');
      await removeAdmin(req, key);
      return res.json({ ok: true, admins: await listAdmins(hc) });
    } catch (e) { return failJson(res, e, 'admin_remove'); }
  });

  /** รายการจาก HOSxP ของโรงพยาบาลนี้ (ใช้เลือกในหน้าตั้งค่า) */
  r.get('/api/site/lists', async (req, res) => {
    try {
      const src = srcFor(req);
      const clinics = (await src.q('SELECT clinic, name FROM clinic ORDER BY clinic', [], true)).map(x => [String(x.clinic), String(x.name ?? '').trim()]);
      let labs: string[][] = [];
      try { labs = (await src.q('SELECT lab_items_code, lab_items_name FROM lab_items ORDER BY lab_items_name LIMIT 5000', [], true)).map(x => [String(x.lab_items_code), String(x.lab_items_name ?? '').trim()]); } catch { /* */ }
      return res.json({ clinics, labs });
    } catch (e) { return failJson(res, e, 'site_lists'); }
  });

  r.get('/api/site/drugs', async (req, res) => {
    if (!canEditSite(req)) return deny(res);
    try {
      const kw = S(req.query.q, 40);
      if (kw.length < 2) return res.json({ items: [] });
      const rows = await srcFor(req).q('SELECT icode, name FROM drugitems WHERE name LIKE ? OR icode = ? ORDER BY name LIMIT 30', [`%${kw}%`, kw], true);
      return res.json({ items: rows.map(x => ({ icode: String(x.icode), name: String(x.name ?? '').trim() })) });
    } catch (e) { return failJson(res, e, 'site_drugs'); }
  });

  /** ตรวจค่าจาก HOSxP ใหม่ (ยังไม่บันทึก — ให้ผู้ใช้ดูก่อน) */
  r.post('/api/site/detect', async (req, res) => {
    if (!canEditSite(req)) return deny(res);
    try { return res.json({ site: await detectSite(srcFor(req), sc().hospcode) }); }
    catch (e) { return failJson(res, e, 'site_detect'); }
  });

  r.post('/api/site/save', express.json({ limit: '300kb' }), async (req, res) => {
    if (!canEditSite(req)) return deny(res);
    try {
      const ctx = sc();
      const site = sanitizeSite((req.body as any)?.site, ctx.SITE);
      await saveSite(ctx.hospcode, site, 'manual', req.session.user!.username);
      await logAccess(req.session.user!.username, 'site_config', null,
        `คลินิก ${site.clinics.map(c => c.code).join(',')} · LAB ${Object.values(site.labs).filter(l => l.codes.length).length} กลุ่ม`, req.ip);
      return res.json({ ok: true });
    } catch (e) { return failJson(res, e, 'site_save'); }
  });
  return r;
}
