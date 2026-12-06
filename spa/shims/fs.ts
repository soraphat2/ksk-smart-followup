/** ไฟล์ที่ฝังมากับ bundle (ค่าตั้งตัวอย่าง, geojson) — อ่านอย่างเดียว */
const raw = {
  ...import.meta.glob('../../config/examples/*.json', { eager: true, query: '?raw', import: 'default' }),
  ...import.meta.glob('../../data/*.geojson', { eager: true, query: '?raw', import: 'default' }),
} as Record<string, string>;
declare const __PUBLIC_FILES__: string[];
const norm = (p: string) => p.replace(/^.*?\/(config|data|public)\//, '$1/');
const FILES = new Map<string, string>(Object.entries(raw).map(([k, v]) => [norm(k), v]));
for (const f of __PUBLIC_FILES__) FILES.set('public/' + f, '');
const key = (f: string) => norm(String(f));
export const existsSync = (f: string) => FILES.has(key(f));
export function readFileSync(f: string): string {
  const v = FILES.get(key(f));
  if (v === undefined) throw Object.assign(new Error('ENOENT: ' + f), { code: 'ENOENT' });
  return v;
}
export const statSync = (f: string) => { readFileSync(f); return { mtimeMs: 0, size: FILES.get(key(f))!.length }; };
const ro = () => { throw new Error('เขียนไฟล์ไม่ได้ในโหมด SPA'); };
export const writeFileSync = ro, mkdirSync = ro;
export default { existsSync, readFileSync, statSync, writeFileSync, mkdirSync };
