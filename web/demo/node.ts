// `node:fs` e `node:path` não fazem nada no navegador.
export const mkdirSync = () => {};
export const dirname = (p: string) => p;
export const resolve = (p: string) => p;
