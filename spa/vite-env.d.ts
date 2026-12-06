/// <reference types="vite/client" />
declare module 'ejs/ejs.min.js' { const ejs: { render(tpl: string, data: Record<string, unknown>): string }; export default ejs; }
