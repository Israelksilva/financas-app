// O mínimo do Router do Express que as rotas usam.
type Handler = (req: any, res: any, next: () => void) => void;
type Layer = { method?: string; pattern?: RegExp; keys: string[]; handler: any };

export function Router() {
  const stack: Layer[] = [];

  function handle(req: any, res: any, done: () => void) {
    let i = 0;
    const next = () => {
      const layer = stack[i++];
      if (!layer) return done();
      if (!layer.method) return layer.handler.handle ? layer.handler.handle(req, res, next) : layer.handler(req, res, next);
      const m = layer.method === req.method && layer.pattern!.exec(req.path);
      if (!m) return next();
      req.params = Object.fromEntries(layer.keys.map((k, n) => [k, decodeURIComponent(m[n + 1])]));
      layer.handler(req, res, next);
    };
    next();
  }

  const route = (method: string) => (path: string, handler: Handler) => {
    const keys: string[] = [];
    const pattern = new RegExp('^' + path.replace(/:(\w+)/g, (_, k) => (keys.push(k), '([^/]+)')) + '/?$');
    stack.push({ method, pattern, keys, handler });
  };

  function dispatch(url: string, init: RequestInit): Response {
    const parsed = new URL(url, 'http://demo');
    const headers = new Headers(init.headers);
    const req = {
      method: (init.method ?? 'GET').toUpperCase(),
      path: parsed.pathname,
      query: Object.fromEntries(parsed.searchParams),
      body: init.body ? JSON.parse(String(init.body)) : {},
      headers: { authorization: headers.get('authorization') ?? undefined },
      params: {},
    };
    let status = 200;
    let body: string | null = null;
    const out = new Headers();
    const res = {
      status(code: number) { status = code; return res; },
      setHeader(k: string, v: unknown) { out.set(k, String(v)); },
      json(data: unknown) { out.set('Content-Type', 'application/json'); body = JSON.stringify(data); return res; },
      send(data: string) { body = data; return res; },
      end() { return res; },
    };
    try {
      handle(req, res, () => res.status(404).json({ error: 'Rota não encontrada' }));
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: 'Erro interno' });
    }
    return new Response(status === 204 ? null : body, { status, headers: out });
  }

  return {
    get: route('GET'), post: route('POST'), put: route('PUT'), delete: route('DELETE'),
    use: (handler: any) => { stack.push({ keys: [], handler }); },
    handle, dispatch,
  };
}
