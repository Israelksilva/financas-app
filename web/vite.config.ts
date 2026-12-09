import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const demo = (file: string) => fileURLToPath(new URL(`./demo/${file}`, import.meta.url));

// `vite build --mode demo` gera a versão sem servidor, publicada no GitHub Pages.
export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    mode === 'demo' && {
      name: 'entrada-demo',
      transformIndexHtml: { order: 'pre' as const, handler: (html: string) => html.replace('/src/main.tsx', '/demo/main.ts') },
    },
  ],
  base: mode === 'demo' ? '/financas-app/' : '/',
  // Não é um segredo: a demonstração não tem servidor, e auth.ts exige um valor em builds de produção.
  define: mode === 'demo' ? { 'process.env.JWT_SECRET': JSON.stringify('demo-publica-sem-servidor-nao-e-segredo') } : {},
  resolve: {
    alias: mode === 'demo'
      ? { 'node:sqlite': demo('sqlite.ts'), 'node:fs': demo('node.ts'), 'node:path': demo('node.ts'), express: demo('express.ts'), jsonwebtoken: demo('jwt.ts') }
      : {},
  },
  server: {
    port: 5173,
    proxy: { '/api': 'http://localhost:3333' },
  },
}));
