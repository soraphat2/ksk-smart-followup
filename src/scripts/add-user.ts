/**
 * เพิ่ม/เปลี่ยนรหัสผ่านผู้ใช้
 *   npm run add-user -- <username> "<ชื่อที่แสดง>"
 *   npm run add-user -- <username> --disable      (ปิดการใช้งาน)
 */
import '../tz';
import readline from 'node:readline';
import bcrypt from 'bcryptjs';
import { loadConfig } from '../config';
import { ensureFu, fu, initDb, T } from '../db';

function askHidden(prompt: string): Promise<string> {
  return new Promise(resolve => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const anyRl = rl as unknown as { _writeToOutput: (s: string) => void; output: NodeJS.WriteStream };
    let muted = false;
    anyRl._writeToOutput = (s: string) => { if (!muted) anyRl.output.write(s); };
    rl.question(prompt, ans => { rl.close(); process.stdout.write('\n'); resolve(ans); });
    muted = true;
  });
}

async function main() {
  loadConfig();
  await initDb();
  const [username, arg2] = process.argv.slice(2);
  if (!username || !/^[A-Za-z0-9._-]{3,50}$/.test(username)) {
    console.error('ใช้: npm run add-user -- <username> "<ชื่อที่แสดง>"   (username: a-z 0-9 . _ - ยาว 3–50)');
    process.exit(1);
  }
  const st = await ensureFu();
  if (!st.ready) throw new Error('เชื่อมฐานข้อมูล ksk_followup ไม่ได้: ' + st.error);
  if (arg2 === '--disable') {
    await fu.query(`UPDATE ${T.users} SET active = 0 WHERE username = ?`, [username]);
    console.log(`ปิดการใช้งาน ${username} แล้ว`);
    return;
  }
  const display = (arg2 ?? username).trim().slice(0, 100);
  const p1 = await askHidden('รหัสผ่าน (อย่างน้อย 10 ตัว): ');
  if (p1.length < 10) throw new Error('รหัสผ่านสั้นเกินไป');
  const p2 = await askHidden('ยืนยันรหัสผ่าน: ');
  if (p1 !== p2) throw new Error('รหัสผ่านไม่ตรงกัน');
  const hash = await bcrypt.hash(p1, 12);
  await fu.query(`INSERT INTO ${T.users} (username, password_hash, display_name, active) VALUES (?, ?, ?, 1)
                  ON DUPLICATE KEY UPDATE password_hash = VALUES(password_hash), display_name = VALUES(display_name), active = 1`,
    [username, hash, display]);
  console.log(`บันทึกผู้ใช้ ${username} (${display}) เรียบร้อย`);
}

main().then(() => process.exit(0)).catch(e => { console.error('ผิดพลาด:', e instanceof Error ? e.message : e); process.exit(1); });
