# Finanças — controle financeiro full stack

[![CI](https://github.com/Israelksilva/financas-app/actions/workflows/ci.yml/badge.svg)](https://github.com/Israelksilva/financas-app/actions/workflows/ci.yml)

**Demonstração:** https://israelksilva.github.io/financas-app/ (roda no navegador, sem servidor; os dados ficam só no seu aparelho).

Para atualizar a demonstração: `npm run build -w web -- --mode demo` e publique `web/dist` na branch `gh-pages`.

| Visão geral | Metas |
|---|---|
| ![Visão geral](docs/visao-geral.png) | ![Metas de economia](docs/metas.png) |

<img src="docs/celular.png" alt="Transações no celular" width="260">

**Stack:** React + TypeScript + Vite + Recharts (web) · Node 22.18+ + Express + SQLite nativo (`node:sqlite`) (API) · JWT.
Sem dependências nativas para compilar. O TypeScript do servidor roda direto no Node, sem etapa de build. Docker é opcional.

## Rodando

```bash
npm install
npm run seed   # opcional: cria usuário demo com 6 meses de dados
npm run dev    # API em :3333, web em http://localhost:5173
```

Usuário demo (criado pelo seed): `demo@demo.com` / `demo123`

## Testes

```bash
npm test           # API de ponta a ponta e leitura de extratos (node:test, banco temporário)
npm run typecheck  # checagem de tipos do servidor
```

O GitHub Actions roda os dois, mais o build do front, a cada push e pull request.

## Estrutura

```
server/src
  db.ts       schema SQLite (users, categories, transactions, budgets) + helpers
  auth.ts     JWT e middleware requireAuth
  routes.ts   rotas /api (auth, categorias, transações, recorrências, orçamentos, dashboard)
  accounts.ts contas, faturas de cartão e transferências
  util.ts     validação e helpers de data
  importers.ts parsers OFX/CSV e sugestão de categoria (funções puras)
  imports.ts  rotas de importação (pré-visualização, gravação, desfazer)
  goals.ts    metas de economia, aportes e cálculo de ritmo/previsão
  seed.ts     dados de demonstração
  backup.ts   cópia consistente do banco (VACUUM INTO)
  rateLimit.ts limite de tentativas no login/cadastro
  index.ts    servidor: API + front compilado, cabeçalhos de segurança, encerramento limpo
web/src
  api.ts      cliente HTTP tipado
  App.tsx     shell, abas e seletor de mês
  pages/      Login, Dashboard, Transactions, Accounts, Goals, Import, Recurrences, Categories, Profile
  components/ TransactionModal
Dockerfile, docker-compose.yml, fly.toml, .env.example   deploy
```

Valores são gravados em **centavos** (inteiros) no banco e expostos em reais na API.

## API

| Método | Rota | Descrição |
|---|---|---|
| POST | `/api/auth/register` | `{name, email, password}` → `{token, user}` (cria categorias padrão) |
| POST | `/api/auth/login` | `{email, password}` → `{token, user}` |
| GET | `/api/me` | usuário logado |
| PUT | `/api/me/password` | `{currentPassword, newPassword}` → `{token}`; encerra as outras sessões |
| DELETE | `/api/me` | `{password}`: apaga a conta e todos os dados |
| GET/POST | `/api/categories` | listar / criar `{name, type, color}` |
| PUT/DELETE | `/api/categories/:id` | editar / excluir |
| GET | `/api/transactions?month=YYYY-MM&type=&categoryId=&q=` | listar com filtros |
| POST | `/api/transactions` | `{type, amount, description, date, categoryId}` |
| PUT/DELETE | `/api/transactions/:id` | editar / excluir |
| GET | `/api/transactions/export?month=` | CSV (`;`, compatível com Excel BR) |
| GET | `/api/accounts` | contas com saldo; cartões trazem limite usado, fatura atual e anterior |
| POST/PUT | `/api/accounts[/:id]` | `{name, kind, color, initialBalance, creditLimit?, closingDay?, dueDay?, archived}` |
| DELETE | `/api/accounts/:id` | só se não tiver lançamentos (senão, arquive) |
| GET | `/api/accounts/:id/invoice?month=YYYY-MM` | fatura do cartão: período, vencimento, status, itens |
| GET | `/api/transfers?limit=` | transferências recentes |
| POST | `/api/transfers` | `{fromAccountId, toAccountId, amount, date, description, invoiceMonth?}` |
| DELETE | `/api/transfers/:id` | remover |
| POST | `/api/import/preview` | `{accountId, fileName, content, mapping?, invert?}` → linhas lidas, categoria sugerida e status (nova / já importada / possível duplicata / pagamento de fatura). Não grava nada |
| POST | `/api/import/commit` | `{accountId, fileName, format, rows[]}` → grava as linhas escolhidas num lote |
| GET | `/api/imports` | lotes importados recentes |
| DELETE | `/api/imports/:id` | desfaz o lote (apaga as transações dele) |
| GET | `/api/goals` | metas com valor guardado, %, ritmo, aporte mensal necessário, previsão e situação |
| POST/PUT | `/api/goals[/:id]` | `{name, target, targetDate?, color, icon, accountId?, archived}` |
| DELETE | `/api/goals/:id` | exclui a meta e os aportes (as transferências feitas continuam) |
| GET | `/api/goals/:id/contributions` | histórico de aportes e retiradas |
| POST | `/api/goals/:id/contributions` | `{amount, date, note, fromAccountId?}`: valor negativo = retirada. Com `fromAccountId`, cria também a transferência real |
| DELETE | `/api/goals/:id/contributions/:cid` | remove o registro e a transferência ligada a ele |
| GET | `/api/recurrences` | recorrências com próxima data e status |
| POST | `/api/recurrences` | `{type, amount, description, date, categoryId, frequency: weekly\|monthly\|yearly, endDate?}` |
| PUT | `/api/recurrences/:id` | `{amount, description, categoryId, endDate, active}`: vale para as próximas ocorrências |
| DELETE | `/api/recurrences/:id` | para de gerar; as transações já lançadas ficam |
| GET | `/api/budgets?month=` | orçamentos do mês com gasto e % |
| PUT | `/api/budgets` | upsert `{categoryId, month, limit}` |
| DELETE | `/api/budgets/:id` | remover |
| GET | `/api/dashboard?month=` | KPIs, alertas (≥80%), gastos por categoria, últimos 6 meses |

Todas exceto `/auth/*` exigem `Authorization: Bearer <token>`.

### Contas, cartões e faturas

- Toda transação e recorrência pertence a uma conta (`accountId`). Tipos: conta corrente, poupança, carteira, investimento e cartão de crédito.
- **Saldo** = saldo inicial + entradas − saídas + transferências recebidas − enviadas. O saldo de um cartão é negativo (é a dívida).
- **Transferências** só movem dinheiro entre contas e não entram como receita/despesa no dashboard.
- **Fatura**: a fatura do mês M fecha no `closingDay` de M e inclui as compras do dia seguinte ao fechamento anterior até ele. Vence no `dueDay` de M (se for depois do fechamento) ou de M+1. Status: aberta → fechada → paga / vencida.
- **Pagar fatura** = transferência da conta para o cartão com `invoiceMonth`, que marca a fatura como paga.
- Compras no cartão contam como despesa **na data da compra** (regime de competência), não na data em que a fatura é paga.
- Bancos já existentes são migrados ao iniciar: cada usuário ganha uma "Conta principal" e os lançamentos sem conta vão para ela.

### Metas de economia

- O progresso de uma meta é a soma dos **aportes** (positivos) e **retiradas** (negativas). Uma retirada não pode ser maior que o valor guardado.
- **Ritmo** = média mensal dos aportes dos últimos 90 dias.
- **Aporte necessário** = quanto falta ÷ meses de calendário até o prazo.
- **Situação**:
  - *no ritmo*: o ritmo cobre pelo menos 95% do necessário;
  - *abaixo do ritmo*;
  - *prazo vencido*;
  - *sem prazo*: a tela mostra a previsão de conclusão no ritmo atual;
  - *não iniciada*;
  - *concluída*.
- **Conta vinculada (opcional)**: se a meta tem uma conta onde o dinheiro fica (por exemplo, a poupança), o aporte pode criar a transferência real da conta de origem para ela. A retirada faz o caminho inverso. Excluir o aporte desfaz a transferência.

### Importação de extrato (OFX/CSV)

Fluxo em duas etapas: **pré-visualizar** (nada é gravado) e **importar** as linhas marcadas. Arquivos de exemplo em [`samples/`](samples).

- **OFX** (1.x SGML e 2.x XML): usa `DTPOSTED`, `TRNAMT`, `NAME`/`MEMO` e o `FITID` como identificador.
- **CSV**: detecta o separador (`;` `,` tab `|`), se há cabeçalho e quais colunas são data, descrição e valor, ou crédito e débito separados. Dá para corrigir as colunas na tela. Aceita valores como `1.234,56`, `-87.40`, `(45,00)` e `150,00 D`, e datas `dd/mm/aaaa`, `aaaa-mm-dd` e `dd/mm/aa`.
- **Codificação**: o navegador tenta UTF-8 e, se falhar, Windows-1252 (comum em bancos brasileiros).
- **Sinal invertido**: em CSV de cartão em que a maioria dos valores é positiva, os sinais são invertidos automaticamente (compras viram saídas). Há uma caixa na tela para mudar.
- **Duplicatas**:
  - *já importada*: mesmo `FITID` (OFX) ou mesmo data + valor + descrição (CSV).
  - *possível duplicata*: já existe na conta um lançamento de mesmo tipo e valor até 3 dias antes ou depois (por exemplo, gerado por uma recorrência). Vem desmarcada.
- **Pagamento de fatura** no extrato do cartão vem desmarcado, porque ele já é a transferência registrada na aba Contas.
- **Categoria sugerida**: primeiro pela mesma descrição no seu histórico, depois pela primeira palavra (por exemplo, "Uber …") e, por fim, por palavras-chave (ifood → Alimentação, drogaria → Saúde etc.).
- Estornos no cartão entram como **entrada** sem categoria. Ajuste a categoria se preferir.

### Como as recorrências funcionam

- A cada requisição autenticada, o servidor lança as ocorrências que já venceram (até hoje), sem precisar de cron.
- `recurrences.generated` conta quantas ocorrências já viraram transação. A n-ésima data é sempre calculada a partir da `start_date`, então um lançamento no dia 31 cai no último dia dos meses mais curtos e volta para o dia 31 depois.
- Cada transação gerada guarda o `recurrence_id` (ícone ↻ na lista). Se você excluir uma ocorrência, ela não é recriada.
- Ao pausar e depois retomar, as ocorrências do período pausado são puladas.

## Variáveis de ambiente (server)

| Variável | Padrão | Descrição |
|---|---|---|
| `NODE_ENV` | — | `production` liga a CSP, desliga o CORS e exige `JWT_SECRET` |
| `JWT_SECRET` | segredo de dev | **Obrigatório em produção**, com 32+ caracteres. Sem ele o servidor não sobe |
| `PORT` | 3333 | Porta em produção (convenção das plataformas) |
| `API_PORT` | 3333 | Porta em desenvolvimento (o `PORT` do ambiente de dev é do Vite) |
| `DB_PATH` | `data/financas.db` | Arquivo SQLite (`/data/financas.db` no Docker) |
| `STATIC_DIR` | `web/dist` | Front compilado servido pelo mesmo servidor |
| `TRUST_PROXY` | — | Número de proxies na frente do app (`1` atrás de Nginx, Fly etc.), para o limite de login usar o IP real |
| `BACKUP_DIR` / `KEEP` | `<pasta do banco>/backups` / 14 | Destino do backup e quantos manter |

## Produção e deploy

Em produção, um único processo Node serve a API em `/api` e o front compilado na mesma origem. Por isso não é preciso CORS nem um servidor web separado.

**O que vem ligado em produção:**
- Cabeçalhos de segurança: CSP, `X-Frame-Options` e `nosniff`.
- Limite de 20 tentativas a cada 15 minutos por IP no login, no cadastro e nas ações que pedem a senha.
- Recusa de subir sem um `JWT_SECRET` forte.
- `/api/health` checando o banco.
- Encerramento limpo no `SIGTERM`: termina as requisições e fecha o SQLite.
- Cache longo para os arquivos com hash (`/assets`) e `no-cache` no `index.html`.

> **SQLite = uma instância só.** O banco é um arquivo num volume. Rode uma única réplica e garanta que `/data` seja persistente. Para escalar horizontalmente seria preciso trocar por Postgres.

### Sem Docker (VPS ou máquina própria)

```bash
npm ci && npm run build
NODE_ENV=production JWT_SECRET=$(openssl rand -hex 32) DB_PATH=/var/lib/financas/financas.db npm start
```
Coloque atrás de um proxy com HTTPS (Caddy, Nginx) e defina `TRUST_PROXY=1`.

### Docker Compose

```bash
cp .env.example .env          # preencha JWT_SECRET (openssl rand -hex 32)
docker compose up -d --build  # http://localhost:3333
docker compose logs -f
```
Os dados ficam no volume `financas-data`. O container roda como usuário sem privilégios (`node`). O entrypoint só ajusta a posse de `/data`, para funcionar também com volumes que a plataforma monta como root.

### Fly.io (com volume persistente, região São Paulo)

```bash
fly launch --no-deploy --copy-config   # escolha um nome único (atualiza o app = "..." no fly.toml)
fly volumes create financas_data --size 1 --region gru
fly secrets set JWT_SECRET=$(openssl rand -hex 32)
fly deploy
```
O `fly.toml` já configura o volume em `/data`, o health check, o HTTPS forçado e a parada automática da máquina quando ociosa. Outras plataformas com Docker e disco persistente (Render com disk, Railway com volume) funcionam com o mesmo `Dockerfile`: monte o disco em `/data` e defina `JWT_SECRET`.

### Backup

```bash
npm run backup                              # local: data/backups/financas-<data>.db
docker compose exec app npm run backup      # Docker: grava em /data/backups dentro do volume
fly ssh console -C "sh -c 'cd /app/server && npm run backup'"   # Fly.io
```
`VACUUM INTO` gera uma cópia consistente mesmo com o app no ar. Por padrão mantém os 14 backups mais recentes. Para levar uma cópia para fora do servidor: `docker compose cp app:/data/backups ./backups`. Para restaurar, pare o app e substitua `/data/financas.db` pelo backup.

## Próximos passos (roadmap)

- ~~Transações recorrentes~~ ✅
- ~~Múltiplas contas/cartões~~ ✅
- ~~Metas de economia~~ ✅
- ~~Importação de extrato (CSV/OFX)~~ ✅
- ~~Dockerfile + deploy~~ ✅
