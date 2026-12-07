# โหมด SPA (Shared pod) — BMS Developer Portal / HOSxP Marketplace

ระบบมี 2 แบบ ใช้โค้ดคำนวณและหน้าจอชุดเดียวกัน (`src/`, `views/`, `public/`)

| | Dedicated Pod (Node server) | Shared (SPA) |
|---|---|---|
| ทำงานที่ | เซิร์ฟเวอร์ Node (Docker / on-prem) | เบราว์เซอร์ของผู้ใช้ (ไฟล์ static) |
| อ่าน HOSxP | BMS API (ฝั่งเซิร์ฟเวอร์) หรือ MySQL ตรง | BMS API จากเบราว์เซอร์ ด้วย session ของผู้ใช้ |
| บันทึกการติดตาม / หมุด / ค่าตั้ง / ผู้ดูแล / log | ฐาน MySQL/PostgreSQL ของระบบ | **ตาราง `ksk_*` ในฐาน HOSxP ของแต่ละโรงพยาบาล** — อ่านด้วย `/api/sql`, เขียนด้วย `/api/rest/{table}` |
| เข้าระบบ | เปิดจาก HOSxP / รหัส HOSxP / บัญชีสำรอง | เปิดจาก HOSxP เท่านั้น |
| build | `npm run build:server` (Dockerfile) | `npm run build` → `dist/index.html` |

## ตั้งค่าบน portal

1. หน้าแอป → **ภาพรวม → แพลตฟอร์มที่ใช้รันแอป → Shared (SPA)** (portal build ด้วย `npm run build` แล้วใช้โฟลเดอร์ `dist/`)
2. ลงทะเบียนสิทธิ์ตารางใน HOSxP Marketplace
   - **อ่าน+เขียน:** `ksk_missed_appt_followup`, `ksk_rpst_geo`, `ksk_access_log`, `ksk_site_config`, `ksk_site_admin`
   - **อ่านอย่างเดียว:** ตาราง HOSxP ที่ใช้ทำรายงาน `oapp`, `ovst`, `clinic_visit`, `clinic`, `patient`, `patient_relation_address`, `patient_line_token`, `thaiaddress`, `hospcode`, `opdscreen`, `lab_head`, `lab_order`, `lab_items`, `opitemrece`, `drugitems`, `ovstdiag`
3. แต่ละโรงพยาบาล: ผู้ดูแลฐานข้อมูล HOSxP สร้างตารางจากหน้า **ตารางที่ต้องใช้** ในแอป
   (หรือไฟล์ `sql/hosxp_tables_mysql.sql` / `sql/hosxp_tables_postgresql.sql`) — BMS API ไม่อนุญาตคำสั่ง CREATE แอปจึงสร้างเองไม่ได้
4. ผู้ดูแลคนแรกของแต่ละโรงพยาบาล: หน้า **ตารางที่ต้องใช้** มีคำสั่ง SQL เพิ่มผู้ดูแล (ใส่รหัสของผู้ที่เปิดหน้านั้นให้แล้ว) ให้ผู้ดูแลฐานข้อมูลรันพร้อมคำสั่งสร้างตาราง — ผู้ใช้ทั่วไปขอสิทธิ์เองไม่ได้

ก่อนสร้างตาราง ระบบยังเปิดดูรายงานได้ แต่บันทึกการติดตาม/ปักหมุด/บันทึกค่าตั้งไม่ได้ (มีแถบแจ้งเตือนพร้อมลิงก์ไปหน้า DDL)

## การเขียนข้อมูล

`/api/sql` อ่านได้อย่างเดียว ระบบจึงเขียนผ่าน `/api/rest/{table}` (ได้เฉพาะตารางที่ Add-on มีสิทธิ์ READWRITE)

| งาน | คำขอ |
|---|---|
| เพิ่มบันทึกการติดตาม / log / ผู้ดูแล | `POST /api/rest/ksk_…` |
| แก้หมุด / ค่าตั้ง (มีแถวเดิม) | หาคีย์หลักด้วย `/api/sql` แล้ว `PUT /api/rest/ksk_…/{pk}` |
| ลบบันทึกการติดตาม / ผู้ดูแล | หาคีย์หลักด้วย `/api/sql` แล้ว `DELETE /api/rest/ksk_…/{pk}` |

ทุกตารางจึงมีคีย์หลักคอลัมน์เดียว (`id` หรือ `hospcode` ของ `ksk_site_config`) — ส่ง `Authorization: Bearer` ด้วย session ของผู้ใช้ ถ้าถูกปฏิเสธ (401/403) และ HOSxP ส่ง `marketplace-token` มากับ URL จะลองด้วย token นั้นอีกครั้ง

## ค่าตั้งตอน build (ไม่บังคับ)

ตั้งเป็น environment ของขั้นตอน build (ไม่มีความลับ — ทุกค่าอยู่ในเบราว์เซอร์)

| ตัวแปร | ค่าเริ่มต้น | ความหมาย |
|---|---|---|
| `VITE_TABLE_PREFIX` | `ksk_` | คำนำหน้าชื่อตารางในฐาน HOSxP |
| `VITE_SITE_PRESET` | `khaosuankwang` | ค่าตั้งสำเร็จรูปของ รพ.เขาสวนกวาง (11011) — รพ.อื่นระบบเดาจาก HOSxP |
| `VITE_BMS_HOSPITAL_CODE` | `*` | รหัสโรงพยาบาลที่ใช้ได้ (`*` = ทุกแห่ง) |
| `VITE_SITE_ADMINS` | ว่าง | ผู้ดูแลกำหนดล่วงหน้า `รหัสรพ:doctor_code` |
| `VITE_SITE_ALLOW_CLAIM` | `0` | `1` = เปิดปุ่ม "ขอเป็นผู้ดูแลคนแรก" (ปิดไว้ — ผู้ดูแลคนแรกเพิ่มด้วย SQL) |
| `VITE_CONTACT_ORG`, `VITE_CONTACT_NAME`, `VITE_CONTACT_PHONE`, `VITE_CONTACT_EMAIL`, `VITE_CONTACT_LINE`, `VITE_CONTACT_URL` | กลุ่มงานสุขภาพดิจิทัล รพ.เขาสวนกวาง · GitHub Issues | ช่องทางติดต่อผู้พัฒนาในหน้า "คู่มือ" |
| `VITE_BMS_PASTE_URL`, `VITE_BMS_URL_SUFFIXES` | ค่าของ hosxp.net | สำหรับทดสอบกับ BMS API จำลอง |

## ความปลอดภัย

- session ของ HOSxP เก็บใน `sessionStorage` ของแท็บนั้น (หายเมื่อปิดแท็บ) — ลบ `bms-session-id` ออกจาก URL ทันทีที่เปิด
- HN ส่งใน body ของคำขอ ไม่อยู่ใน URL · ทุกการเปิดดู/บันทึก/ลบ/ส่งออกบันทึกลง `ksk_access_log`
- สิทธิ์ผู้ดูแล/ผู้ใช้งานตรวจในโค้ดชุดเดียวกับโหมด Dedicated และข้อมูลจำกัดด้วยสิทธิ์ตารางของ Marketplace

## โครงสร้าง

```
spa/main.ts        เริ่มระบบ: session → ค่าโรงพยาบาล → บทบาท → render หน้า (EJS ในเบราว์เซอร์)
spa/server.ts      ส่ง fetch('api/...') เข้า handler เดิมของ src/api.ts, src/settings.ts
spa/fudb.ts        "ฐานบันทึกการติดตาม" = BMS API /api/sql ไปยังตาราง ksk_* ใน HOSxP
spa/shims/*        แทนโมดูล Node (fs, express, mysql2 ...) ตอน build ด้วย Vite
vite.config.ts     ค่า build
```
