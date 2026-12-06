-- KSK Smart Follow-up — ตารางที่ต้องสร้างเพิ่มในฐาน HOSxP (PostgreSQL)
-- รันโดยผู้ดูแลฐานข้อมูล HOSxP · ใช้ IF NOT EXISTS จึงรันซ้ำได้ · ระบบอ่าน/เขียนตารางเหล่านี้ผ่าน BMS API
-- (ต้องลงทะเบียนตารางเหล่านี้เป็น "อ่าน+เขียน" ใน HOSxP Marketplace ของ Add-on นี้)

-- ksk_missed_appt_followup: บันทึกการติดตามผู้ป่วยขาดนัด — เพิ่มแถวใหม่ทุกครั้งที่กด "บันทึกการติดตาม" (ลบได้เฉพาะผู้บันทึก/ผู้ดูแล)
CREATE TABLE IF NOT EXISTS "ksk_missed_appt_followup" (
    id SERIAL PRIMARY KEY,
    hospcode VARCHAR(10) NOT NULL DEFAULT '',
    fy SMALLINT NOT NULL,
    hn VARCHAR(20) NOT NULL,
    followup_date DATE NOT NULL,
    method VARCHAR(40) NOT NULL,
    result VARCHAR(60) NOT NULL,
    new_appt_date DATE NULL,
    staff VARCHAR(100) NULL,
    note VARCHAR(500) NULL,
    created_by VARCHAR(50) NULL,
    created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS "ksk_fu_h_fy_hn" ON "ksk_missed_appt_followup" (hospcode, fy, hn);

-- ksk_rpst_geo: พิกัดหมุดหน่วยบริการ (รพ.สต.) บนแผนที่ — ผู้ดูแลระบบปักหมุด
CREATE TABLE IF NOT EXISTS "ksk_rpst_geo" (
    id SERIAL PRIMARY KEY,
    hospcode VARCHAR(10) NOT NULL DEFAULT '',
    code VARCHAR(10) NOT NULL,
    lat DOUBLE PRECISION NOT NULL,
    lng DOUBLE PRECISION NOT NULL,
    updated_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (hospcode, code));

-- ksk_access_log: บันทึกการเข้าถึงข้อมูลผู้ป่วย (PDPA audit trail) — เพิ่มแถวเท่านั้น
CREATE TABLE IF NOT EXISTS "ksk_access_log" (
    id BIGSERIAL PRIMARY KEY,
    hospcode VARCHAR(10) NOT NULL DEFAULT '',
    username VARCHAR(50) NULL,
    action VARCHAR(40) NOT NULL,
    hn VARCHAR(20) NULL,
    detail VARCHAR(255) NULL,
    ip VARCHAR(45) NULL,
    created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS "ksk_log_hn" ON "ksk_access_log" (hn);
CREATE INDEX IF NOT EXISTS "ksk_log_user_time" ON "ksk_access_log" (username, created_at);
CREATE INDEX IF NOT EXISTS "ksk_log_h_time" ON "ksk_access_log" (hospcode, created_at);

-- ksk_site_config: ค่าตั้งของโรงพยาบาล (คลินิก / LAB / ยา / พื้นที่) — 1 แถวต่อโรงพยาบาล
CREATE TABLE IF NOT EXISTS "ksk_site_config" (
    hospcode VARCHAR(10) NOT NULL PRIMARY KEY,
    site_json TEXT NOT NULL,
    source VARCHAR(10) NOT NULL DEFAULT 'manual',
    updated_by VARCHAR(50) NULL,
    updated_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP);

-- ksk_site_admin: รายชื่อผู้ดูแลระบบของโรงพยาบาล
CREATE TABLE IF NOT EXISTS "ksk_site_admin" (
    id SERIAL PRIMARY KEY,
    hospcode VARCHAR(10) NOT NULL,
    user_key VARCHAR(60) NOT NULL,
    display_name VARCHAR(120) NULL,
    added_by VARCHAR(50) NULL,
    added_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (hospcode, user_key));
