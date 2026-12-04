# อ่านข้อมูล HOSxP ผ่าน BMS Session API

นอกจากต่อฐาน MySQL ของ HOSxP โดยตรง ระบบยังอ่านข้อมูลผ่าน **BMS Session API** ได้ด้วย
ผู้ใช้เปิดระบบจากเมนูใน HOSxP แล้ว HOSxP ส่ง `bms-session-id` มาให้ ระบบใช้ session นั้นอ่านข้อมูลด้วยสิทธิ์ของผู้ใช้คนนั้น

## ทำงานอย่างไร

```
HOSxP ──เปิด──▶ https://<ระบบ>/?bms-session-id=XXXX
                  │
                  ├─ GET https://hosxp.net/phapi/PasteJSON?Action=GET&code=XXXX
                  │     → bms_url (tunnel ของโรงพยาบาล), Bearer, ชื่อ/ตำแหน่ง, รหัสสถานพยาบาล, expired_second
                  ├─ ตรวจรหัสสถานพยาบาล + โดเมนของ bms_url
                  ├─ SELECT VERSION()  → รู้ว่าเป็น MySQL/MariaDB หรือ PostgreSQL
                  └─ เข้าสู่ระบบ แล้วตัด bms-session-id ออกจาก URL ทันที

หน้ารายงาน / popup ──▶ POST {bms_url}/api/sql  (Authorization: Bearer …, params แบบ :name)
บันทึกการติดตาม / log PDPA ──▶ ฐาน MySQL ของโรงพยาบาล (เหมือนเดิม)
```

| | ต่อ MySQL ตรง | BMS Session API |
|---|---|---|
| ผู้ใช้ MySQL ของ HOSxP | ต้องสร้าง (อ่านอย่างเดียว) | **ไม่ต้อง** |
| เปิดพอร์ตฐานข้อมูล HOSxP | ต้อง | **ไม่ต้อง** |
| การเข้าสู่ระบบ | รหัสผ่าน HOSxP (`opduser`) / บัญชีสำรอง | **เปิดจาก HOSxP** / บัญชีสำรอง |
| ฐาน HOSxP | MySQL / MariaDB | MySQL / MariaDB / **PostgreSQL** |
| อินเทอร์เน็ต | ไม่ต้อง | เครื่องที่รันระบบต้องเรียก `hosxp.net` และ tunnel ของโรงพยาบาลได้ |
| บันทึกการติดตาม | ฐาน MySQL ของโรงพยาบาล | ฐาน MySQL ของโรงพยาบาล (API อ่านอย่างเดียว เขียนตารางของระบบนี้ไม่ได้) |

## ตั้งค่า

**หน้าติดตั้ง:** ขั้นที่ 2 เลือก "ผ่าน BMS Session API" แล้ววาง `bms-session-id` (คัดลอกจาก URL ที่ HOSxP เปิด) เพื่อทดสอบ
ระบบอ่านรหัสสถานพยาบาลจาก session แล้วบันทึกไว้ ส่วน `bms-session-id` จะไม่ถูกบันทึก

**แบบ `.env`** (ระบบที่ติดตั้งแล้ว):

```ini
HOS_SOURCE=bms
BMS_HOSPITAL_CODE=12345          # รหัสสถานพยาบาลของโรงพยาบาลคุณ
AUTH_MODE=bms,local
# HOS_DB_HOST=...                # เว้นว่างได้ — ถ้ากรอก บัญชีสำรองจะอ่านข้อมูลผ่าน MySQL ได้ด้วย
```

ตัวเลือกอื่น: `BMS_URL_SUFFIXES` (ค่าเริ่มต้น `.hosxp.net`), `BMS_ALLOW_POSITIONS`, `BMS_TIMEOUT_MS` (ค่าเริ่มต้น 120000), `BMS_APP`

**เพิ่มเมนูใน HOSxP:** ตั้ง URL ของระบบ (เช่น `https://followup.example.go.th/`) ให้ HOSxP เปิดพร้อมพารามิเตอร์ `bms-session-id`

## ตรวจกับ session จริงก่อนใช้งาน

```bash
npm run check-bms
```

วาง `bms-session-id` เมื่อถูกถาม คำสั่งจะแสดง:
- ชนิดฐานข้อมูลจริง (ค่า `bms_database_type` อาจไม่ตรงกับความจริง)
- ตารางที่อ่านได้หรือไม่ได้ (เช่น ตารางที่อยู่ในรายการต้องห้ามของ API)
- จำนวนแถวและเวลาของ query หลัก

คำสั่งนี้ไม่แสดง Bearer token และไม่แสดงข้อมูลผู้ป่วย

## ความปลอดภัย

- Bearer (`bms_session_code`) เก็บใน session ฝั่งเซิร์ฟเวอร์เท่านั้น ไม่ส่งให้เบราว์เซอร์ ไม่เขียนลง log และไม่บันทึกลงไฟล์
- ไม่อ่านหรือเก็บ `auth_key`
- `bms-session-id` ถูกตัดออกจาก URL ทันทีหลังเข้าสู่ระบบ และถูกซ่อนใน log ข้อผิดพลาด
- รับเฉพาะ session ที่ `hospital_code` ตรงกับ `BMS_HOSPITAL_CODE` และ `bms_url` ต้องเป็น https ในโดเมนที่อนุญาต
- อายุการใช้งานอ่านจาก `expired_second` ทุกครั้ง เมื่อ session หมดหรือ API ตอบ 501 ระบบจะออกจากระบบและให้เปิดใหม่จาก HOSxP
- ตรวจ `MessageCode` ทุกคำตอบ (HTTP 200 ไม่ได้แปลว่าสำเร็จ)
- log PDPA ใช้ชื่อผู้ใช้รูปแบบ `<doctor_code>:<ชื่อ>` จาก session

## ข้อจำกัดและสิ่งที่ควรรู้ (ตามคู่มือ https://bms-session-dev.bmscloud.in.th)

- `/api/sql` รันได้เฉพาะคำสั่งอ่านทีละ 1 คำสั่ง อ้างอิงได้ไม่เกิน 20 ตารางต่อ query และหมดเวลาที่ 60 วินาที
- ตารางต้องห้าม: `opduser`, `opdconfig`, `sys_var`, `user_var`, `user_jwt` — ระบบนี้ไม่ใช้ตารางเหล่านี้ในโหมด BMS
- `value_type` ที่ใช้: `string`, `integer`, `float`, `date`, `datetime`
- **การปิดบังข้อมูล:** ถ้าไม่มี marketplace token (โหมด dev / เปิดเอง) ข้อมูลอ่อนไหวในผลของ `/api/sql` จะถูกปิดบังอัตโนมัติ — ชื่อ เบอร์โทร ที่อยู่ อาจแสดงเป็นค่าที่ถูกปิดบัง
- **ใช้งานจริง:** ต้องลงทะเบียนเป็น addon ใน Marketplace ผ่าน Developer Portal (Endpoint URL = URL ของระบบนี้) แล้วให้โรงพยาบาลเปิดใช้ — HOSxP จะเปิดระบบพร้อม `bms-session-id` ให้เอง
- พารามิเตอร์ที่ HOSxP แนบมาตอนเปิด (`marketplace_token`, `hxp_token`, `vn`, `hn`) ระบบตัดออกจาก URL ทันทีและไม่นำไปใช้เป็น credential
- หน้าหลักดึงนัดและการมาคลินิกของทั้งปีงบประมาณ (+1 ปีย้อนหลัง) ผ่าน tunnel ถ้าใช้เวลาเกิน 60 วินาที ให้เลือกช่วงวันที่สั้นลง
- ตอนเข้าระบบด้วยบัญชีสำรองในโหมดนี้ ถ้าไม่ได้ตั้ง MySQL สำรองไว้ ระบบจะเข้าได้แต่อ่านข้อมูลผู้ป่วยไม่ได้ (ต้องเปิดจาก HOSxP)
- แอปบนคลัสเตอร์ cloud (`*.kube.bmscloud.in.th`) ต่อฐาน HOSxP ในเครือข่ายโรงพยาบาลโดยตรงไม่ได้ ต้องอ่านผ่าน BMS API เท่านั้น

## SQL ที่ใช้ได้ทั้ง 2 ฐาน

คำสั่ง SQL ฝั่ง HOSxP ทั้งหมดเขียนแบบกลาง เพื่อให้ใช้ได้ทั้ง MySQL/MariaDB และ PostgreSQL:
- ไม่ใช้ backtick และไม่ใช้ฟังก์ชันวันที่ของฐาน (`CURDATE`, `DATE_SUB`, `TIMESTAMPDIFF`) — คำนวณวันที่ในโค้ดแล้วส่งเป็นพารามิเตอร์
- ไม่ใช้ `GROUP_CONCAT` / `SUBSTRING_INDEX` — เลือกค่าล่าสุดในโค้ด
- จับคู่นัดกับการมาคลินิกในโค้ด (`matchVisits()` ใน `src/appt.ts`)

ทดสอบแล้วด้วยข้อมูลสังเคราะห์ 400 คน / นัด 3,484 รายการ ผลรายงานของ 3 แบบ (MySQL ตรง, BMS API บน MariaDB, BMS API บน PostgreSQL) ตรงกันทุกค่า
