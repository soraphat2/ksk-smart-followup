const hex = (n: number) => Array.from(globalThis.crypto.getRandomValues(new Uint8Array(n)), b => b.toString(16).padStart(2, '0')).join('');
export const randomBytes = (n: number) => ({ toString: () => hex(n) });
export const randomUUID = () => globalThis.crypto.randomUUID();
export default { randomBytes, randomUUID };
