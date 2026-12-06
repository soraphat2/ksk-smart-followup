/** เบราว์เซอร์มีผู้ใช้/โรงพยาบาลเดียวต่อแท็บ → เก็บค่าปัจจุบันไว้ตัวแปรเดียวพอ */
export class AsyncLocalStorage<T> {
  private s: T | undefined;
  run<R>(store: T, fn: () => R): R { this.s = store; return fn(); }
  getStore(): T | undefined { return this.s; }
}
export default { AsyncLocalStorage };
