/** โหมด SPA: ไม่มี cookie session ของเซิร์ฟเวอร์ จึงไม่ใช้ CSRF token */
export const csrfToken = (_req?: unknown) => '';
export const checkCsrf = (_req: unknown, _res: unknown, next: () => void) => next();
