-- =====================================================================
-- 1) รันบนเซิร์ฟเวอร์ HOSxP (IP_SERVER_HOSXP — เปลี่ยนเป็น IP จริง) ด้วยบัญชีผู้ดูแล
--    สร้างผู้ใช้ "อ่านอย่างเดียว" เฉพาะตารางที่ระบบนี้ใช้
--    เปลี่ยน 'IP_เครื่องที่รันระบบ' และรหัสผ่านให้เหมาะสม
-- =====================================================================
CREATE USER 'followup_ro'@'IP_เครื่องที่รันระบบ' IDENTIFIED BY 'เปลี่ยนเป็นรหัสผ่านยาว-ๆ';
GRANT SELECT ON hos.oapp                     TO 'followup_ro'@'IP_เครื่องที่รันระบบ';
GRANT SELECT ON hos.ovst                     TO 'followup_ro'@'IP_เครื่องที่รันระบบ';
GRANT SELECT ON hos.clinic                   TO 'followup_ro'@'IP_เครื่องที่รันระบบ';
GRANT SELECT ON hos.clinic_visit             TO 'followup_ro'@'IP_เครื่องที่รันระบบ';
GRANT SELECT ON hos.patient                  TO 'followup_ro'@'IP_เครื่องที่รันระบบ';
GRANT SELECT ON hos.patient_line_token       TO 'followup_ro'@'IP_เครื่องที่รันระบบ';
GRANT SELECT ON hos.patient_relation_address TO 'followup_ro'@'IP_เครื่องที่รันระบบ';
GRANT SELECT ON hos.thaiaddress              TO 'followup_ro'@'IP_เครื่องที่รันระบบ';
GRANT SELECT ON hos.opdscreen                TO 'followup_ro'@'IP_เครื่องที่รันระบบ';
GRANT SELECT ON hos.ovstdiag                 TO 'followup_ro'@'IP_เครื่องที่รันระบบ';
GRANT SELECT ON hos.opitemrece               TO 'followup_ro'@'IP_เครื่องที่รันระบบ';
GRANT SELECT ON hos.drugitems                TO 'followup_ro'@'IP_เครื่องที่รันระบบ';
GRANT SELECT ON hos.lab_head                 TO 'followup_ro'@'IP_เครื่องที่รันระบบ';
GRANT SELECT ON hos.lab_order                TO 'followup_ro'@'IP_เครื่องที่รันระบบ';
GRANT SELECT ON hos.lab_items                TO 'followup_ro'@'IP_เครื่องที่รันระบบ';
-- สำหรับ login ด้วยบัญชี HOSxP: ให้อ่านได้ "เฉพาะคอลัมน์" ที่ใช้ตรวจ (ไม่เห็นข้อมูลอื่นใน opduser)
-- ถ้าตั้ง HOSXP_ALLOW_GROUPS ให้เพิ่มคอลัมน์กลุ่ม (ค่าเริ่มต้น groupname) เข้าไปในวงเล็บด้วย
GRANT SELECT (loginname, passweb, name, account_disable, groupname) ON hos.opduser TO 'followup_ro'@'IP_เครื่องที่รันระบบ';
FLUSH PRIVILEGES;

-- หมายเหตุ: หน้าติดตั้ง (/setup) สร้างคำสั่งชุดนี้ให้อัตโนมัติ พร้อม IP ที่ server เห็นจริง


-- =====================================================================
-- 2) รันบนเครื่องที่จะเก็บข้อมูลบันทึกการติดตาม (แนะนำ: server เดียวกับ HOSxP)
--    ระบบ/หน้าติดตั้งจะสร้างตารางให้เอง (มีตารางเดิมจากเวอร์ชัน PHP ก็ใช้ต่อได้)
-- =====================================================================
CREATE DATABASE IF NOT EXISTS ksk_followup CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'followup_app'@'IP_เครื่องที่รันระบบ' IDENTIFIED BY 'เปลี่ยนเป็นรหัสผ่านยาว-ๆ';
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX ON ksk_followup.* TO 'followup_app'@'IP_เครื่องที่รันระบบ';
FLUSH PRIVILEGES;
