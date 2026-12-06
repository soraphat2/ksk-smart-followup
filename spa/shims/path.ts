const clean = (parts: string[]) => {
  const out: string[] = [];
  for (const p of parts.join('/').split('/')) {
    if (!p || p === '.') continue;
    if (p === '..') out.pop(); else out.push(p);
  }
  return '/' + out.join('/');
};
export const join = (...p: string[]) => clean(p);
export const resolve = (...p: string[]) => clean(p);
export const basename = (p: string) => String(p).split('/').pop() || '';
export const dirname = (p: string) => clean([String(p), '..']);
export const relative = (from: string, to: string) => (String(to).startsWith(from) ? String(to).slice(from.length).replace(/^\//, '') : to);
export const sep = '/';
export default { join, resolve, basename, dirname, relative, sep };
