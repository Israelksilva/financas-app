import express from 'express';
import cors from 'cors';
import { existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { router } from './routes.ts';
import { db } from './db.ts';
import { rateLimit } from './rateLimit.ts';

const isProd = process.env.NODE_ENV === 'production';
const app = express();

app.disable('x-powered-by');
// Atrás de proxy (Fly, Render, Nginx…) para req.ip ser o IP real do cliente.
if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY);

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  if (isProd) {
    res.setHeader('Content-Security-Policy',
      "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'");
  }
  next();
});

// Em produção o front é servido pela mesma origem, então CORS só é necessário em dev.
if (!isProd) app.use(cors());
app.use(express.json({ limit: '10mb' })); // extratos podem ser grandes

app.get('/api/health', (_req, res) => {
  try {
    db.prepare('SELECT 1').get();
    res.json({ ok: true });
  } catch {
    res.status(503).json({ ok: false });
  }
});
app.use('/api/auth', rateLimit({ windowMs: 15 * 60_000, max: 20 })); // contra força bruta no login
app.use('/api/me', rateLimit({ windowMs: 15 * 60_000, max: 20 })); // senha atual também é alvo de força bruta
app.use('/api', router);
app.use('/api', (_req, res) => res.status(404).json({ error: 'Rota não encontrada' }));

// Front-end compilado (web/dist) — usado em produção / Docker.
const staticDir = resolve(process.env.STATIC_DIR ?? join(import.meta.dirname, '../../web/dist'));
if (existsSync(join(staticDir, 'index.html'))) {
  app.use('/assets', express.static(join(staticDir, 'assets'), { immutable: true, maxAge: '1y' }));
  app.use(express.static(staticDir, { index: false, maxAge: '1h' }));
  // SPA: qualquer outra rota GET devolve o index.html
  app.get('*', (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(join(staticDir, 'index.html'));
  });
} else if (isProd) {
  console.warn(`Front-end não encontrado em ${staticDir}; servindo só a API.`);
}

app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'Arquivo muito grande' });
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'JSON inválido' });
  console.error(err);
  res.status(500).json({ error: 'Erro interno' });
});

// Em produção segue a convenção PORT das plataformas; em dev usa API_PORT
// (o PORT do ambiente de dev pertence ao Vite).
const port = Number((isProd ? process.env.PORT : process.env.API_PORT) ?? 3333);
const server = app.listen(port, () =>
  console.log(isProd ? `Servidor rodando na porta ${port}` : `API rodando em http://localhost:${port}/api`));

// Encerramento limpo (docker stop envia SIGTERM): termina requisições e fecha o SQLite.
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    console.log(`${signal} recebido, encerrando…`);
    server.close(() => {
      db.close();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  });
}
