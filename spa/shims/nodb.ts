/** โหมด SPA ไม่ต่อฐานข้อมูลตรง (ทุกอย่างผ่าน BMS API) — โมดูลเหล่านี้ห้ามถูกเรียกใช้ */
const no = () => { throw new Error('โหมด SPA ไม่รองรับการต่อฐานข้อมูลโดยตรง'); };
export const createPool = no;
export class Pool { constructor() { no(); } }
export const types = { getTypeParser: () => (v: unknown) => v };
export const decode = no;
export default { createPool, Pool, types, decode };
