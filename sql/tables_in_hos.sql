-- =====================================================================
-- เก็บตารางของระบบติดตามผู้ป่วยขาดนัดไว้ในฐาน hos ของ HOSxP
-- รันบน server HOSxP ด้วยบัญชีผู้ดูแล (ครั้งเดียว)
--
-- ใช้คำนำหน้า ksk_fu_ เพื่อไม่ให้ชื่อชนกับตารางของ HOSxP
-- ผู้ใช้ของระบบได้สิทธิ์ "เขียน" เฉพาะ 4 ตารางนี้ — ตารางอื่นของ HOSxP ยังอ่านอย่างเดียว
--
-- ตั้งค่าใน .env:
--   FU_DB_HOST=IP_SERVER_HOSXP
--   FU_DB_NAME=hos
--   FU_DB_USER=followup_ro        (ผู้ใช้เดียวกับ HOS_DB_USER ได้)
--   FU_DB_PASS=...
--   FU_TABLE_PREFIX=ksk_fu_
--   FU_AUTO_CREATE=0
--
-- หมายเหตุ: ถ้า MySQL ของ HOSxP เก่ากว่า 5.5.3 แล้วขึ้น error เรื่อง utf8mb4 ให้เปลี่ยน utf8mb4 เป็น utf8
-- =====================================================================
USE hos;

CREATE TABLE IF NOT EXISTS ksk_fu_missed_appt_followup (
  id INT AUTO_INCREMENT PRIMARY KEY,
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
  KEY idx_fy_hn (fy, hn)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='KSK: บันทึกการติดตามผู้ป่วยขาดนัด';

CREATE TABLE IF NOT EXISTS ksk_fu_rpst_geo (
  code VARCHAR(10) NOT NULL PRIMARY KEY,
  lat DOUBLE NOT NULL,
  lng DOUBLE NOT NULL,
  updated_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='KSK: พิกัดหมุด รพ.สต.';

CREATE TABLE IF NOT EXISTS ksk_fu_app_users (
  username VARCHAR(50) NOT NULL PRIMARY KEY,
  password_hash VARCHAR(100) NOT NULL,
  display_name VARCHAR(100) NOT NULL,
  active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='KSK: บัญชีสำรองของระบบติดตามผู้ป่วยขาดนัด';

CREATE TABLE IF NOT EXISTS ksk_fu_access_log (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(50) NULL,
  action VARCHAR(40) NOT NULL,
  hn VARCHAR(20) NULL,
  detail VARCHAR(255) NULL,
  ip VARCHAR(45) NULL,
  created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_hn (hn), KEY idx_user_time (username, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='KSK: log การเข้าถึงข้อมูลผู้ป่วย (PDPA)';

-- สิทธิ์เขียนเฉพาะ 4 ตาราง (เปลี่ยน IP ให้ตรงกับเครื่องที่รันระบบ)
GRANT SELECT, INSERT, UPDATE, DELETE ON hos.ksk_fu_missed_appt_followup TO 'followup_ro'@'IP_เครื่องที่รันระบบ';
GRANT SELECT, INSERT, UPDATE         ON hos.ksk_fu_rpst_geo             TO 'followup_ro'@'IP_เครื่องที่รันระบบ';
GRANT SELECT, INSERT, UPDATE         ON hos.ksk_fu_app_users            TO 'followup_ro'@'IP_เครื่องที่รันระบบ';
-- log: เขียนเพิ่มได้อย่างเดียว ลบ/แก้ไม่ได้ เพื่อให้ตรวจสอบย้อนหลังได้จริง
GRANT SELECT, INSERT                 ON hos.ksk_fu_access_log           TO 'followup_ro'@'IP_เครื่องที่รันระบบ';
FLUSH PRIVILEGES;
