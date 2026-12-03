/**
 * ตรวจว่าบัญชี HOSxP หนึ่งบัญชีใช้ login ระบบนี้ได้หรือไม่ (ใช้ตอนติดตั้งครั้งแรก)
 *   npm run check-hosxp -- <loginname>
 * ไม่แสดงค่า hash หรือรหัสผ่านออกมา
 */
import '../tz';
import readline from 'node:readline';
import { authCfg, loadConfig } from '../config';
import { initDb } from '../db';
import { fetchStaff, isAllowed, passwebMatches } from '../hosxpAuth';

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
  const login = process.argv[2];
  if (!login) { console.error('ใช้: npm run check-hosxp -- <loginname>'); process.exit(1); }
  const s = await fetchStaff(login);
  if (!s) { console.log(`✗ ไม่พบ loginname "${login}" ในตาราง opduser (หรือพบซ้ำมากกว่า 1 แถว)`); return; }
  console.log(`✓ พบบัญชี: ${s.loginname} — ${s.name || '(ไม่มีชื่อ)'}`);
  const pw = s.passweb.trim();
  console.log(`  passweb: ${pw === '' ? 'ว่าง ✗' : /^[0-9a-fA-F]{32}$/.test(pw) ? `รูปแบบ MD5 (${pw === pw.toUpperCase() ? 'ตัวพิมพ์ใหญ่' : 'ตัวพิมพ์เล็ก'}) ✓` : `ไม่ใช่ MD5 (ยาว ${pw.length} ตัว) ✗ — ต้องปรับวิธีตรวจรหัสผ่าน`}`);
  console.log(`  สถานะ: ${s.disabled ? 'ถูกปิดการใช้งาน (account_disable = Y) ✗' : 'ใช้งานอยู่ ✓'}`);
  if (authCfg.allowGroups.length) console.log(`  กลุ่ม (${authCfg.groupColumn}): "${s.group}"`);
  console.log(`  สิทธิ์ใช้ระบบนี้: ${isAllowed(s) ? 'มี ✓' : 'ไม่มี ✗ (ไม่อยู่ใน HOSXP_ALLOW_USERS / HOSXP_ALLOW_GROUPS)'}`);
  const p = await askHidden('ใส่รหัสผ่าน HOSxP ของบัญชีนี้เพื่อทดสอบ (Enter = ข้าม): ');
  if (p) {
    const m = passwebMatches(s.passweb, p);
    console.log(m.utf8 || m.tis620 ? `  รหัสผ่าน: ตรง ✓ (${m.utf8 ? 'UTF-8' : 'TIS-620'})` : '  รหัสผ่าน: ไม่ตรง ✗');
  }
}
main().then(() => process.exit(0)).catch(e => { console.error('ผิดพลาด:', e instanceof Error ? e.message : e); process.exit(1); });
