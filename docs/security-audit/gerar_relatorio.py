"""Gera docs/security-audit/relatorio-auditoria-seguranca.pdf.

Uso (a partir desta pasta):
    uv venv --python 3.12 .venv && uv pip install --python .venv/bin/python reportlab matplotlib pypdf pypdfium2
    .venv/bin/python gerar_relatorio.py

Os achados ficam em FINDINGS / STRENGTHS / ISSUES abaixo: edite-os e rode de novo.
"""

from __future__ import annotations

import datetime as dt
import textwrap
from pathlib import Path
from xml.sax.saxutils import escape

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
from reportlab.lib import colors  # noqa: E402
from reportlab.lib.enums import TA_CENTER  # noqa: E402
from reportlab.lib.pagesizes import A4  # noqa: E402
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet  # noqa: E402
from reportlab.lib.units import cm  # noqa: E402
from reportlab.platypus import (  # noqa: E402
    BaseDocTemplate,
    CondPageBreak,
    Frame,
    Image,
    KeepTogether,
    NextPageTemplate,
    PageBreak,
    PageTemplate,
    Paragraph,
    Spacer,
    Table,
    TableStyle,
)

HERE = Path(__file__).resolve().parent
OUT = HERE / "relatorio-auditoria-seguranca.pdf"
BUILD = HERE / "_build"
BUILD.mkdir(exist_ok=True)

PROJECT = "Studio Heitor Macks (SHM)"
REPORT_NAME = f"Relatório de Auditoria de Segurança — {PROJECT}"
DATE = dt.date.today()
SCOPE_REF = "branch homolog, commit 8da5c14"

# ---------------------------------------------------------------- paleta
SEV = {
    "Crítica": "#B91C1C",
    "Alta": "#EA580C",
    "Média": "#D97706",
    "Baixa": "#2563EB",
    "Informativa": "#6B7280",
}
STRONG = "#059669"
INK = colors.HexColor("#111827")
MUTED = colors.HexColor("#4B5563")
LINE = colors.HexColor("#E5E7EB")
SOFT = colors.HexColor("#F9FAFB")

CATEGORIES = [
    ("C1", "Banco sem tranca (isolamento)"),
    ("C2", "Permissão definida no navegador"),
    ("C3", "IDOR"),
    ("C4", "Chaves expostas"),
    ("C5", "Inputs sem tratamento (XSS)"),
]

# ---------------------------------------------------------------- achados
FINDINGS = [
    {
        "id": "A1",
        "sev": "Alta",
        "cat": "C2",
        "title": "Páginas de Marketing protegidas só no layout: o conteúdo é renderizado para quem não tem login",
        "where": [
            ("app/admin/marketing/layout.tsx", "12", 'await requireAdmin("/admin/marketing");'),
            ("app/admin/marketing/page.tsx", "21", "const { templates, rules, dispatches, settings, customers } = await getMarketingData();"),
            ("app/admin/marketing/historico/page.tsx", "28, 44, 134", "const { dispatches, customers } = await getMarketingData(); ... {customer.name}"),
            ("app/admin/marketing/channel-settings.tsx", "24", "const data = await getMarketingData();"),
            ("app/_lib/marketing.ts", "347-355", "export async function getMarketingData() { const db = await readDb(); ... }"),
        ],
        "why": (
            "As quatro páginas de /admin/marketing (início, e-mails, mensagens, histórico) não chamam "
            "requireAdmin: a única checagem está no layout, e getMarketingData() não confere quem pede. No "
            "Next.js o layout não impede que o segmento da página rode e entre no payload RSC (guia oficial "
            "node_modules/next/dist/docs/01-app/02-guides/authentication.md, seção \"Layouts and auth checks\"). "
            "Verificado no servidor de teste (porta 3100, banco de teste): um GET anônimo em "
            "/admin/marketing/historico devolve 200 com o NEXT_REDIRECT do layout e também o conteúdo da "
            "página (\"Nenhum envio registrado ainda.\", filtros); o mesmo vale para /admin/marketing, "
            "/emails e /mensagens. Com envios gravados, saem nomes dos clientes, templates, regras e "
            "contagem de consentimentos. O filtro ?q= compara com nome, e-mail e telefone (linha 44), então "
            "serve para testar se um e-mail ou telefone está na base."
        ),
        "impact": "Vazamento sem login de dados pessoais (LGPD) e da configuração de marketing. As Server Actions dessas telas continuam protegidas (assertAdmin), então só há leitura, sem escrita.",
        "fix": "Chamar await requireAdmin(...) em cada page.tsx de /admin/marketing e/ou mover a checagem para getMarketingData() (DAL). Opcional: um teste que faça GET anônimo e confira que o HTML não traz o conteúdo da página.",
    },
    {
        "id": "M1",
        "sev": "Média",
        "cat": "C1",
        "title": "Barbeiro consegue colocar qualquer cliente no próprio escopo e abrir a ficha completa dele",
        "where": [
            ("app/admin/agenda/nova/page.tsx", "26-27", "// Barbeiro marca para qualquer cliente ... getCustomerPicklist()"),
            ("app/_lib/customers.ts", "287-291", "getCustomerPicklist(): todos os clientes ativos (id, nome, telefone)"),
            ("app/_lib/domain/bookings.ts", "284, 296, 302", "bookByAdmin: aceita data passada e qualquer customerId com papel cliente"),
            ("app/_lib/customers.ts", "211", "return byUser.has(u.id) || u.createdBy === scope.userId;"),
            ("app/_lib/customers.ts", "279-281", "scopedCustomersSql: exists(reserva com ele), sem filtrar cancelled_at"),
        ],
        "why": (
            "Pelo desenho, o barbeiro só vê na ficha (e-mail, observações, chat) os clientes que atendeu ou "
            "cadastrou. Só que \"Nova reserva\" lista todos os clientes do estúdio, bookByAdmin aceita "
            "qualquer cliente e datas passadas (sem aviso ao cliente se \"avisar\" ficar desmarcado), e a "
            "regra da ficha conta qualquer reserva com ele, inclusive cancelada. Basta marcar e cancelar uma "
            "reserva para qualquer cliente passar a ser \"dele\"."
        ),
        "impact": "Barbeiro passa a ver e-mail, observações internas e histórico com ele, a editar nome/telefone/observação e a conversar pelo chat com qualquer cliente, fora do escopo previsto em access.ts.",
        "fix": "Para o escopo da ficha, contar só reservas realizadas (ou não canceladas), igual ao modo \"lista\"; impedir que barbeiro marque em data passada; ou limitar a busca do barbeiro aos clientes do escopo dele mais o cadastro de um novo.",
    },
    {
        "id": "M2",
        "sev": "Média",
        "cat": "C2",
        "title": "ADMIN_EMAILS dá papel de admin a um e-mail que nunca foi verificado",
        "where": [
            ("app/_lib/roles.ts", "22-29", 'if (user.role === "admin" || admins.includes(user.email)) return "admin";'),
            ("app/_lib/user-filters.ts", "10", 'const emails = (process.env.ADMIN_EMAILS ?? "").split(",")...'),
            ("app/_lib/domain/account.ts", "72-102", "registerCustomer: cria a conta sem confirmar o e-mail"),
            ("app/_lib/domain/account.ts", "105-126", "updateOwnProfile: troca o e-mail sem confirmação"),
        ],
        "why": (
            "Qualquer conta cujo e-mail esteja em ADMIN_EMAILS vira admin. Como o cadastro e a troca de "
            "e-mail não exigem confirmação, alguém que cadastre (ou mude para) um endereço da lista que "
            "ainda não tem conta ganha o painel inteiro. Só é explorável quando: ADMIN_EMAILS está definido "
            "no ambiente E um dos e-mails listados não tem conta, ou o dono trocou de e-mail. O README diz "
            "que a variável não é usada na produção (não deu para conferir a Vercel daqui); ela está "
            "definida no .env.local (banco dev, cópia da produção) e no .env.test."
        ),
        "impact": "Elevação de cliente anônimo para admin (acesso a todos os dados e configurações) quando a condição acima vale.",
        "fix": "Remover o atalho ADMIN_EMAILS (o papel já está no banco) ou aceitá-lo só para contas com e-mail verificado; checar na inicialização que a variável não está definida em produção.",
    },
    {
        "id": "B1",
        "sev": "Baixa",
        "cat": "C5",
        "title": 'href="{{variável}}" nos templates aceita valor do cliente sem checar o esquema da URL',
        "where": [
            ("app/_lib/email-html.ts", "34", r"const SAFE_HREF = /^(https?:\/\/|mailto:|tel:|\{\{\s*[a-z_]+\s*\}\})/i;"),
            ("app/_lib/email-html.ts", "113-115", "renderHtmlTemplate: troca {{var}} por escapeHtml(valor), sem validar o esquema"),
            ("app/_lib/marketing.ts", "90-91, 300-306", "renderEmailBody(template.body, valuesFor(user, ...))"),
            ("app/_lib/marketing-template.ts", "9-10", '{ key: "nome" ... }, { key: "primeiro_nome" ... }  (o cliente escolhe o próprio nome)'),
        ],
        "why": (
            "O sanitizador aceita href=\"{{nome}}\"; na hora do envio a variável vira o nome do cliente "
            "(só com HTML escapado). Um cliente chamado \"javascript:alert(1)\" faz o e-mail sair com "
            "href=\"javascript:alert(1)\" (reproduzido com o próprio sanitizeHtml + renderHtmlTemplate). "
            "Condições: um admin precisa criar um template com href de variável, e a maioria dos clientes "
            "de e-mail bloqueia javascript:. A prévia do painel usa valores de exemplo, então não pega isso."
        ),
        "impact": "Link malicioso dentro de um e-mail legítimo do estúdio (phishing ou javascript: em clientes de e-mail permissivos).",
        "fix": "Em href, aceitar só {{link_agendamento}}, ou validar o valor final (https?:, mailto:, tel:) depois da troca e descartar o atributo se não passar.",
    },
    {
        "id": "B2",
        "sev": "Baixa",
        "cat": "C4",
        "title": "Sem Resend configurado, o link de redefinição de senha (token válido) vai para o log da produção",
        "where": [
            ("app/_lib/password-reset.ts", "45-49", 'log(`[redefinir-senha] E-mail não configurado. Link para ${user.email}: ${link}`);'),
        ],
        "why": (
            "Se RESEND_API_KEY ou MARKETING_EMAIL_FROM faltar na produção, cada \"esqueci minha senha\" grava "
            "no log o link com o token em claro (console.error). Quem lê os logs da Vercel pode tomar "
            "qualquer conta, inclusive a de admin, pedindo a redefinição."
        ),
        "impact": "Tomada de conta por quem tem acesso aos logs, enquanto o e-mail estiver mal configurado.",
        "fix": "Em produção, não registrar o link: logar só que o envio falhou. Opcional: checagem na inicialização que falhe se o provedor de e-mail não estiver configurado em produção.",
    },
    {
        "id": "I1",
        "sev": "Informativa",
        "cat": "C4",
        "title": "Segredos de produção e cópias de dados em texto puro na pasta local",
        "where": [
            (".env", "-", "DATABASE_URL (produção), RESEND_API_KEY, VAPID_PRIVATE_KEY (valores não reproduzidos)"),
            (".env.local", "-", "VERCEL_OIDC_TOKEN, DATABASE_URL (branch dev)"),
            (".data/env.local.antes-branch-dev", "-", "VERCEL_OIDC_TOKEN, ADMIN_EMAILS; permissão 644"),
            (".data/backup-producao-2026-11-27-contas-teste.json", "-", "dados tirados da produção; permissão 644"),
            (".data/contas-teste-producao.txt", "-", "senhas de contas já apagadas da produção (app/doc/PENDENCIAS.md:67)"),
        ],
        "why": (
            "Nada disso está no git (.gitignore:34, .env*) nem vai para a Vercel (.vercelignore:2-4), e o "
            "histórico de 248 commits está limpo. O risco é local: backup, sincronização na nuvem ou "
            "malware na máquina expõem a senha do banco de produção e a chave do Resend, e o banco do "
            "\"dev\" é uma cópia dos dados reais."
        ),
        "impact": "Comprometimento da produção se a máquina ou um backup dela vazar.",
        "fix": "Apagar os arquivos obsoletos em .data/, chmod 600 no que ficar, tirar do .env as credenciais de produção (usar vercel env pull só quando precisar migrar) e trocar as senhas se a máquina já foi copiada para outro lugar.",
    },
    {
        "id": "I2",
        "sev": "Informativa",
        "cat": "C4",
        "title": ".playwright-cli/ fora do .gitignore (472 logs não rastreados)",
        "where": [(".gitignore", "-", "sem entrada para .playwright-cli/ (o .vercelignore já tem)")],
        "why": "A varredura não achou tokens nem cookies nesses logs, mas eles registram telas e consoles do app logado; um git add . os levaria ao repositório.",
        "impact": "Risco de publicar dados de sessão ou pessoais por acidente.",
        "fix": "Adicionar .playwright-cli/ ao .gitignore.",
    },
    {
        "id": "I3",
        "sev": "Informativa",
        "cat": "C1",
        "title": "Isolamento só na aplicação, sem defesa em profundidade no banco",
        "where": [("app/_lib/db.ts", "282", "new Pool({ connectionString: process.env.DATABASE_URL, max: 5 })")],
        "why": "Todo o acesso usa um único papel do Postgres, sem RLS. Hoje os filtros da aplicação estão corretos (ver pontos fortes); o risco é uma consulta futura esquecer o filtro, como no A1.",
        "impact": "Nenhum hoje; aumenta o estrago de um bug futuro.",
        "fix": "Opcional: concentrar o acesso a dados num DAL que exija o usuário/escopo, ou RLS no Neon para as tabelas de clientes.",
    },
]

STRENGTHS = [
    ("Sessões", "Token aleatório de 32 bytes guardado só como SHA-256; cookie httpOnly, SameSite=Lax e Secure em produção.", "app/_lib/sessions.ts:17-27; app/_lib/auth.ts:16-25"),
    ("API v1: autenticação", "Os 17 handlers de /api/v1 passam por handle(); as rotas privadas chamam requireAuth/requireBarber; as rotas de cliente exigem o papel cliente.", "app/_lib/api/auth.ts:7-23; app/api/v1/**"),
    ("API v1: CSRF", "Segunda barreira: escrita com cookie vinda de outra origem é recusada.", "app/_lib/api/http.ts:28-39"),
    ("IDOR: reservas", "Cancelar e remarcar buscam por id E user_id; outra pessoa recebe not_found.", "app/_lib/domain/bookings.ts:163-166, 173-178, 214-217"),
    ("IDOR: disponibilidade", "rescheduleOf só vale para reserva do próprio usuário logado.", "app/_lib/domain/catalog.ts:48-52"),
    ("IDOR: presença", "setAttendanceFor confere se a reserva é do profissional do barbeiro; senão, not_found.", "app/_lib/domain/barber.ts:175-182"),
    ("Escopo da equipe", "Cancelar, remarcar, editar cliente, chat e histórico do barbeiro passam pelo Scope (inScope / getCustomer / scopedCustomersSql).", "app/_lib/reservations.ts:70-72, 93; app/_lib/customer-actions.ts:35, 45; app/_lib/chat.ts:107-111; app/_lib/history.ts:119"),
    ("Server Actions de admin", "Todas as ações administrativas conferem o papel no servidor (assertAdmin/requireAdminUser); a interface escondida por papel tem um equivalente no backend.", "customer-, catalog-, marketing-, settings-, admin-profile-actions.ts"),
    ("Páginas", "Todas as páginas protegidas têm checagem no servidor (requireAdmin, requireMenu, requireUser, requireBarberPage), exceto as de Marketing (A1).", "app/admin/**/page.tsx; app/(painel)/**; app/barbeiro/page.tsx"),
    ("Exportações e upload", "CSV e upload conferem admin; o upload valida a imagem pelos bytes iniciais e gera nome aleatório; a leitura exige nome por regex (sem path traversal).", "app/api/admin/exportar/*/route.ts:11-12; app/_lib/marketing-images.ts:9, 21-35"),
    ("Cron", "Comparação em tempo constante; sem CRON_SECRET a rota recusa (503) em vez de abrir.", "app/_lib/cron-auth.ts:7-15"),
    ("SQL", "Drizzle com parâmetros em todas as consultas; sql.raw só com nomes de tabela e coluna do próprio código.", "app/_lib/db.ts:372, 444, 451, 467"),
    ("Senhas e login", "scrypt com salt e timingSafeEqual; hash de mentira contra enumeração; bloqueio por e-mail; limite de cadastro por IP; token de redefinição com hash, uso único e validade de 1 h.", "app/_lib/passwords.ts; app/_lib/domain/account.ts:27-102; app/_lib/password-reset.ts"),
    ("Redirecionamento", "safeNext aceita só caminhos internos (sem //).", "app/_lib/auth.ts:46-50"),
    ("XSS no front", "Nenhum dangerouslySetInnerHTML com dado cru; a prévia e o editor passam por sanitizeHtml, que barrou 16 payloads testados (onerror, javascript:, svg, comentários, atributos quebrados).", "app/admin/marketing/templates/template-form.tsx:240; rich-text-editor.tsx:92, 119; app/_lib/email-html.ts:82-103"),
    ("XSS em e-mails", "Toda interpolação nos e-mails do sistema passa por esc(); redes sociais só https://; chat renderizado como texto pelo React.", "app/_lib/email-templates/layout.ts:83-160; app/_lib/settings-actions.ts:141"),
    ("Segredos", "Nenhum segredo no código rastreado nem no histórico do git; .env* fora do git e da Vercel; só a chave pública VAPID chega ao navegador; nenhum default ${VAR:-...}.", ".gitignore:34; .vercelignore:2-4; app/_lib/push/dispatch.ts:57"),
    ("Scripts", "Os scripts de teste se recusam a rodar contra a produção.", "scripts/criar-contas-teste.ts:14-20; scripts/test-reset.ts:36-43"),
    ("SSRF (push)", "Endpoint de push só https, sem porta e de hosts conhecidos.", "app/_lib/push/dispatch.ts:45-53"),
]

METHOD = [
    ("Stack detectada", "Next.js 16.3 (App Router, Server Components e Server Actions), React 19, TypeScript; Postgres no Neon via Drizzle ORM e pg; autenticação própria (sessão em tabela, cookie shm_sessao ou Bearer); e-mail pelo Resend; Web Push; deploy na Vercel (vercel.json, sem Docker, CI, Helm nem Terraform)."),
    ("C1 · Banco sem tranca", "Um estúdio só (sem multi-tenant). Isolamento manual: cliente filtrado por user_id; equipe pelo Scope {all | professionalId} de app/_lib/access.ts. Sem RLS. Conferi cada consulta de listagem, agregação, relatório e exportação (customers, history, agenda, chat, marketing, CSV)."),
    ("C2 · Permissão no navegador", "Cruzei cada tela escondida por papel (admin, barbeiro, menu) com a página e a Server Action/rota correspondente; li o guia de auth do Next.js da versão instalada (partial rendering)."),
    ("C3 · IDOR", "Percorri todos os 23 handlers de app/api e as 50+ Server Actions que recebem id (reserva, cliente, template, regra, profissional, conta, push)."),
    ("C4 · Chaves expostas", "Varredura com regex no código rastreado, no histórico completo (git log -p, 248 commits), em scripts, testes, docs e configs da Vercel; uso de process.env em componentes cliente; defaults inseguros; arquivos locais ignorados."),
    ("C5 · XSS", "Busca por innerHTML, dangerouslySetInnerHTML, execCommand, eval e href dinâmico; teste do sanitizador próprio (sem biblioteca externa) com payloads; revisão do escape em todos os e-mails."),
]

# ---------------------------------------------------------------- issues
ISSUES = [
    {
        "n": 1,
        "title": "[Segurança] Páginas de /admin/marketing renderizam dados sem login (checagem só no layout)",
        "labels": "security, severity:alta",
        "body": """## Descrição
As páginas `/admin/marketing`, `/admin/marketing/emails`, `/admin/marketing/mensagens` e `/admin/marketing/historico` não chamam `requireAdmin`: a única checagem fica em `app/admin/marketing/layout.tsx`. No Next.js o layout não impede que o segmento da página rode e entre no payload RSC (guia oficial `authentication.md`, seção "Layouts and auth checks"), e `getMarketingData()` não confere quem chama.

Reproduzido no servidor de teste: um GET anônimo em `/admin/marketing/historico` devolve 200 com o `NEXT_REDIRECT` do layout **e** o conteúdo da página.

## Evidência
- `app/admin/marketing/layout.tsx:12` - `await requireAdmin("/admin/marketing");` (única checagem)
- `app/admin/marketing/page.tsx:21` - `await getMarketingData()`
- `app/admin/marketing/historico/page.tsx:28,44,134` - lê os clientes, filtra `?q=` por nome/e-mail/telefone e mostra `customer.name`
- `app/admin/marketing/channel-settings.tsx:24` - `await getMarketingData()`
- `app/_lib/marketing.ts:347-355` - `getMarketingData()` devolve templates, regras, envios e todos os clientes, sem conferir quem chama

## Impacto
Vazamento sem login de dados pessoais (nomes, e o filtro `?q=` serve para testar e-mail/telefone) e de toda a configuração de marketing. Só leitura: as Server Actions continuam protegidas.

## Sugestão de correção
- Chamar `await requireAdmin("/admin/marketing/...")` no começo de cada `page.tsx` de marketing.
- Mover a checagem de admin para dentro de `getMarketingData()` (padrão DAL).
- Teste de regressão: GET anônimo nas quatro rotas não traz o conteúdo da página.

## Critérios de aceite
- [ ] As quatro `page.tsx` de `/admin/marketing` chamam `requireAdmin`.
- [ ] `getMarketingData()` falha (forbidden) sem usuário admin.
- [ ] `curl` anônimo em `/admin/marketing/historico?q=a` não traz "Nenhum envio registrado" nem linhas de envio.
- [ ] Logado como barbeiro e como cliente, o HTML dessas rotas também não traz o conteúdo.
- [ ] `pnpm test` verde.""",
    },
    {
        "n": 2,
        "title": "[Segurança] Barbeiro amplia o próprio escopo marcando e cancelando reserva para qualquer cliente",
        "labels": "security, severity:media",
        "body": """## Descrição
O barbeiro só deveria ver na ficha os clientes que atendeu ou cadastrou. Mas "Nova reserva" lista todos os clientes, `bookByAdmin` aceita qualquer cliente e datas passadas, e a regra da ficha conta qualquer reserva com ele, inclusive cancelada. Marcar e cancelar basta para abrir a ficha de qualquer cliente.

## Evidência
- `app/admin/agenda/nova/page.tsx:26-27` - barbeiro recebe `getCustomerPicklist()` (todos os clientes)
- `app/_lib/customers.ts:287-291` - picklist sem escopo
- `app/_lib/domain/bookings.ts:284,296,302` - data passada permitida e qualquer `customerId` com papel cliente
- `app/_lib/customers.ts:211` - `return byUser.has(u.id) || u.createdBy === scope.userId;` (qualquer reserva)
- `app/_lib/customers.ts:279-281` - `scopedCustomersSql` sem filtro de `cancelled_at`

## Impacto
O barbeiro passa a ver e-mail, observações internas e histórico, a editar nome/telefone/observação e a usar o chat com qualquer cliente do estúdio.

## Sugestão de correção
- No modo "ficha" e em `scopedCustomersSql`, contar só reservas realizadas (ou não canceladas).
- Recusar data passada em `bookByAdmin` quando `scope.all` for falso.
- Avaliar limitar a busca do barbeiro aos clientes do escopo dele (mais o cadastro de cliente novo).

## Critérios de aceite
- [ ] Teste: barbeiro marca e cancela uma reserva para um cliente de outro profissional e depois `getCustomer(id, scope)` devolve `null`.
- [ ] Teste: `bookByAdmin` com escopo de barbeiro e data passada falha com `validation`.
- [ ] `getChatCustomer` e `sendMessage` seguem a mesma regra (teste).
- [ ] `pnpm test` verde.""",
    },
    {
        "n": 3,
        "title": "[Segurança] ADMIN_EMAILS concede admin a e-mail não verificado",
        "labels": "security, severity:media",
        "body": """## Descrição
`roleOf` promove a admin qualquer conta cujo e-mail esteja em `ADMIN_EMAILS`. O cadastro e a troca de e-mail não exigem confirmação, então quem cadastra (ou troca para) um e-mail da lista que ainda não tem conta vira admin.

**Condição:** `ADMIN_EMAILS` definido no ambiente e um dos e-mails listados sem conta (ou o dono mudou de e-mail). O README diz que a variável não é usada em produção; ela está no `.env.local` (banco dev, cópia da produção) e no `.env.test`.

## Evidência
- `app/_lib/roles.ts:22-29` - `if (user.role === "admin" || admins.includes(user.email)) return "admin";`
- `app/_lib/user-filters.ts:10` - mesma lista usada para filtrar equipe
- `app/_lib/domain/account.ts:72-102` - `registerCustomer` sem verificação de e-mail
- `app/_lib/domain/account.ts:105-126` - `updateOwnProfile` troca o e-mail sem verificação

## Impacto
Elevação de cliente anônimo a admin (todos os dados e configurações) enquanto a condição vale.

## Sugestão de correção
- Remover o atalho `ADMIN_EMAILS` (o papel já fica no banco, `role = admin`), ou
- Aceitá-lo só para contas com e-mail verificado e
- Avisar ou falhar na inicialização se `ADMIN_EMAILS` estiver definido com `NODE_ENV=production`.

## Critérios de aceite
- [ ] Cadastrar uma conta com um e-mail listado em `ADMIN_EMAILS` não dá acesso a `/admin` (teste).
- [ ] Trocar o próprio e-mail para um listado não dá acesso a `/admin` (teste).
- [ ] Confirmado na Vercel que `ADMIN_EMAILS` não existe em Production nem Preview.
- [ ] README atualizado.""",
    },
    {
        "n": 4,
        "title": '[Segurança] Templates de e-mail aceitam href="{{variável}}" com valor controlado pelo cliente',
        "labels": "security, severity:baixa",
        "body": """## Descrição
`sanitizeHtml` aceita `href="{{nome}}"`. No envio, `renderHtmlTemplate` troca a variável pelo nome do cliente só com HTML escapado, sem validar o esquema. Um cliente chamado `javascript:alert(1)` faz o e-mail sair com `href="javascript:alert(1)"` (reproduzido com as funções do projeto).

**Condição:** um admin precisa criar um template com href de variável; a maioria dos clientes de e-mail bloqueia `javascript:`.

## Evidência
- `app/_lib/email-html.ts:34` - `SAFE_HREF` aceita `{{var}}`
- `app/_lib/email-html.ts:113-115` - `renderHtmlTemplate` sem validação de URL
- `app/_lib/marketing.ts:90-91,300-306` - valores vêm de `valuesFor(user, ...)`
- `app/_lib/marketing-template.ts:9-10` - `nome`/`primeiro_nome` são escolhidos pelo cliente

## Impacto
Link malicioso (phishing ou `javascript:`) dentro de um e-mail legítimo do estúdio.

## Sugestão de correção
- Em `href`, aceitar só `{{link_agendamento}}`; ou
- Depois da troca, validar o valor do `href` (https?:, mailto:, tel:) e descartar o atributo se não passar.

## Critérios de aceite
- [ ] Teste: template `<a href="{{nome}}">` com nome `javascript:alert(1)` não gera `href="javascript:`.
- [ ] Teste: `{{link_agendamento}}` continua funcionando em `href`.
- [ ] `pnpm test` verde.""",
    },
    {
        "n": 5,
        "title": "[Segurança] Link de redefinição de senha registrado no log de produção sem Resend",
        "labels": "security, severity:baixa",
        "body": """## Descrição
Sem `RESEND_API_KEY`/`MARKETING_EMAIL_FROM`, `startPasswordReset` grava no log (inclusive em produção, via `console.error`) o link com o token válido.

## Evidência
- `app/_lib/password-reset.ts:45-49`
  ```ts
  const log = process.env.NODE_ENV === "production" ? console.error : console.info;
  log(`[redefinir-senha] E-mail não configurado. Link para ${user.email}: ${link}`);
  ```

## Impacto
Quem lê os logs da Vercel pode tomar qualquer conta, inclusive a de admin, enquanto o e-mail estiver mal configurado.

## Sugestão de correção
- Em produção, logar só "envio de redefinição falhou: provedor não configurado", sem link nem token.
- Opcional: falhar na inicialização se o provedor de e-mail faltar em produção.

## Critérios de aceite
- [ ] Com `NODE_ENV=production` e sem Resend, o log não contém `token=`.
- [ ] Em desenvolvimento o link continua aparecendo (comportamento atual preservado).""",
    },
    {
        "n": 6,
        "title": "[Segurança] Higiene de segredos locais: .env com produção, cópias em .data/ e .playwright-cli fora do .gitignore",
        "labels": "security, severity:informativa",
        "body": """## Descrição
Agrupa dois achados informativos de higiene (nenhum segredo está no git nem no histórico):
1. A pasta local guarda em texto puro credenciais de produção e cópias de dados: `.env` (DATABASE_URL de produção, RESEND_API_KEY, VAPID_PRIVATE_KEY), `.env.local` (VERCEL_OIDC_TOKEN), `.data/env.local.antes-branch-dev` (644), `.data/backup-producao-2026-11-27-contas-teste.json` (644) e `.data/contas-teste-producao.txt` (contas já apagadas em 2026-12-17).
2. `.playwright-cli/` (472 logs de sessões do app) não está no `.gitignore`.

## Evidência
- `.gitignore:34` cobre `.env*`; `.vercelignore:2-4` cobre `.env*` e `.data`
- `.gitignore`: sem entrada `.playwright-cli/`

## Impacto
Vazamento da máquina ou de um backup dela expõe a produção; um `git add .` levaria os logs ao repositório.

## Sugestão de correção
- Apagar os arquivos obsoletos de `.data/` e `chmod 600` no que ficar.
- Tirar do `.env` local as credenciais de produção (puxar com `vercel env pull` só para migrar).
- Adicionar `.playwright-cli/` ao `.gitignore`.
- Trocar as senhas se houver dúvida sobre cópias da máquina.

## Critérios de aceite
- [ ] `.data/` sem `contas-teste-producao.txt`, `env.local.antes-branch-dev` e backup de produção (ou guardados com 600 fora do projeto).
- [ ] `git check-ignore .playwright-cli/x.log` confirma que está ignorado.
- [ ] `.env` local sem `DATABASE_URL` de produção.""",
    },
]

# ---------------------------------------------------------------- estilos
ss = getSampleStyleSheet()
BASE = "Helvetica"
BOLD = "Helvetica-Bold"
MONO = "Courier"
st = {
    "h1": ParagraphStyle("h1", parent=ss["Heading1"], fontName=BOLD, fontSize=17, leading=21, textColor=INK, spaceBefore=4, spaceAfter=10),
    "h2": ParagraphStyle("h2", parent=ss["Heading2"], fontName=BOLD, fontSize=12.5, leading=16, textColor=INK, spaceBefore=10, spaceAfter=6),
    "h3": ParagraphStyle("h3", parent=ss["Heading3"], fontName=BOLD, fontSize=10.5, leading=13.5, textColor=INK, spaceBefore=6, spaceAfter=3),
    "p": ParagraphStyle("p", parent=ss["BodyText"], fontName=BASE, fontSize=9.3, leading=13, textColor=INK, spaceAfter=5),
    "small": ParagraphStyle("small", fontName=BASE, fontSize=8, leading=10.5, textColor=MUTED),
    "cell": ParagraphStyle("cell", fontName=BASE, fontSize=8.2, leading=10.6, textColor=INK),
    "cellb": ParagraphStyle("cellb", fontName=BOLD, fontSize=8.2, leading=10.6, textColor=INK),
    "code": ParagraphStyle("code", fontName=MONO, fontSize=7.6, leading=9.6, textColor=colors.HexColor("#1F2937")),
    "chip": ParagraphStyle("chip", fontName=BOLD, fontSize=7.5, leading=9, textColor=colors.white, alignment=TA_CENTER),
    "issue": ParagraphStyle("issue", fontName=MONO, fontSize=7.5, leading=9.4, textColor=colors.HexColor("#111827")),
    "marker": ParagraphStyle("marker", fontName=BOLD, fontSize=8, leading=10, textColor=colors.HexColor("#7C2D12")),
}


def P(text: str, style: str = "p") -> Paragraph:
    return Paragraph(text, st[style])


def esc(text: str) -> str:
    return escape(text)


def chip(sev: str, width: float = 2.1 * cm) -> Table:
    color = SEV.get(sev, STRONG)
    style = st["chip"] if len(sev) <= 8 else ParagraphStyle("chip_s", parent=st["chip"], fontSize=6.3)
    t = Table([[Paragraph(sev.upper(), style)]], colWidths=[width], rowHeights=[0.48 * cm])
    t.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor(color)),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("ROUNDEDCORNERS", [6, 6, 6, 6]),
                ("TOPPADDING", (0, 0), (-1, -1), 1),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 1),
            ]
        )
    )
    return t


def zebra(n_rows: int, header: bool = True):
    cmds = []
    for i in range(1 if header else 0, n_rows):
        if i % 2 == 0:
            cmds.append(("BACKGROUND", (0, i), (-1, i), SOFT))
    return cmds


# ---------------------------------------------------------------- gráficos
SEV_ORDER = ["Crítica", "Alta", "Média", "Baixa", "Informativa"]
counts = {s: sum(1 for f in FINDINGS if f["sev"] == s) for s in SEV_ORDER}


def donut_chart(path: Path):
    labels = [s for s in SEV_ORDER if counts[s] > 0] + ["Pontos fortes"]
    values = [counts[s] for s in SEV_ORDER if counts[s] > 0]
    cols = [SEV[s] for s in SEV_ORDER if counts[s] > 0]
    fig, ax = plt.subplots(figsize=(4.4, 3.2), dpi=220)
    wedges, _ = ax.pie(values, colors=cols, startangle=90, counterclock=False, wedgeprops=dict(width=0.36, edgecolor="white", linewidth=2))
    ax.text(0, 0.08, str(sum(values)), ha="center", va="center", fontsize=24, fontweight="bold", color="#111827")
    ax.text(0, -0.2, "achados", ha="center", va="center", fontsize=9, color="#4B5563")
    legend_labels = [f"{s} ({counts[s]})" for s in SEV_ORDER if counts[s] > 0]
    handles = list(wedges)
    import matplotlib.patches as mpatches

    handles.append(mpatches.Patch(color=STRONG))
    legend_labels.append(f"Pontos fortes ({len(STRENGTHS)})")
    ax.legend(handles, legend_labels, loc="center left", bbox_to_anchor=(1.0, 0.5), frameon=False, fontsize=8.5)
    ax.set_aspect("equal")
    ax.set_title("Achados por severidade", fontsize=10, fontweight="bold", color="#111827", loc="left")
    fig.tight_layout()
    fig.savefig(path, bbox_inches="tight")
    plt.close(fig)
    del labels


def bar_chart(path: Path):
    fig, ax = plt.subplots(figsize=(6.4, 3.1), dpi=220)
    names = [f"{cid} · {name}" for cid, name in CATEGORIES]
    left = [0] * len(CATEGORIES)
    for sev in SEV_ORDER:
        vals = [sum(1 for f in FINDINGS if f["cat"] == cid and f["sev"] == sev) for cid, _ in CATEGORIES]
        if not any(vals):
            continue
        ax.barh(names, vals, left=left, color=SEV[sev], label=sev, height=0.58, edgecolor="white", linewidth=1)
        left = [a + b for a, b in zip(left, vals)]
    for i, total in enumerate(left):
        ax.text(total + 0.06, i, str(total) if total else "0  (nenhum achado)", va="center", fontsize=8, color="#374151")
    ax.invert_yaxis()
    ax.set_xlim(0, max(left) + 1.6)
    ax.xaxis.set_major_locator(matplotlib.ticker.MaxNLocator(integer=True))
    for side in ("top", "right"):
        ax.spines[side].set_visible(False)
    ax.spines["left"].set_color("#D1D5DB")
    ax.spines["bottom"].set_color("#D1D5DB")
    ax.tick_params(labelsize=8, colors="#374151")
    ax.legend(loc="upper center", bbox_to_anchor=(0.45, -0.12), frameon=False, fontsize=7.5, ncol=4)
    ax.set_title("Achados por categoria", fontsize=10, fontweight="bold", color="#111827", loc="left")
    fig.tight_layout()
    fig.savefig(path, bbox_inches="tight")
    plt.close(fig)


# ---------------------------------------------------------------- páginas
W, H = A4
M = 2 * cm


def on_page(canvas, doc):
    canvas.saveState()
    canvas.setStrokeColor(LINE)
    canvas.setLineWidth(0.6)
    canvas.line(M, H - 1.45 * cm, W - M, H - 1.45 * cm)
    canvas.setFont(BASE, 7.8)
    canvas.setFillColor(MUTED)
    canvas.drawString(M, H - 1.25 * cm, REPORT_NAME)
    canvas.drawRightString(W - M, H - 1.25 * cm, DATE.strftime("%d/%m/%Y"))
    canvas.line(M, 1.45 * cm, W - M, 1.45 * cm)
    canvas.drawString(M, 1.05 * cm, "Confidencial — uso interno")
    canvas.drawRightString(W - M, 1.05 * cm, f"Página {doc.page}")
    canvas.restoreState()


def on_cover(canvas, doc):
    canvas.saveState()
    canvas.setFillColor(colors.HexColor("#111827"))
    canvas.rect(0, H - 9.2 * cm, W, 9.2 * cm, stroke=0, fill=1)
    # faixa de cores da paleta
    x = 0
    band = [SEV["Crítica"], SEV["Alta"], SEV["Média"], SEV["Baixa"], STRONG]
    for c in band:
        canvas.setFillColor(colors.HexColor(c))
        canvas.rect(x, H - 9.45 * cm, W / len(band), 0.25 * cm, stroke=0, fill=1)
        x += W / len(band)
    canvas.setFillColor(colors.white)
    canvas.setFont(BASE, 10)
    canvas.drawString(M, H - 3.0 * cm, "AUDITORIA DE SEGURANÇA DE CÓDIGO")
    canvas.setFont(BOLD, 24)
    canvas.drawString(M, H - 4.3 * cm, "Relatório de Auditoria de Segurança")
    canvas.setFont(BOLD, 18)
    canvas.drawString(M, H - 5.3 * cm, f"— {PROJECT}")
    canvas.setFont(BASE, 10.5)
    canvas.setFillColor(colors.HexColor("#D1D5DB"))
    canvas.drawString(M, H - 6.6 * cm, f"Data: {DATE.strftime('%d/%m/%Y')}    ·    Escopo: {SCOPE_REF}")
    canvas.drawString(M, H - 7.2 * cm, "Cinco categorias: isolamento, permissões, IDOR, segredos e XSS")
    canvas.setFillColor(MUTED)
    canvas.setFont(BASE, 7.8)
    canvas.drawString(M, 1.05 * cm, "Confidencial — uso interno")
    canvas.drawRightString(W - M, 1.05 * cm, f"Página {doc.page}")
    canvas.restoreState()


def build():
    donut = BUILD / "donut.png"
    bars = BUILD / "barras.png"
    donut_chart(donut)
    bar_chart(bars)

    doc = BaseDocTemplate(
        str(OUT),
        pagesize=A4,
        leftMargin=M,
        rightMargin=M,
        topMargin=M,
        bottomMargin=M,
        title=REPORT_NAME,
        author="Auditoria automatizada (Claude Code)",
        subject="Auditoria de segurança",
    )
    frame_cover = Frame(M, M, W - 2 * M, H - 2 * M - 8.2 * cm, id="cover")
    frame = Frame(M, M, W - 2 * M, H - 2 * M, id="normal")
    doc.addPageTemplates(
        [
            PageTemplate(id="Cover", frames=[frame_cover], onPage=on_cover),
            PageTemplate(id="Normal", frames=[frame], onPage=on_page),
        ]
    )
    CW = W - 2 * M
    s: list = []

    # ---- capa
    s.append(P("Escopo auditado", "h2"))
    s.append(
        P(
            "Todo o código rastreado do repositório <b>shm</b>: 23 rotas em <font face='Courier'>app/api</font>, "
            "9 módulos de Server Actions, a camada de domínio e dados em <font face='Courier'>app/_lib</font>, "
            "as páginas de <font face='Courier'>app/admin</font>, <font face='Courier'>app/(painel)</font> e "
            "<font face='Courier'>app/barbeiro</font>, os componentes de cliente, <font face='Courier'>scripts/</font>, "
            "<font face='Courier'>tests/</font>, configs (next.config.ts, vercel.json, .gitignore, .vercelignore), o "
            "histórico completo do git (248 commits) e os arquivos locais ignorados (só os nomes das chaves, nunca os "
            "valores). Uma verificação dinâmica, só de leitura, no servidor de teste (porta 3100, banco de teste)."
        )
    )
    s.append(P("Nota metodológica: como cada categoria foi mapeada para a stack", "h2"))
    rows = [[P("<b>Item</b>", "cell"), P("<b>Mapeamento</b>", "cell")]]
    for k, v in METHOD:
        rows.append([P(f"<b>{esc(k)}</b>", "cell"), P(esc(v), "cell")])
    t = Table(rows, colWidths=[3.6 * cm, CW - 3.6 * cm], repeatRows=1)
    t.setStyle(TableStyle([("GRID", (0, 0), (-1, -1), 0.4, LINE), ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#F3F4F6")), ("VALIGN", (0, 0), (-1, -1), "TOP"), ("TOPPADDING", (0, 0), (-1, -1), 4), ("BOTTOMPADDING", (0, 0), (-1, -1), 4)] + zebra(len(rows))))
    s.append(t)
    s.append(Spacer(1, 6))
    s.append(P("Só entram achados conferidos no código real, com arquivo e linha. Severidade: crítica / alta / média / baixa / informativa, já descontadas as condições de exploração anotadas em cada item.", "small"))

    s.append(NextPageTemplate("Normal"))
    s.append(PageBreak())

    # ---- resumo executivo
    s.append(P("1. Resumo executivo", "h1"))
    total = len(FINDINGS)
    s.append(
        P(
            f"Foram confirmados <b>{total} achados</b>: <b>{counts['Crítica']} crítico</b>, <b>{counts['Alta']} alto</b>, "
            f"<b>{counts['Média']} médios</b>, <b>{counts['Baixa']} baixos</b> e <b>{counts['Informativa']} informativos</b>. "
            f"Também ficaram registrados <b>{len(STRENGTHS)} pontos fortes</b> com evidência. A base é bem cuidada: "
            "sessões com hash, checagem de dono em todas as rotas de API, escopo da equipe aplicado nas ações, "
            "nenhuma injeção de SQL e nenhum segredo no git. O risco principal (A1) é de arquitetura do Next.js: "
            "uma área inteira protegida só pelo layout, o que deixa a página ser renderizada para quem não tem login."
        )
    )
    kpi = []
    for sev in SEV_ORDER:
        kpi.append(
            Table(
                [[Paragraph(f"<font size=18><b>{counts[sev]}</b></font>", ParagraphStyle("k", fontName=BOLD, alignment=TA_CENTER, textColor=colors.HexColor(SEV[sev]), leading=22))], [Paragraph(sev, ParagraphStyle("kl", fontName=BASE, fontSize=8, alignment=TA_CENTER, textColor=MUTED))]],
                colWidths=[CW / 6 - 4],
            )
        )
    kpi.append(Table([[Paragraph(f"<font size=18><b>{len(STRENGTHS)}</b></font>", ParagraphStyle("k2", fontName=BOLD, alignment=TA_CENTER, textColor=colors.HexColor(STRONG), leading=22))], [Paragraph("Pontos fortes", ParagraphStyle("kl2", fontName=BASE, fontSize=8, alignment=TA_CENTER, textColor=MUTED))]], colWidths=[CW / 6 - 4]))
    kt = Table([kpi], colWidths=[CW / 6] * 6)
    kt.setStyle(TableStyle([("BOX", (i, 0), (i, 0), 0.6, LINE) for i in range(6)] + [("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("TOPPADDING", (0, 0), (-1, -1), 6), ("BOTTOMPADDING", (0, 0), (-1, -1), 6)]))
    s.append(Spacer(1, 4))
    s.append(kt)
    s.append(Spacer(1, 10))
    s.append(Image(str(donut), width=11.5 * cm, height=11.5 * cm * 3.2 / 5.6, kind="proportional"))
    s.append(Spacer(1, 4))
    s.append(Image(str(bars), width=CW, height=CW * 3.1 / 6.4, kind="proportional"))
    s.append(Spacer(1, 6))
    s.append(P("C3 (IDOR) não teve achado próprio: todas as rotas e ações que recebem id conferem dono ou escopo. O M1 fica em C1 porque é a regra de escopo que pode ser ampliada, não uma busca por id sem checagem.", "small"))

    # ---- pontos fortes / fracos
    s.append(PageBreak())
    s.append(P("2. Pontos fortes e pontos fracos", "h1"))
    s.append(P("2.1 Pontos fortes (o que está protegido, com evidência)", "h2"))
    rows = [[P("<b>Área</b>", "cell"), P("<b>O que foi verificado</b>", "cell"), P("<b>Evidência</b>", "cell")]]
    for area, what, ev in STRENGTHS:
        rows.append([P(f"<font color='{STRONG}'><b>{esc(area)}</b></font>", "cell"), P(esc(what), "cell"), P(f"<font face='Courier' size=7>{esc(ev)}</font>", "cell")])
    t = Table(rows, colWidths=[3.0 * cm, 8.0 * cm, CW - 11.0 * cm], repeatRows=1)
    t.setStyle(TableStyle([("GRID", (0, 0), (-1, -1), 0.4, LINE), ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#ECFDF5")), ("LINEBEFORE", (0, 1), (0, -1), 2.2, colors.HexColor(STRONG)), ("VALIGN", (0, 0), (-1, -1), "TOP"), ("TOPPADDING", (0, 0), (-1, -1), 3.5), ("BOTTOMPADDING", (0, 0), (-1, -1), 3.5)] + zebra(len(rows))))
    s.append(t)
    s.append(CondPageBreak(6 * cm))
    s.append(P("2.2 Pontos fracos (riscos centrais)", "h2"))
    weak = [
        ("Autorização concentrada no layout", "A1: a área de Marketing depende só do layout; a camada de dados (getMarketingData) não confere quem chama. O mesmo descuido em outra área teria o mesmo efeito."),
        ("Regra de escopo do barbeiro fácil de ampliar", "M1: qualquer reserva, inclusive cancelada e em data passada, coloca o cliente no escopo do barbeiro."),
        ("Papel derivado de e-mail não verificado", "M2: ADMIN_EMAILS mais cadastro sem confirmação de e-mail. Depende de configuração."),
        ("Sanitizador próprio com uma brecha de esquema", "B1: variáveis em href escapam o HTML mas não validam javascript:."),
        ("Higiene operacional", "B2, I1, I2: token de redefinição no log, credenciais de produção e cópias de dados em texto puro na máquina, logs de teste fora do .gitignore."),
    ]
    rows = [[P(f"<b>{esc(a)}</b>", "cell"), P(esc(b), "cell")] for a, b in weak]
    t = Table(rows, colWidths=[5.0 * cm, CW - 5.0 * cm])
    t.setStyle(TableStyle([("GRID", (0, 0), (-1, -1), 0.4, LINE), ("LINEBEFORE", (0, 0), (0, -1), 2.2, colors.HexColor(SEV["Alta"])), ("VALIGN", (0, 0), (-1, -1), "TOP"), ("TOPPADDING", (0, 0), (-1, -1), 4), ("BOTTOMPADDING", (0, 0), (-1, -1), 4)] + zebra(len(rows), header=False)))
    s.append(t)

    # ---- tabela de achados por categoria
    s.append(PageBreak())
    s.append(P("3. Achados detalhados por categoria", "h1"))
    for cid, cname in CATEGORIES:
        items = [f for f in FINDINGS if f["cat"] == cid]
        s.append(CondPageBreak(7 * cm))
        s.append(P(f"{cid} · {esc(cname)}", "h2"))
        if not items:
            s.append(P("<font color='#059669'><b>Nenhum achado.</b></font> Todos os handlers e ações que recebem id foram conferidos (ver pontos fortes: IDOR de reservas, disponibilidade, presença e escopo da equipe).", "p"))
            continue
        rows = [[P("<b>Severidade</b>", "cell"), P("<b>Arquivo:linha</b>", "cell"), P("<b>Descrição</b>", "cell")]]
        for f in items:
            locs = "<br/>".join(f"<font face='Courier' size=7>{esc(p)}:{esc(l)}</font>" for p, l, _ in f["where"])
            rows.append([chip(f["sev"]), P(locs, "cell"), P(f"<b>{f['id']} · {esc(f['title'])}</b>", "cell")])
        t = Table(rows, colWidths=[2.4 * cm, 6.6 * cm, CW - 9.0 * cm], repeatRows=1)
        t.setStyle(TableStyle([("GRID", (0, 0), (-1, -1), 0.4, LINE), ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#F3F4F6")), ("VALIGN", (0, 0), (-1, -1), "TOP"), ("TOPPADDING", (0, 0), (-1, -1), 4), ("BOTTOMPADDING", (0, 0), (-1, -1), 4)]))
        s.append(t)
        s.append(Spacer(1, 6))
        for f in items:
            block = [
                Table([[chip(f["sev"]), P(f"<b>{f['id']} · {esc(f['title'])}</b>", "h3")]], colWidths=[2.4 * cm, CW - 2.4 * cm], style=[("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("LEFTPADDING", (0, 0), (-1, -1), 0)]),
            ]
            code_rows = [[P(f"<font color='#6B7280'>{esc(p)}:{esc(l)}</font>", "code")] if False else [P(f"<b>{esc(p)}:{esc(l)}</b>  {esc(c)}", "code")] for p, l, c in f["where"]]
            ct = Table(code_rows, colWidths=[CW])
            ct.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#F3F4F6")), ("BOX", (0, 0), (-1, -1), 0.4, LINE), ("TOPPADDING", (0, 0), (-1, -1), 2.5), ("BOTTOMPADDING", (0, 0), (-1, -1), 2.5)]))
            block += [Spacer(1, 3), ct, Spacer(1, 4)]
            s.append(KeepTogether(block))
            s.append(P(f"<b>Por que é explorável.</b> {esc(f['why'])}"))
            s.append(P(f"<b>Impacto.</b> {esc(f['impact'])}"))
            s.append(P(f"<b>Correção.</b> {esc(f['fix'])}"))
            s.append(Spacer(1, 6))

    # ---- recomendações
    s.append(PageBreak())
    s.append(P("4. Recomendações priorizadas", "h1"))
    recs = [
        ("P1", "Alta", "Corrigir A1 agora: requireAdmin em cada page.tsx de /admin/marketing e checagem de admin dentro de getMarketingData(). Revisar se outra área depende só de layout (hoje não).", "A1"),
        ("P2", "Média", "Fechar a ampliação de escopo do barbeiro: a ficha conta só reservas válidas; barbeiro não marca em data passada.", "M1"),
        ("P2", "Média", "Remover ADMIN_EMAILS (ou exigir e-mail verificado) e confirmar que não existe na Vercel.", "M2"),
        ("P3", "Baixa", "Validar o esquema dos valores de variáveis usados em href nos templates.", "B1"),
        ("P3", "Baixa", "Não registrar o link de redefinição em produção; checar o provedor de e-mail na inicialização.", "B2"),
        ("P4", "Informativa", "Limpar .data/, apertar permissões, tirar credenciais de produção do .env local, ignorar .playwright-cli/.", "I1, I2"),
        ("P5", "Informativa", "Defesa em profundidade: DAL com autorização obrigatória (ou RLS) para dados de clientes e um teste automático que faça GET anônimo em todas as rotas de /admin.", "I3"),
    ]
    rows = [[P("<b>Prioridade</b>", "cell"), P("<b>Severidade</b>", "cell"), P("<b>Ação</b>", "cell"), P("<b>Achados</b>", "cell")]]
    for pr, sev, act, ids in recs:
        rows.append([P(f"<b>{pr}</b>", "cellb"), chip(sev), P(esc(act), "cell"), P(ids, "cell")])
    t = Table(rows, colWidths=[2.0 * cm, 2.5 * cm, CW - 6.3 * cm, 1.8 * cm], repeatRows=1)
    t.setStyle(TableStyle([("GRID", (0, 0), (-1, -1), 0.4, LINE), ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#F3F4F6")), ("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("TOPPADDING", (0, 0), (-1, -1), 4), ("BOTTOMPADDING", (0, 0), (-1, -1), 4)] + zebra(len(rows))))
    s.append(t)
    s.append(Spacer(1, 8))
    s.append(P("Condições de exploração registradas: A1 não exige nada (anônimo, só leitura). M1 exige uma conta de barbeiro ativa. M2 exige ADMIN_EMAILS definido com um e-mail sem conta. B1 exige um template criado por admin com href de variável. B2 exige o Resend sem configuração em produção.", "small"))

    # ---- issues
    s.append(PageBreak())
    s.append(P("5. ISSUES PARA O GITHUB", "h1"))
    s.append(P("Texto completo em Markdown, pronto para copiar e colar. Cada issue fica entre <font face='Courier'>--- ISSUE n ---</font> e <font face='Courier'>--- FIM ISSUE n ---</font>. Os dois achados informativos de higiene foram agrupados na issue 6; o I3 (defesa em profundidade) ficou como recomendação P5, sem issue própria."))
    for iss in ISSUES:
        text = f"# {iss['title']}\n\n**Labels sugeridas:** `{iss['labels']}`\n\n{iss['body']}"
        lines = []
        for raw in text.split("\n"):
            wrapped = textwrap.wrap(raw, width=92, replace_whitespace=False, drop_whitespace=False, subsequent_indent="  ", break_on_hyphens=False, break_long_words=False) or [""]
            lines.extend(wrapped)
        rows = [[Paragraph(f"--- ISSUE {iss['n']} ---", st["marker"])]]
        for ln in lines:
            safe = esc(ln).replace(" ", "&nbsp;") or "&nbsp;"
            rows.append([Paragraph(safe, st["issue"])])
        rows.append([Paragraph(f"--- FIM ISSUE {iss['n']} ---", st["marker"])])
        t = Table(rows, colWidths=[CW], splitByRow=1, repeatRows=0)
        t.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#F8FAFC")), ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#FFEDD5")), ("BACKGROUND", (0, -1), (-1, -1), colors.HexColor("#FFEDD5")), ("BOX", (0, 0), (-1, -1), 0.5, colors.HexColor("#CBD5E1")), ("TOPPADDING", (0, 0), (-1, -1), 0.6), ("BOTTOMPADDING", (0, 0), (-1, -1), 0.6), ("LEFTPADDING", (0, 0), (-1, -1), 6)]))
        s.append(CondPageBreak(4 * cm))
        s.append(t)
        s.append(Spacer(1, 10))

    doc.build(s)
    md = HERE / "issues-github.md"
    md.write_text("\n\n".join(f"--- ISSUE {i['n']} ---\n# {i['title']}\n\n**Labels sugeridas:** `{i['labels']}`\n\n{i['body']}\n--- FIM ISSUE {i['n']} ---" for i in ISSUES) + "\n", encoding="utf-8")
    print(f"PDF gerado: {OUT}")
    print(f"Issues em Markdown: {md}")


if __name__ == "__main__":
    build()
