# Studio Heitor Macks (SHM)

Agendamento online do estúdio: site para clientes, painel do admin, tela "Minha agenda" do barbeiro e a API v1 para o app.
Next.js 16 (App Router), Postgres no Neon (Drizzle), e-mails pelo Resend. Gerenciador de pacotes: **pnpm**.

## Rodar

```bash
pnpm install
pnpm dev          # http://localhost:3000, banco do .env
```

## API e testes

- Contrato: `app/doc/api/openapi.yaml` (OpenAPI 3.1). Base `/api/v1`, JSON, login por cookie (site) ou `Authorization: Bearer <token>` (app).
- Erros sempre em `{ "error": { "code", "message", "fields"? } }`.
- O banco de teste é o branch `teste` do Neon, configurado no `.env.test` (fora do git).

```bash
pnpm test         # testes de domínio (node:test), uns 5 minutos
pnpm test:server  # servidor de teste na porta 3100, com o banco de teste (deixe rodando)
pnpm test:api     # zera e semeia o banco de teste e roda a coleção Postman contra a porta 3100
```

A coleção é gerada: a fonte é `tests/api/requests.mjs` e `tests/api/build-collection.mjs` grava `tests/api/shm-api-v1.postman_collection.json` (o `pnpm test:api` já faz isso).

Migrações: `drizzle/`. Para o banco de teste, `pnpm test:migrate`; para o principal, `node node_modules/drizzle-kit/bin.cjs migrate` (usa o `.env`).

## Documentação

- `app/doc/PENDENCIAS.md`: o que ainda falta fazer, por prioridade.
- `app/doc/MAPEAMENTO_SISTEMAS.md`: mapa do sistema, regras de negócio e riscos.
- `app/doc/specs/` e `app/doc/plans/`: desenho e plano da API v1.

## Branches: homolog → main

- `main` é a produção: cada push nela publica o site na Vercel.
- `homolog` é onde os ajustes são juntados e conferidos antes de ir para a `main`. Nasceu da `main` em 2026-12-01.
- Fluxo de um ajuste:

  ```bash
  git checkout homolog && git pull
  git checkout -b fix/nome-do-ajuste      # trabalhar e commitar aqui
  git checkout homolog && git merge fix/nome-do-ajuste && git push
  # conferir (pnpm dev com o .env.local, banco dev); estando certo:
  git checkout main && git pull && git merge homolog && git push
  ```

  Também dá para levar a `homolog` para a `main` por um Pull Request no GitHub (`homolog` → `main`), como no PR #1.
- Depois de ir para a `main`, as duas devem ficar no mesmo commit. Para conferir: `git fetch && git diff origin/main origin/homolog` (vazio = iguais). Se um merge pelo GitHub criar um commit só na `main`, leve-o para a `homolog` com `git push origin origin/main:homolog`.
- A homolog ainda **não tem site próprio funcionando**: a Vercel gera um deploy de preview a cada push nela, mas os previews não têm variáveis de ambiente, então as páginas que usam o banco dão erro. Por enquanto a conferência é local. Para ter a homolog online: branch `homolog` no Neon e variáveis de *Preview* na Vercel só para a branch `homolog` (`DATABASE_URL`, `APP_URL`, `CRON_SECRET`, chaves VAPID; sem a `RESEND_API_KEY` de produção, para nenhum cliente real receber e-mail de teste).

## Produção (Vercel)

- Projeto `shm` na Vercel, publicado em https://shm-eta.vercel.app (deploy pelo CLI: `vercel deploy --prod`).
- Variáveis só no ambiente de produção: `DATABASE_URL`, `RESEND_API_KEY`, `MARKETING_EMAIL_FROM`, `APP_URL`, `CRON_SECRET`. Admin é quem tem `role = admin` no banco (o antigo `ADMIN_EMAILS` foi removido em 18/12/2026).
- Marketing: cron da Vercel em `vercel.json`, todo dia às 12:00 UTC (9h em Brasília), chamando `GET /api/marketing/executar` com o `CRON_SECRET`. O temporizador interno (`instrumentation.ts`) só roda fora da Vercel.
- Lembrete ao cliente: Vercel Schedules `lembretes` em `vercel.json`, a cada 15 minutos (no Hobby cada rodada pode atrasar até 15 min), chamando `GET /api/lembretes/executar` com o `CRON_SECRET`. Liga e escolhe a antecedência em Configurações → Lembrete ao cliente. Para rodar à mão: `curl -H "Authorization: Bearer $CRON_SECRET" <site>/api/lembretes/executar` (resposta `{"sent": N}`). Fora da Vercel não há temporizador para o lembrete.
- `.vercelignore` impede o envio de `.env*` e `.data/`.
