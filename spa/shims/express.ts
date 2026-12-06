/**
 * express จำลองในเบราว์เซอร์: Router() แค่เก็บเส้นทางไว้ แล้ว spa/server.ts เรียก handler เดียวกับฝั่งเซิร์ฟเวอร์
 * (ใช้โค้ด src/api.ts, src/settings.ts ชุดเดียวกันทั้งโหมด Dedicated และ SPA)
 */
export type Handler = (req: any, res: any, next: (e?: unknown) => void) => unknown;
export interface Route { method: 'GET' | 'POST'; path: string; handlers: Handler[] }
export interface SpaRouter { (req: any, res: any, next: any): void; routes: Route[]; get(p: string, ...h: Handler[]): void; post(p: string, ...h: Handler[]): void; use(...a: unknown[]): void }
export function Router(): SpaRouter {
  const routes: Route[] = [];
  const r = ((_req: any, _res: any, next: any) => next()) as SpaRouter;
  r.routes = routes;
  r.get = (path, ...handlers) => { routes.push({ method: 'GET', path, handlers }); };
  r.post = (path, ...handlers) => { routes.push({ method: 'POST', path, handlers }); };
  r.use = () => undefined;
  return r;
}
const pass = () => ((_req: any, _res: any, next: any) => next()) as Handler;
function express() { throw new Error('express app ใช้ไม่ได้ในโหมด SPA'); }
express.Router = Router;
express.json = pass;
express.urlencoded = pass;
express.static = pass;
export default express;
