# KSK Smart Follow-up

ระบบติดตามผู้ป่วยขาดนัดคลินิกโรคเรื้อรัง (เบาหวาน, ความดัน, หอบหืด, COPD และคลินิกอื่นใน HOSxP)
อ่านข้อมูลจาก **HOSxP** แบบอ่านอย่างเดียว แล้วบันทึกผลการติดตามผู้ป่วยแยกไว้อีกที่หนึ่ง
อ่าน HOSxP ได้ 2 วิธี: **ต่อ MySQL ตรง** หรือ **ผ่าน BMS Session API** (เปิดจากเมนูใน HOSxP — รองรับฐาน MySQL และ PostgreSQL) ดู [docs/BMS-API.md](docs/BMS-API.md)

ต้นฉบับพัฒนาโดย กลุ่มงานสุขภาพดิจิทัล โรงพยาบาลเขาสวนกวาง จ.ขอนแก่น

![หน้าเข้าสู่ระบบ](docs/screenshots/login.png)

## ความสามารถ

- **สรุปผู้ป่วยขาดนัด** แยกเป็น 3 แบบ (เลือกนับรวมหรือแยกได้): มาก่อนนัด, มาหลังนัด, ไม่มาตามนัด — กำหนดเกณฑ์วันได้ เลือกตามปีงบประมาณหรือช่วงวันที่
- **KPI, กราฟรายเดือน, สรุปรายคลินิก** และรายชื่อผู้ป่วยพร้อมค้นหา/กรองตามความคืบหน้าการติดตาม
- **รายละเอียดผู้ป่วยรายคน:** สัญญาณชีพล่าสุด, ผล LAB ล่าสุด, เบอร์โทร/ญาติ, แจ้งเตือนค่าผิดปกติที่ควรส่งต่อแพทย์
- **บันทึกการติดตาม:** ช่องทาง, ผล, วันนัดใหม่ — ตั้งเป้าจำนวนครั้ง/คนได้ และมีรายงานผู้ที่ติดตามแล้ว
- **คัดกรองกลุ่มเสี่ยง** ตามค่า LAB/สัญญาณชีพล่าสุด เช่น eGFR < 30, HbA1c ≥ 9, SBP ≥ 160
- **ตรวจเงื่อนไขคลินิกความดัน:** คนที่มาก่อนนัดได้วินิจฉัยและได้ยาตามที่กำหนดหรือไม่
- **แผนที่สรุปยอดราย รพ.สต.** (Leaflet + OpenStreetMap) ส่งออก Excel แยกชีตรายหน่วย
- ส่งออก CSV / Excel

## ความปลอดภัย

- Login ด้วย **บัญชีเจ้าหน้าที่ใน HOSxP** (ตาราง `opduser`) หรือ **เปิดจาก HOSxP ด้วย `bms-session-id`** หรือบัญชีสำรองของระบบ (bcrypt)
- จำกัดผู้มีสิทธิ์ตามกลุ่ม/รายชื่อ และตรวจซ้ำระหว่างใช้งานว่าบัญชียังเปิดอยู่
- จำกัดจำนวนครั้งที่ลองรหัสผ่านผิด, CSRF token ทุกคำขอที่บันทึกข้อมูล, Content-Security-Policy
- **บันทึก log ทุกการเปิดดู/บันทึก/ลบ/ส่งออกข้อมูลผู้ป่วย** (ตาราง `access_log`) ตามแนวทาง PDPA
- รหัสผ่านฐานข้อมูลเก็บในไฟล์ตั้งค่าของแต่ละเครื่อง ไม่อยู่ในโค้ด และไม่ขึ้น git

---

## รันบน BMS Developer Portal แบบ Shared (SPA)

ระบบ build เป็นหน้าเว็บ static ได้ (`npm run build` → `dist/index.html`) — อ่าน HOSxP และบันทึกการติดตามลงตาราง `ksk_*` ในฐาน HOSxP ของแต่ละโรงพยาบาลผ่าน BMS API
ดูขั้นตอน สิทธิ์ตารางใน Marketplace และ SQL สร้างตารางที่ [docs/SPA.md](docs/SPA.md)

## ติดตั้ง

**ต้องมี:** Node.js 20 ขึ้นไป (แนะนำรุ่น LTS) · HOSxP (MySQL/MariaDB — หรือ PostgreSQL เมื่อใช้ BMS Session API) · ฐาน MySQL/MariaDB สำหรับเก็บบันทึกการติดตาม

```bash
git clone https://github.com/soraphat2/ksk-smart-followup.git
cd ksk-smart-followup
npm install
npm run build
npm start
```

ครั้งแรกที่รัน หน้าต่างเซิร์ฟเวอร์จะแสดง **รหัสติดตั้ง** (บันทึกไว้ที่ `config/SETUP_CODE.txt` ด้วย)

```
============================================================
  ระบบยังไม่ได้ตั้งค่า — เปิดเบราว์เซอร์ไปที่หน้าติดตั้ง
  http://localhost:3000/setup

  รหัสติดตั้ง:  ABCD-EFGH
============================================================
```

เปิด `http://<เครื่องนี้>:3000/` จะเข้าหน้าติดตั้งอัตโนมัติ

### หน้าติดตั้งครั้งแรก (7 ขั้นตอน)

| ขั้น | ทำอะไร |
|---|---|
| 1. รหัสติดตั้ง | ใส่รหัสจากหน้าต่างเซิร์ฟเวอร์ — กันคนอื่นในเครือข่ายตั้งค่าแทน |
| 2. เชื่อมต่อ HOSxP | กรอก host/ผู้ใช้ แล้วกด **ทดสอบ** — ระบบตรวจทุกตารางที่ใช้, อ่านชื่อโรงพยาบาลจาก `opdconfig`, บอก IP ที่ server เห็น และสร้างคำสั่ง SQL สร้างผู้ใช้อ่านอย่างเดียวให้ |
| 3. ที่เก็บบันทึกการติดตาม | เลือก **ฐานแยก** (แนะนำ) หรือ **ตารางในฐาน HOSxP** → ทดสอบ → **สร้างตาราง** (หรือคัดลอกคำสั่ง SQL ให้ผู้ดูแลฐานข้อมูลรัน) — ถ้ามีตารางเดิมอยู่แล้วจะใช้ข้อมูลเดิมต่อ |
| 4. โรงพยาบาลและคลินิก | ชื่อโรงพยาบาล, เลือกคลินิกหลักจากรายชื่อใน HOSxP, ตั้งชื่อย่อ/สี |
| 5. รหัส LAB และยา | ใส่ `lab_items_code` แต่ละรายการ (มีปุ่ม **แนะนำจากชื่อ LAB**) และยาสำหรับตรวจคลินิกความดัน (ค้นจาก `drugitems`) — ข้ามได้ |
| 6. การเข้าสู่ระบบ | ใช้บัญชี HOSxP หรือไม่, จำกัดกลุ่ม/รายชื่อ, สร้างบัญชีผู้ดูแล (สำรอง) |
| 7. ตรวจทานและบันทึก | ระบบทดสอบการเชื่อมต่อซ้ำ สร้างตาราง สร้างบัญชีผู้ดูแล บันทึกไฟล์ตั้งค่า แล้วเปิดใช้งานทันที |

![ขั้นตอนเชื่อมต่อ HOSxP](docs/screenshots/setup-hosxp.png)
![ขั้นตอนที่เก็บบันทึกการติดตาม](docs/screenshots/setup-followup-db.png)

หลังติดตั้งแล้ว หน้า `/setup` จะปิดอัตโนมัติ — ถ้าต้องการติดตั้งใหม่ทั้งหมด ให้ลบ `config/settings.json` แล้วรีสตาร์ท

### ให้ทำงานตลอดเวลา

```bash
npm install -g pm2
pm2 start dist/server.js --name smart-followup
pm2 save
# Windows: npm install -g pm2-windows-startup && pm2-startup install
# Linux:   pm2 startup
```

### ใช้ผ่าน URL ของเว็บเดิม / HTTPS

วางโปรเจกต์ไว้ **นอก** โฟลเดอร์เว็บ (`htdocs`, `www`) แล้วให้ Apache/IIS/nginx ส่งต่อมาที่พอร์ต 3000 — ตัวอย่างสำหรับ XAMPP: `deploy/apache-kskfollowup.conf`
เมื่ออยู่หลัง proxy ให้ตั้ง `server.trustProxy: true` และเมื่อเปิดผ่าน HTTPS ให้ตั้ง `server.cookieSecure: true` ใน `config/settings.json`

---

## ไฟล์ตั้งค่า

| ไฟล์ | เนื้อหา | ขึ้น git |
|---|---|---|
| `config/settings.json` | การเชื่อมต่อฐานข้อมูล, session, การเข้าสู่ระบบ (มีรหัสผ่าน) | ❌ |
| `config/site.json` | ข้อมูลเฉพาะโรงพยาบาล: ชื่อ, คลินิก, รหัส LAB, รหัสยา, พื้นที่ รพ.สต. | ❌ (แต่ละ รพ. ต่างกัน) |
| `config/examples/*.json` | ตัวอย่าง รวมถึงค่าของ รพ.เขาสวนกวาง | ✅ |
| `.env` (ไม่บังคับ) | ค่าใน environment ทับ `settings.json` — ดู `.env.example` | ❌ |

แก้ไฟล์แล้วต้องรีสตาร์ทเซิร์ฟเวอร์

### `config/site.json`

```jsonc
{
  "appName": "KSK Smart Follow-up",
  "hospital": { "name": "โรงพยาบาล...", "shortName": "รพ....", "footer": "..." },
  "clinics": [ { "code": "001", "abbr": "DM", "name": "เบาหวาน", "color": "#2f80ed" } ],
  "labs": { "HBA1C": { "label": "HbA1c", "unit": "%", "codes": ["3150"] } },   // รหัส lab_items_code ของ รพ.
  "htCheck": { "enabled": true, "clinic": "002", "icd": "I10",
               "drugs": { "1440105": "Amlodipine" } },                          // icode => กลุ่มยา
  "area": {
    "label": "อ.เมือง", "chw": "40", "amp": "01",                               // รหัสจังหวัด/อำเภอ 2 หลัก
    "center": [16.43, 102.83], "zoom": 10,
    "geojson": "tambon.geojson",                                                // ไฟล์ใน data/
    "units": [ { "code": "04444", "name": "รพ.สต....", "tmb": "ชื่อตำบล" } ],
    "map": { "01": [ { "unit": "04444", "moo": "*" } ],                         // ตำบล 01 ทั้งตำบล
             "02": [ { "unit": "04445", "moo": [1, 2, 4] } ] }                  // ตำบล 02 เฉพาะหมู่ 1,2,4
  },
  "followup": { "target": 2, "methods": ["โทรศัพท์", "..."], "results": ["..."] },
  "defaults": { "grace": 14 }
}
```

- **แผนที่ รพ.สต.** จะแสดงเมื่อกำหนด `area.units` แล้ว — การจับคู่ใช้ จังหวัด/อำเภอ/ตำบล/หมู่ จากที่อยู่ในทะเบียนผู้ป่วย
- ดูตัวอย่างเต็มที่ `config/examples/khaosuankwang.site.json`

---

## การเข้าสู่ระบบด้วยบัญชี HOSxP

ระบบตรวจกับตาราง `opduser`: `loginname`, `passweb` (MD5 ของรหัสผ่าน), `account_disable = 'Y'` คือปิดใช้งาน
ทดสอบบัญชีก่อนใช้งานจริงได้ด้วย:

```bash
npm run check-hosxp -- <loginname>
```

ถ้าคำสั่งแจ้งว่า `passweb` ไม่ใช่รูปแบบ MD5 แปลว่า HOSxP รุ่นนั้นเก็บรหัสผ่านต่างออกไป — ให้ใช้บัญชีสำรองไปก่อน

> HOSxP เก็บรหัสผ่านแบบ MD5 ซึ่งเป็นวิธีเก่า — ให้สิทธิ์ผู้ใช้ของระบบนี้อ่าน `opduser` **เฉพาะคอลัมน์** ที่ใช้ (หน้าติดตั้งสร้างคำสั่งให้)

บัญชีสำรองเพิ่ม/เปลี่ยนรหัส/ปิดได้ด้วย:

```bash
npm run add-user -- somchai "สมชาย ใจดี"
npm run add-user -- somchai --disable
```

---

## อ่าน HOSxP ผ่าน BMS Session API

เลือก "ผ่าน BMS Session API" ในขั้นที่ 2 ของหน้าติดตั้ง (หรือตั้ง `HOS_SOURCE=bms`) แล้วให้ผู้ใช้เปิดระบบจากเมนูใน HOSxP
ระบบไม่ต้องใช้ผู้ใช้ MySQL ของ HOSxP — รายละเอียด ข้อจำกัด และการทดสอบด้วย session จริง (`npm run check-bms`) อยู่ที่ [docs/BMS-API.md](docs/BMS-API.md)

ฐานบันทึกการติดตามใช้ได้ทั้ง MySQL/MariaDB และ PostgreSQL (`FU_DB_TYPE=pg`)

ใช้ลิงก์เดียวกับหลายโรงพยาบาลได้ (`BMS_HOSPITAL_CODE=*`) — แต่ละโรงพยาบาลอ่าน HOSxP ของตน ค่าตั้งและบันทึกแยกกันด้วยรหัสสถานพยาบาล

รันบน container / BMS Developer Portal ด้วย `Dockerfile` ใน repo — ตั้งค่าทั้งหมดผ่าน environment variables ดู [docs/DEPLOY-CONTAINER.md](docs/DEPLOY-CONTAINER.md)

---

## อัปเกรดจากเวอร์ชันก่อน

- **ติดตั้งที่ใช้ `.env` อยู่แล้ว** (เช่น รพ.เขาสวนกวาง): ใช้ `.env` เดิมได้ — เพิ่มไฟล์ `config/site.json` โดยคัดลอกจาก `config/examples/khaosuankwang.site.json` (หรือตัวอย่างอื่นแล้วแก้ค่า)
- **ตารางจากเวอร์ชัน PHP** (`missed_appt_followup`, `rpst_geo`) ใช้ต่อได้ทันที ระบบเพิ่มคอลัมน์ `created_by` และตารางใหม่ให้เอง

## ปัญหาที่พบบ่อย

| อาการ | สาเหตุ / วิธีแก้ |
|---|---|
| ภาษาไทยเพี้ยนเมื่อบันทึก | server ตั้ง `skip-character-set-client-handshake` — ระบบสั่ง `SET NAMES` ให้แล้ว ถ้ายังเพี้ยนให้แจ้งปัญหา |
| แผนที่ขึ้น "Access blocked" | OpenStreetMap ต้องการ Referer — อย่าตั้ง proxy ให้ลบ header `Referer` |
| `ECONNREFUSED` | ไม่มี MySQL รอที่ host/พอร์ตนั้น — ตรวจพอร์ตใน `my.ini` |
| `Access denied for user 'x'@'IP'` | สร้างผู้ใช้ MySQL ให้ตรงกับ IP ในข้อความ (คือ IP ที่ server เห็นจริง) |

---

## สำหรับนักพัฒนา

```bash
npm run dev         # รันแบบรีโหลดอัตโนมัติ
npm run typecheck
```

```
src/
  server.ts       แอปหลัก + โหมดติดตั้ง (สลับได้โดยไม่ต้องรีสตาร์ท)
  setup.ts        API หน้าติดตั้งครั้งแรก
  config.ts       โหลด config/settings.json + config/site.json + .env
  db.ts           การเชื่อมต่อ (UTF-8 และ TIS-620), สร้างตาราง, audit log
  hossrc.ts       แหล่งข้อมูล HOSxP แบบกลาง (MySQL ตรง / BMS API) — SQL ใช้ได้ทั้ง MySQL และ PostgreSQL
  bms.ts          BMS Session API client (PasteJSON, /api/sql)
  sites.ts        ค่าตั้งรายโรงพยาบาล + เดาค่าจาก HOSxP อัตโนมัติ
  settings.ts     หน้า "ตั้งค่าโรงพยาบาล"
  auth.ts         login / logout / CSRF / ตรวจสิทธิ์ซ้ำ
  hosxpAuth.ts    ตรวจบัญชี opduser
  report.ts       สรุปผลหน้าหลัก + CSV
  api.ts          popup รายคน, บันทึกการติดตาม, พิกัดหมุด
  appt.ts         นิยามสถานะนัด + จับคู่ รพ.สต.
  params.ts, util.ts, tz.ts
  scripts/        add-user, check-hosxp-login, check-bms
views/            หน้า EJS (escape อัตโนมัติ)
public/           JS/CSS ฝั่งเบราว์เซอร์
sql/              คำสั่ง SQL สำหรับผู้ดูแลฐานข้อมูล
config/examples/  ตัวอย่างไฟล์ตั้งค่า
deploy/           ตัวอย่างตั้งค่า reverse proxy
docs/             ภาพหน้าจอ
```

## สัญญาอนุญาต

MIT License — ดูไฟล์ [LICENSE](LICENSE)
