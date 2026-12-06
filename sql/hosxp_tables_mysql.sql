-- KSK Smart Follow-up — ตารางที่ต้องสร้างเพิ่มในฐาน HOSxP (MySQL / MariaDB)
-- รันโดยผู้ดูแลฐานข้อมูล HOSxP · ใช้ IF NOT EXISTS จึงรันซ้ำได้ · ระบบอ่าน/เขียนตารางเหล่านี้ผ่าน BMS API
-- (ต้องลงทะเบียนตารางเหล่านี้เป็น "อ่าน+เขียน" ใน HOSxP Marketplace ของ Add-on นี้)

-- ksk_missed_appt_followup: บันทึกการติดตามผู้ป่วยขาดนัด — เพิ่มแถวใหม่ทุกครั้งที่กด "บันทึกการติดตาม" (ลบได้เฉพาะผู้บันทึก/ผู้ดูแล)
CREATE TABLE IF NOT EXISTS `ksk_missed_appt_followup` (
    id INT AUTO_INCREMENT PRIMARY KEY,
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
    created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
    KEY idx_fy_hn (fy, hn),
    KEY idx_h_fy_hn (hospcode, fy, hn)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ksk_rpst_geo: พิกัดหมุดหน่วยบริการ (รพ.สต.) บนแผนที่ — ผู้ดูแลระบบปักหมุด
CREATE TABLE IF NOT EXISTS `ksk_rpst_geo` (
    id INT AUTO_INCREMENT PRIMARY KEY,
    hospcode VARCHAR(10) NOT NULL DEFAULT '',
    code VARCHAR(10) NOT NULL,
    lat DOUBLE NOT NULL,
    lng DOUBLE NOT NULL,
    updated_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_geo_hosp (hospcode, code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ksk_access_log: บันทึกการเข้าถึงข้อมูลผู้ป่วย (PDPA audit trail) — เพิ่มแถวเท่านั้น
CREATE TABLE IF NOT EXISTS `ksk_access_log` (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    hospcode VARCHAR(10) NOT NULL DEFAULT '',
    username VARCHAR(50) NULL,
    action VARCHAR(40) NOT NULL,
    hn VARCHAR(20) NULL,
    detail VARCHAR(255) NULL,
    ip VARCHAR(45) NULL,
    created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
    KEY idx_hn (hn), KEY idx_user_time (username, created_at), KEY idx_h_time (hospcode, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ksk_site_config: ค่าตั้งของโรงพยาบาล (คลินิก / LAB / ยา / พื้นที่) — 1 แถวต่อโรงพยาบาล
CREATE TABLE IF NOT EXISTS `ksk_site_config` (
    hospcode VARCHAR(10) NOT NULL PRIMARY KEY,
    site_json MEDIUMTEXT NOT NULL,
    source VARCHAR(10) NOT NULL DEFAULT 'manual',
    updated_by VARCHAR(50) NULL,
    updated_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ksk_site_admin: รายชื่อผู้ดูแลระบบของโรงพยาบาล
CREATE TABLE IF NOT EXISTS `ksk_site_admin` (
    id INT AUTO_INCREMENT PRIMARY KEY,
    hospcode VARCHAR(10) NOT NULL,
    user_key VARCHAR(60) NOT NULL,
    display_name VARCHAR(120) NULL,
    added_by VARCHAR(50) NULL,
    added_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_admin_hosp (hospcode, user_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
