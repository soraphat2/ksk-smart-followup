/**
 * ค่าตั้งของโหมด SPA (แทน environment variables ของโหมด Dedicated)
 * ปรับได้ตอน build ผ่าน VITE_* (ไฟล์ .env.spa หรือ env ของระบบ build) — ไม่มีความลับใด ๆ ในนี้ เพราะทุกอย่างอยู่ในเบราว์เซอร์
 */
const V = import.meta.env as Record<string, string | undefined>;
const pick = (k: string, d = '') => (V['VITE_' + k] ?? d);
(globalThis as any).__ENV__ = {
  HOS_SOURCE: 'bms',
  AUTH_MODE: 'bms',
  BMS_HOSPITAL_CODE: pick('BMS_HOSPITAL_CODE', '*'),
  BMS_PASTE_URL: pick('BMS_PASTE_URL'),            // ว่าง = ค่าเริ่มต้น (hosxp.net)
  BMS_URL_SUFFIXES: pick('BMS_URL_SUFFIXES'),
  BMS_MKT_TOKEN_URL: pick('BMS_MKT_TOKEN_URL'),     // ว่าง = https://hosxp-marketplace.bmscloud.in.th/api/v1/addon/token
  BMS_APP: pick('BMS_APP'),
  BMS_PAGE_SIZE: pick('BMS_PAGE_SIZE'),
  BMS_ALLOW_POSITIONS: V.VITE_BMS_ALLOW_POSITIONS,
  // ตารางของระบบอยู่ในฐาน HOSxP ของแต่ละโรงพยาบาล (ผู้ดูแลสร้างเองจากหน้า "ตารางที่ต้องใช้")
  FU_TABLE_PREFIX: V.VITE_TABLE_PREFIX ?? 'ksk_',
  FU_AUTO_CREATE: '0',
  FU_DB_HOST: 'hosxp-via-bms-api', FU_DB_USER: 'bms-api',   // ค่าหลอกให้ผ่านการตรวจค่าตั้ง (ไม่ได้ใช้ต่อฐานจริง)
  SESSION_SECRET: 'spa-mode-has-no-server-session-secret-0000000000',
  SITE_PRESET: pick('SITE_PRESET', 'khaosuankwang'),
  SITE_ADMINS: pick('SITE_ADMINS'),
  SITE_ADMIN_POSITIONS: pick('SITE_ADMIN_POSITIONS'),
  SITE_ALLOW_CLAIM: pick('SITE_ALLOW_CLAIM', '0'),   // ผู้ดูแลคนแรก: ผู้ดูแลฐานข้อมูลเพิ่มด้วย SQL (หน้า "ตารางที่ต้องใช้")
  CONTACT_ORG: pick('CONTACT_ORG'), CONTACT_NAME: pick('CONTACT_NAME'), CONTACT_PHONE: pick('CONTACT_PHONE'),
  CONTACT_EMAIL: pick('CONTACT_EMAIL'), CONTACT_LINE: pick('CONTACT_LINE'), CONTACT_URL: pick('CONTACT_URL'),
  TZ: 'Asia/Bangkok',
};
export {};
