# รันบน container (BMS Developer Portal / Kubernetes / Docker)

repo มี `Dockerfile` พร้อมใช้: build TypeScript แล้วรันด้วย Node.js 22 (ผู้ใช้ `node` ไม่ใช่ root) ที่พอร์ต **3000**
มี `GET /healthz` ตอบ `ok` สำหรับ liveness/readiness probe

## สิ่งสำคัญ

- **พื้นที่ใน pod ไม่ถาวร** — อย่าใช้หน้าติดตั้ง `/setup` (ค่าจะหายเมื่อ pod รีสตาร์ท) ให้ตั้งค่าทั้งหมดผ่าน environment variables
- **จำนวน pod = 1** — session เก็บในหน่วยความจำของ pod ถ้ามีหลาย pod ผู้ใช้จะหลุดจากระบบสลับไปมา
- **ฐานบันทึกการติดตาม** (MySQL/MariaDB) ต้องเชื่อมต่อได้จาก pod — ใช้ฐานที่แพลตฟอร์มสร้างให้ หรือฐานของโรงพยาบาลที่เปิดให้คลัสเตอร์เข้าถึง
- pod ต้องออกอินเทอร์เน็ตไป `hosxp.net` และ `*.hosxp.net` ได้ (BMS Session API)

## Environment variables

ค่าที่จำเป็น (โหมด BMS Session API):

```ini
HOS_SOURCE=bms
BMS_HOSPITAL_CODE=*                 # * = ทุกโรงพยาบาล (ดู docs/BMS-API.md หัวข้อ "ลิงก์เดียวใช้ได้หลายโรงพยาบาล")
AUTH_MODE=bms,local
SESSION_SECRET=<สุ่มยาว 64 ตัวขึ้นไป>
COOKIE_SECURE=1                     # เปิดผ่าน https
TRUST_PROXY=true                    # อยู่หลัง ingress (เข้าถึง pod ได้ทาง ingress เท่านั้น)

FU_DB_TYPE=mysql                    # mysql (MySQL/MariaDB) หรือ pg (PostgreSQL)
FU_DB_HOST=...
FU_DB_PORT=3306                     # PostgreSQL ใช้ 5432 (ถ้าไม่ระบุ ระบบใช้ 5432 ให้เอง)
FU_DB_NAME=ksk_followup
FU_DB_USER=...
FU_DB_PASS=...
FU_DB_SSL=1                         # ฐาน MySQL 8 ของพอร์ทัล (caching_sha2_password) ต้องเชื่อมต่อแบบ TLS

SITE_PRESET=khaosuankwang           # หรือ SITE_JSON=<JSON / base64>
```

สร้าง `SESSION_SECRET`:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

ค่าโรงพยาบาล (คลินิก, รหัส LAB, ยาคลินิกความดัน, พื้นที่ รพ.สต.) ใช้ได้ 2 แบบ:
- `SITE_PRESET=<ชื่อ>` → อ่าน `config/examples/<ชื่อ>.site.json` ที่อยู่ใน repo (เพิ่มไฟล์ของโรงพยาบาลคุณใน repo ได้)
- `SITE_JSON=<JSON>` → ใส่ JSON ทั้งก้อน หรือ base64 ของ JSON (ทับค่าจาก `SITE_PRESET`)

```bash
# แปลงไฟล์เป็น base64 (Windows PowerShell)
[Convert]::ToBase64String([IO.File]::ReadAllBytes("site.json"))
```

## ถ้า login แล้วขึ้น "คำขอไม่ถูกต้อง (CSRF)"

เบราว์เซอร์ไม่ได้รับ cookie ของ session เพราะ `COOKIE_SECURE=1` แต่ระบบมองไม่เห็นว่าคำขอมาทาง https
ดู log ของ pod จะมีบรรทัด `⚠ COOKIE_SECURE=1 แต่ระบบเห็นคำขอเป็น http ...` แล้วแก้อย่างใดอย่างหนึ่ง:
- ตั้ง `TRUST_PROXY=true` (proxy หลายชั้น)
- หรือ `COOKIE_SECURE=0` (cookie ยังเดินทางผ่าน https ตามปกติ แต่ไม่มีธง Secure)

## ใช้ PostgreSQL เป็นฐานบันทึกการติดตาม

ตั้ง `FU_DB_TYPE=pg` แล้วใส่ `FU_DB_HOST/PORT/NAME/USER/PASS` ของฐาน PostgreSQL (เช่น ฐานที่สร้างจากหน้า Databases ของพอร์ทัล)
ระบบสร้างตาราง 5 ตาราง + index ให้เองตอนเริ่มทำงาน — ผู้ใช้ฐานต้องมีสิทธิ์ CREATE ใน schema
ถ้าฐานบังคับ TLS ให้ตั้ง `FU_DB_SSL=1` (หน้าติดตั้ง `/setup` ยังรองรับเฉพาะ MySQL — ใช้ environment variables แทน)

## ถ้า log ขึ้น "caching_sha2_password ... needs the server's RSA public key"

ฐานเป็น MySQL 8 ที่ใช้ `caching_sha2_password` ให้ตั้ง `FU_DB_SSL=1` (เข้ารหัสการเชื่อมต่อด้วย TLS — แนะนำ)
ถ้า server ไม่เปิด TLS ค่อยใช้ `FU_DB_ALLOW_PUBKEY=1` แทน (ขอ public key จาก server ภายในเครือข่ายคลัสเตอร์)

## บัญชีสำรองของผู้ดูแล

ตารางของระบบสร้างอัตโนมัติเมื่อเริ่มทำงาน (`FU_AUTO_CREATE=1` ค่าเริ่มต้น) ส่วนบัญชีสำรองเพิ่มจากเครื่องที่เชื่อมฐานเดียวกันได้:

```bash
npm run add-user -- admin "ผู้ดูแลระบบ"
```

## Docker บนเครื่องตัวเอง

```bash
docker build -t ksk-followup .
docker run -d -p 3000:3000 --env-file .env ksk-followup
```
