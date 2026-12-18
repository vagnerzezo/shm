# Pendências — Studio Heitor Macks (SHM)

**Atualizado em:** 2026-12-18.
**Estado atual:** site em produção em https://shm-eta.vercel.app (deploy automático a cada push na `main`; desde 2026-12-01 os ajustes passam antes pela branch `homolog`, ver "Branches" no `README.md`), banco no projeto Neon `shm` com as migrações até a `0013` (a `0013`, que apaga as colunas antigas `professional`, aplicada na produção, no `dev` e no banco de teste em 2026-12-17). Em 2026-11-27 o **redesign completo** (área do cliente + painel de admin e barbeiro, celular e computador) foi para a `main` e para a produção. Desenvolvimento no branch `dev` do Neon (ver "Banco do desenvolvimento" abaixo).

Ordem: primeiro o que afeta a segurança da produção, depois o que melhora o produto.

## Onde paramos (2026-12-18)

**Ajustes da auditoria de segurança feitos e publicados em 18/12/2026** (`main` em `e4e45b0`, com o ok do dono; deploy de produção Ready; `/`, `/agendamento` e `/login` com 200; GET anônimo em `/admin/marketing/historico` na produção só redireciona para `/login`). Foi junto o "lembrete abre a reserva" da madrugada de 18/12, que estava só na `homolog`. Relatório em `docs/security-audit/relatorio-auditoria-seguranca.pdf`, issues em `docs/security-audit/issues-github.md` (commitados em 18/12; as issues não foram abertas no GitHub, ficam no arquivo).

| Achado | Branch | O que mudou | Conferido |
|---|---|---|---|
| **A1 · Alta** Marketing sem login | `fix/marketing-sem-login` | `requireAdmin` em cada `page.tsx` de `/admin/marketing`; `getMarketingData()` recusa quem não é admin | GET anônimo no `dev`: antes trazia a tela do Histórico, agora só redireciona para `/login`; admin abre as 5 telas. Suíte: 326/326 |
| **M1 · Média** barbeiro amplia a ficha | `fix/escopo-barbeiro` | Ficha/chat do barbeiro contam reserva ativa, ou cancelada se o **cliente** marcou (`countsForScope` em `customersFrom` e o mesmo em `scopedCustomersSql`). Barbeiro só marca em data passada para cliente que já é dele (`bookByAdmin`); o texto da tela "Nova reserva" diz isso. Admin continua marcando data passada para qualquer um | 4 testes novos em `tests/bookings.test.ts` (2 falhavam antes); 87 testes de escopo ok. Depois (18/12, à noite, branch `test/chat-escopo-barbeiro`, só na `homolog`): 2 testes em `tests/chat.test.ts` para lista de conversas, conversa aberta e trava do envio (critério da issue; falham com o código antigo). **Não feito, decisão do dono:** limitar a busca de cliente do barbeiro em "Nova reserva" (hoje ele vê nome e telefone de todos) |
| **M2 · Média** `ADMIN_EMAILS` | `fix/sem-admin-emails` | Atalho removido de `roleOf` e dos filtros (`user-filters.ts`); `.env.example`, README e mapeamento atualizados | A Vercel não tinha a variável. O único e-mail do `.env.local` já é `admin` no banco `dev` (pode apagar a linha do `.env.local`, não faz mais nada). 76 testes de perfis ok |
| **B1 · Baixa** `javascript:` no href | `fix/links-e-log` | `renderHtmlTemplate` passa o resultado de novo pelo `sanitizeHtml` | `tests/email-html.test.ts` novo (falhava antes); `&` dos links não é escapado duas vezes |
| **B2 · Baixa** link de senha no log | `fix/links-e-log` | Na produção, sem Resend, só avisa que o e-mail não está configurado (sem link nem e-mail) | Teste novo em `tests/account.test.ts` (falha sem a correção) |
| Higiene local | `chore/higiene-local` | `.playwright-cli/` no `.gitignore`; `chmod 600` em `.env*` e em `.data/*`, `chmod 700` em `.data/` | — |

**Falta:**
1. ~~Suíte completa na `homolog` com tudo junto~~ **334/334 em 18/12** (8 testes novos; ~26 min).
2. ~~Conferir no navegador logado como **barbeiro**~~ **ok do dono em 18/12.** Era: `/admin/marketing` volta para `/barbeiro`; em "Nova reserva", data passada para cliente que não é dele mostra o erro. A senha do barbeiro em `.data/contas-teste.txt` não vale mais no `dev` (regerar com `scripts/criar-contas-teste.ts` ou trocar pela tela).
3. ~~Com o ok do dono: `homolog` na `main`~~ **Publicado em 18/12** (sem migração).
4. ~~Arquivos antigos de `.data/`~~ **Apagados em 18/12 com ok do dono** (`contas-teste-producao.txt`, `env.local.antes-branch-dev`, `backup-producao-2026-11-27-contas-teste.json`). **Decisão do dono (18/12):** as credenciais de produção ficam no `.env` local (usado nas migrações), protegido com `chmod 600`.
5. ~~Commitar `docs/security-audit/`~~ **Feito em 18/12** (sem `.venv/` e `_build/`; o eslint ignora essas pastas).

**Decisões do dono (18/12):** o barbeiro continua vendo todos os clientes na busca de "Nova reserva" (o estúdio é novo; rever se crescer). Neon pago, Vercel Pro e domínio próprio ficam para depois.

**E-mail parado desde 4/12 (achado em 18/12 à noite):** o Resend recusava tudo (403 "domain is not verified"): os registros do Resend tinham ficado no DNS do Registro.br, mas o domínio usa o DNS da Vercel. O dono cadastrou na Vercel (Domains → vagnerzezo.com.br → DNS Records) o TXT `resend._domainkey` e os CNAME `rsend` e `send`; conferidos no DNS público e iguais aos do Resend. **Domínio verificado no Resend em 18/12** (DKIM, `rsend` e `send` verified). Falta só o dono confirmar que a redefinição de senha chegou. Os e-mails não enviados entre 4/12 e 18/12 não são reenviados.

**Catálogo vazio (18/12, branch `feat/catalogo-vazio`, publicado na `main` em `d78c160` com ok do dono):** tabela vazia de serviços/profissionais não cai mais no catálogo de exemplo do código (`catalogOf`, `ensureCatalog`, `professionalNameOf`). Conferido no navegador com o banco de teste vazio: Profissionais, Serviços, Agenda, Nova reserva, Início e Agendamento mostram a tela vazia sem erro; criar e remover um profissional funciona e a lista volta vazia. 3 testes novos em `tests/catalog.test.ts`. **Na produção, desde a publicação:** `/agendamento` mostra "Nenhum serviço encontrado" até o dono cadastrar os serviços. a produção não tem serviços gravados (usa os 9 de exemplo), então eles somem na hora e o cliente não consegue marcar até o dono cadastrar; Heitor e Jimmy estão gravados e continuam até o dono remover; a reserva de 09/12 (`barba-jimmy`) passa a aparecer como "Serviço removido" no histórico.

**Configurações sem "E-mails do sistema" (18/12, publicado na `main` em `d78c160`):** a seção era só um atalho para Marketing → Templates, onde os e-mails do sistema ficam. `?secao=emails` agora abre Agenda. Conferido no `dev`.

**Acesso do profissional (18/12 à noite, branch `fix/acesso-profissional`, publicado na `main` em `c30e9e4` com ok do dono):** na produção, o acesso criado para o Heitor novo virou **admin** (um toque em "Admin" na tela Equipe grava na hora) e o cartão de Profissionais só reconhecia conta de barbeiro, então mostrava "sem acesso ao app". Agora o cartão lista toda conta da equipe ligada ao profissional (menos a do admin logado), com o papel, e tem "Trocar e-mail" e "Nova senha" (`setStaffEmail` e `setBarberPassword` com `managedAccess` em `domain/barber.ts`). "Remover acesso" continua só para barbeiro (mudou depois, ver "Excluir profissional"). Conferido no navegador com o banco de teste; 3 testes novos em `tests/barber.test.ts`; 94 testes de acesso ok.

**Cartão do profissional redesenhado (18/12, branch `feat/cartao-profissional`, publicado na `main` em `cd0c210` com ok do dono):** avatar com a cor e as iniciais; abaixo do nome, serviços e horários marcados; bloco "Acesso ao app" com o papel explicado ("Admin · vê todo o estúdio" / "Barbeiro · vê a própria agenda") e "Trocar e-mail" e "Nova senha" à direita; "Criar acesso" com descrição. Conferido no navegador (computador) com o banco de teste. **Não conferido no celular** (a janela do navegador não encolheu): vale abrir no telefone.

**Excluir profissional (18/12, branch `feat/excluir-profissional`, publicado na `main` em `4296a66` com ok do dono):** botão "Excluir" (vermelho) ao lado de "Editar" no cartão. Com confirmação; quando ainda não dá, o botão mostra o motivo (serviços, horários marcados, acesso ao app ou "Sou eu"). O remover que tinha ido para dentro do "Editar" saiu de lá. "Remover acesso" agora vale também para admin ligado ao profissional (nunca a própria conta): `removeBarberAccess(userId, actorId)` usa `managedAccess`. Teste novo em `tests/barber.test.ts` (33/33). Conferido no navegador com o banco de teste: criar e excluir um profissional; aviso de bloqueio aparece.

**Estado da produção na noite de 18/12 (leitura do banco às 19:48):** profissional ativo só o "Heitor" novo (`heitor-2`), com a conta dele como **admin** (não barbeiro). Nenhum serviço cadastrado, então o agendamento mostra "Nenhum serviço encontrado". Para excluir esse Heitor: no cartão, "Remover acesso" e depois "Excluir". Se ele for continuar, decidir se deve ser Barbeiro (Equipe e permissões).

**Próxima sessão começa por aqui:**
1. Dono confirma se o e-mail de redefinição de senha chegou (DNS do Resend arrumado em 18/12).
2. Dono cadastra profissionais e serviços na produção (e decide o papel do Heitor).
3. Abrir Configurações → Profissionais no celular e conferir o cartão novo.
4. Oferecido e não respondido: a tela "Equipe e permissões" listar também profissionais sem acesso.

**Ainda valem:**
1. Decisão do dono: Neon pago e Vercel Pro (ver "Decisão do dono" abaixo).
2. Por último: domínio próprio (1.5).

## Onde paramos antes (2026-12-17)

**Próximos passos:**
1. ~~Publicar a leva de 17/12 à noite~~ **Publicada em 2026-12-17** (`main` em `3a3b617`; deploy de produção Ready, `/`, `/agendamento` e `/login` com 200).
2. Decisão do dono: Neon pago e Vercel Pro (ver "Decisão do dono" abaixo).
3. Por último: domínio próprio (1.5).

**Feito em 18/12 (madrugada):**
- **Lembrete abre a reserva** (branch `feat/lembrete-abre-reserva`, sem migração): página nova `/reservas/<id>` com o cartão da reserva (Remarcar e Cancelar); o aviso no celular e o botão do e-mail de lembrete ("Ver minha reserva") levam direto a ela. Reserva cancelada, inexistente ou de outra pessoa mostra "Essa reserva não está mais ativa". O cartão saiu para `app/(painel)/reservas/reservation-card.tsx` (a lista usa o mesmo). Conferido no navegador (`dev`, computador e celular, logado como cliente e como outra conta; o login volta para a reserva). Testes: 326 (a única falha foi o teste que depende da hora, rodado às 00:15; repetido às 00:31, 33/33).

**Feito em 17/12 (à noite):**
- **Migração `0013`** (branch `chore/migracao-0013`): apaga as colunas antigas `professional` de `users`, `services`, `reservations`, `closures` e `notifications`. Antes de rodar, conferido no `dev` e na produção que toda linha com o nome antigo tinha o `professional_id` (0 sem código). Rodada no banco de teste (326/326), no `dev` e na produção, nessa ordem; o site no ar respondeu 200 depois. Sem deploy necessário: o código não usa essas colunas desde 15/12.
- **Horários livres mais leves** (branch `perf/horarios-livres`): `getBookingBusy` lê só data, hora, serviço, profissional e "é do cliente", em linhas, em vez do JSON da reserva inteira. Com 1 ano: 84,5 KB → **17,4 KB** por consulta; tráfego estimado **1,1 → 0,73 GB/mês** (meta de < 1 GB cumprida). Teste novo em `tests/read-parts.test.ts` (remarcação com `ignoreId`). Testes: 326/326. Conferido no navegador: "Corte com Heitor" em 18/12 pula de 12:45 para 15:00 por causa da reserva das 13:45.
- **"Mostrar mais" do Chat conferido** no `dev` com 35 clientes temporários (apagados depois): 30 na lista + "Mostrar mais (9)", que traz os 39; busca "Temp 3" traz exatamente os 9 certos.
- **Lembrete ao cliente ligado na produção**, 1 hora antes (o padrão da tela; dá para mudar em Configurações → Lembrete ao cliente).
- Contas de teste apagadas da produção e presença da reserva de 09/12 marcada (ver "Antes (2026-12-15)").

**Teste que depende da hora:** `tests/notifications.test.ts` ("aviso que muda de horário volta a ser novo") cria uma reserva de hoje às 00:30 e espera que já tenha passado; falha se a suíte rodar entre 00:00 e 00:30. Também: rodar a suíte com o Mac em repouso derruba as conexões com o banco de teste (`ECONNRESET`); usar `caffeinate -i pnpm test`.

### Histórico desta etapa (2026-12-16 e 17)


**Otimização do acesso ao banco feita, na branch `perf/otimizacao-banco` (junta na `homolog` e publicada na `main` em 16/12).** Plano: `app/doc/plans/2026-12-15-otimizacao-banco.md`; números em `RELATORIO_CAPACIDADE.md`, seção 9. Com 1 ano de dados, o tráfego estimado caiu de ~144 GB/mês para **~1,4 GB/mês** (grátis: 5 GB). O pico de 20 pessoas passou de minutos para segundos, sem falhas. Testes: 321/321 (pnpm test, 16/12, com o código final).

**O que mudou (sem tela nova):**
- `updateParts` em `db.ts`: grava lendo só as linhas que a ação usa, com travas por chave (`agenda|<data>`, `reserva|<id>`, `conta|<id>`, `email|<e-mail>`, `sino|<id>`, `lembretes`). Pega a trava global compartilhada; o `updateDb` (ações raras do admin) continua com ela exclusiva e espera as parciais. A gravação atualiza só as colunas que mudaram.
- Lembretes: desligado = 1 consulta pequena; ligado = só as candidatas. A rotina roda das 06:00 às 22:45 (antes, a cada 15 min o dia todo).
- E-mails, chat (mandar, ler, marcar lida, lista de conversas), sino, agendar/remarcar/cancelar (cliente e painel), presença, login, cadastro, perfil, senha, redefinição, descadastro, ficha do cliente, histórico com cliente ou período, horários livres da API, equipe, serviços, configurações: tudo lê só o necessário.
- Moldura do painel: os 100 avisos e as 100 mensagens mais novos dos 30 dias, as não lidas e as reservas desta semana até hoje (era tudo de 30 dias + todas as contas).
- `vercel.json`: funções em São Paulo (`"regions": ["gru1"]`).
- Migração **`0012`** (só índices): conversa por data, não lidas, agenda do profissional, sessões. **A remoção das colunas antigas `professional` passa a ser a `0013`** (o `drizzle-kit generate` gera sozinha; conferido).
- `scripts/carga.ts`: teste de carga, só no banco de teste (`pnpm exec tsx --env-file=.env.test scripts/carga.ts 90 365`).

**Clientes e Histórico paginados no banco (16/12, branch `perf/paginacao-admin`, junta na `homolog`):** o banco filtra, ordena, conta e devolve só as 25 linhas da página: 2,3 MB → ~20 KB com 1 ano (`listCustomers` em `customers.ts`, `queryHistory` em `history.ts`, SQL comum em `list-sql.ts`). Testes: 324/324. Publicado na `main` em 16/12 (`5720d64`).

**Lista de Conversas paginada no banco (17/12, branch `perf/paginacao-conversas`, junta na `homolog` e publicada na `main`, `83b3e1f`):** `listConversations` e `getChatCustomer` em `chat.ts`; o filtro de clientes do barbeiro virou `scopedCustomersSql` em `customers.ts`. A lista mostra 30 clientes, "Mostrar mais" soma 30 (até 600), a busca roda no servidor (`?q=`, 0,3 s depois da última tecla) e a conversa aberta carrega mesmo fora da página. O Início do admin pega só as 3 conversas recentes. Com 1 ano: 260 KB → 10 KB por recarga (a tela recarrega a cada 5 s). Tráfego estimado: 1,4 → 1,1 GB/mês. Testes: 326/326 (6 deles repetidos de manhã: à noite o Mac entrou em repouso e derrubou as conexões com o banco de teste).

**Ficou de fora:** Exclusão de conta e as ações de equipe, catálogo, configurações e marketing continuam com `updateDb`.

**Publicado em 16/12/2026** (`main` em `9e03d3d`):
1. ✅ `0012` rodada no banco de produção e no branch `dev` do Neon, antes do push. Os 4 índices conferidos nos dois.
2. ✅ Push da `homolog` na `main`. Deploy pronto em 34 s.
3. ✅ `vercel inspect`: funções em `gru1`. `/agendamento`: 0,26 a 0,39 s (a primeira, com a função acordando, 0,79 s; antes ~0,6 s).
4. ✅ `0013` (apaga as colunas antigas `professional`) rodada em 17/12.

**Decisão do dono (Task 10 do plano):** Neon pago (horas de processamento: ~100 a 125 h/mês contra 100 h grátis) e Vercel Pro (uso comercial). Resend grátis atende.

## Antes (2026-12-15)

**Próximo passo: otimizar o acesso ao banco antes de abrir para o movimento previsto.** A análise de capacidade (`app/doc/RELATORIO_CAPACIDADE.md`) mostrou que, com 17 agendamentos, ~20 conversas e ~500 acessos por dia, o código atual estoura o tráfego grátis do Neon em ~2 semanas e trava em picos de uso (gravações em fila na trava única segurando as 5 conexões). O Postgres em si sobra. O plano está em `app/doc/plans/2026-12-15-otimizacao-banco.md`, em 10 tarefas por ordem de impacto:
1. rotina de lembretes;
2. e-mails;
3. região da Vercel em São Paulo;
4. índices;
5. chat e sino com gravação direta;
6. agendamento com trava por profissional e dia;
7. login e cadastro;
8. telas do admin com páginas;
9. teste de carga de verificação;
10. planos pagos (Neon por horas de processamento, Vercel Pro por uso comercial), que é decisão do dono.

Achados da mesma análise que não dependem do plano:
- ~~contas de teste esquecidas na produção~~ **Apagadas em 2026-12-17** (com ok do dono, numa transação só): `admin@shm.test`, `heitor@shm.test`, `cliente@shm.test`, as duas `delivered+shm-…@resend.dev`, mais "vagner teste" (`heyzezo@live.com`) e "Milheiro teste" (`milheiro@test.com`), com as reservas, mensagens, sessões e avisos delas. Ficaram 3 contas; `vagnerzezo@live.com` é o admin (papel `admin`, todos os menus);
- ~~lembrete ao cliente nunca foi ligado~~ **Ligado em 2026-12-17**, 1 hora antes (Configurações → Lembrete ao cliente);
- ~~5 de 6 reservas passadas sem presença marcada~~ **Resolvido em 2026-12-17:** as das contas de teste saíram com elas; a de 09/12 (`vagner@manux.com.br`, Barba com Jimmy) foi marcada "compareceu" com ok do dono. As 2 reservas da produção estão com presença.

**Situação:** duas mudanças por dentro, sem tela nova (branches `feat/profissional-id` e `perf/agenda-consultas`), **publicadas em produção em 2026-12-15**: migração `0011` rodada na produção antes do push, deploy "Ready", site, login, agendamento e API respondendo 200, nenhuma reserva sem código depois do deploy. No mesmo dia foram publicadas duas correções de tela: a área do cliente usa a largura toda no computador, e o chat desce até o fim ao enviar mensagem (cliente e admin). Testes: 305/305 (incluindo `tests/read-parts.test.ts`); conferido no navegador no banco `dev` (renomear, adicionar e remover profissional, agenda, histórico, equipe, serviços, agendamento) e a API do barbeiro.

**1. Profissional com código próprio** (branch `feat/profissional-id`, migração **`0011`**)
- Cada profissional tem um código fixo (`professionals.id`, ex.: `heitor`); serviços, reservas, dias fechados, contas e avisos guardam o código em `professional_id`. O nome é só o que aparece na tela: renomear troca só o nome.
- Remover não apaga mais: marca `removed_at`. Some das listas e do agendamento, mas o histórico continua com o nome, e o código não é reaproveitado (um "Jimmy" novo depois de remover o antigo vira `jimmy-2`).
- A `0011` é a fase "expandir": cria as colunas novas, preenche a partir dos nomes e troca a chave de `professionals` para o código. As colunas antigas `professional` ficam no banco, sem uso. Nome citado em alguma tabela de alguém que já tinha saído do cadastro volta como removido. Catálogo padrão (tabela vazia) é gravado com Heitor e Jimmy.
- API: `professional` continua sendo o nome; entrou `professionalId` em usuário, serviço e agenda do barbeiro (`openapi.yaml`).
- Conferido: a migração num esquema separado do banco de teste, com acentos, profissional já removido e catálogo padrão (desfeita no fim).

**2. Leitura só do que a tela precisa** (branch `perf/agenda-consultas`, sem migração)
- `readParts` em `db.ts`: lê só as tabelas e as linhas pedidas, numa consulta só, no mesmo formato do `readDb`.
- Passaram a usar: agenda (`getAgenda`, só o período e os clientes dele), horários livres (`getBookingBusy`, de hoje em diante), reservas do cliente, catálogo, regras da agenda, dados do estúdio, a moldura do painel (sino e contador do chat: só os últimos 30 dias, as não lidas e as reservas da semana em diante) e a da área do cliente.
- Medido no banco de teste com 5.000 reservas e 5.000 mensagens: banco inteiro 6.060 ms; agenda de uma semana 161 ms; horários livres 154 ms; moldura do painel 527 ms.
- `tests/read-parts.test.ts` confere que cada leitura parcial dá o mesmo resultado da conta feita sobre o banco inteiro.
- **Continua lendo o banco inteiro:** toda gravação (`updateDb` carrega tudo e trava as outras gravações), Clientes, Chat, Histórico (todas as reservas, de propósito), Configurações e Marketing. Rever quando o volume crescer; a gravação é a mudança grande.

**Para ir para a produção (nesta ordem)** — itens 1 a 4 feitos em 2026-12-15 (no 4, nenhuma reserva precisou); falta o 5.
1. Rodar a migração `0011` no banco de produção **antes** do push na `main` (`node node_modules/drizzle-kit/bin.cjs migrate`). O código antigo continua funcionando com ela (só não consegue adicionar profissional nesse intervalo).
2. Rodar a mesma migração no branch `dev` do Neon (passar o `DATABASE_URL_UNPOOLED` do `.env.local` na linha de comando).
3. Push da `homolog` na `main`.
4. Logo depois do deploy, se alguém marcou horário entre a migração e o deploy (o código antigo grava só o nome; sem o código, a reserva fica com o profissional do serviço), preencher no banco de produção:
   `UPDATE reservations r SET professional_id = p.id FROM professionals p WHERE r.professional_id IS NULL AND r.professional = p.name AND p.removed_at IS NULL;`
   Para quase nunca precisar: migrar e subir em seguida.
5. ✅ **Feito em 17/12:** migração `0013` (a `0012` virou a dos índices em 16/12) apagando as colunas antigas `professional` (users, services, reservations, closures, notifications). O snapshot da `0012` ainda lista essas colunas, então o `drizzle-kit generate` gera o `DROP` sozinho.

## Mais antes (2026-12-10)

**Situação:** tudo abaixo está **publicado em produção** (`main` e `homolog` iguais no commit `08e9448`, deploy da Vercel "Ready", site e login respondendo 200, rota do lembrete 401 sem senha). Testes: 300/300. Nada pendente do lado do código.

**Instalar no iPhone (2026-12-10, branch `feat/instalar-iphone`, sem migração):** a Apple não deixa site se instalar sozinho, então a faixa "Instale o app do estúdio" ganhou no iPhone o botão **Instalar**, que abre uma janela com os 3 passos desenhados do Safari (Compartilhar → Adicionar à Tela de Início → Adicionar). No navegador de dentro do Instagram/WhatsApp/Facebook etc., que antes não mostrava nada, a faixa pede para abrir no Safari, com "Copiar link". Android continua com o botão que instala direto. Conferido simulando iPhone (Chromium com o user agent do iPhone); falta ver num iPhone de verdade.

**Publicado em 2026-12-10, em ordem:**
1. **Avisos de chat e lembrete ao cliente** (branch `feat/avisos-chat-lembrete`): migração `0009` rodada na produção antes do push.
2. **Sino: ler um a um** (branch `feat/sino-ler-por-item`, commit `ccd6ba2`): migração `0010` rodada na produção antes do push.
3. **Pontos menores** dos avisos, do lembrete e da área do cliente, incluindo o **lembrete por e-mail** (branch `fix/pontos-menores-2`, commit `b07b30b`, sem migração).
4. **E-mail "Agendamento remarcado"** (branch `feat/email-remarcacao`, commit `743187d`, sem migração).
5. **Botão Instalar no iPhone** e aviso para abrir no Safari (branch `feat/instalar-iphone`, commit `08e9448`, sem migração).

**Falta com o dono** (lista completa em 2026-12-10; do lado do código não há nada pendente):

*No painel da Vercel e no app*
1. ~~Vercel → Schedules: o `lembretes` apareceu e está ativo.~~ **Conferido em 2026-12-17:** ativo (`*/15 6-22 * * *`, America/Sao_Paulo); as 20 execuções mais recentes (18:01 a 22:46) com sucesso.
2. ~~Ligar o lembrete em Configurações → Lembrete ao cliente~~ **Ligado em 2026-12-17**, 1 hora antes.

*No celular de verdade (Android e iPhone com o app instalado)*

3. Ativar os avisos como cliente e como barbeiro; mensagem nos dois sentidos (no Android, com a conversa aberta, o aviso não deve aparecer).
4. Um lembrete chegando: no celular para quem ativou os avisos e por e-mail para quem não ativou.
5. Remarcar um horário e conferir o e-mail com o horário novo e o antigo ("Antes").
6. Sino: clicar num aviso (só ele sai da contagem) e "Marcar todas como lidas".
7. iPhone: tocar em **Instalar** e seguir os 3 passos; abrir o link pelo Instagram ou WhatsApp e conferir a faixa "abra no Safari" com **Copiar link**. Se já tocou em "Agora não" antes, testar numa aba privada.
8. iPhone: campos de e-mail não aceitam espaço no Safari; teclado no chat, área segura embaixo, folhas de baixo.

O aviso chegando de verdade no aparelho não dá para testar daqui (o navegador automatizado recusa a inscrição de push); o lado do servidor está coberto pelos testes automáticos.

*Outros*

9. Criar pelo painel o acesso de barbeiro do Heitor com o e-mail real (Configurações → Profissionais) e, com ele, marcar e cancelar uma reserva para fechar o teste de e-mail (item 1.6).
10. Domínio próprio (item 1.5), por último, decidindo junto o remetente dos e-mails.

*Na máquina do dono*

11. `sudo rm -rf .next` (pasta do Next com dono root; até lá, `NEXT_DIST_DIR=.next-test pnpm dev --port 3001`).
12. Opcional: trocar a senha do banco `dev` no Neon (apareceu numa conversa) e atualizar o `.env.local`.

Documentos: desenho `app/doc/specs/2026-12-04-avisos-chat-lembrete-design.md`, plano `app/doc/plans/2026-12-04-avisos-chat-lembrete.md`.

**Sino: ler um a um (2026-12-10, branch `feat/sino-ler-por-item`, migração `0010`) — publicado**
- Pedido do dono: abrir o sino não marca mais tudo como lido. Cada aviso fica marcado (bolinha vermelha) até ser clicado; no alto da lista, "Marcar todas como lidas" (some quando não há novos).
- Coluna `users.notifications_read` (jsonb, chaves "id|horário"): "Confirme quem veio" volta a ser novo quando o horário dele muda. "Marcar todas" continua usando `notifications_seen_at` e limpa a lista.
- No celular a lista do sino passou a ocupar a largura da tela (antes saía pela esquerda).
- Testes 295/295; conferido no navegador (computador e 390 px) no banco `dev`. Migração `0010` aplicada no `dev`, no banco de teste e na produção (antes do push).
- Servidor local: `.next/dev/lock` é do root (criado em 10/12 17:39) e o `pnpm dev` falha com "Permission denied". Contorno: `NEXT_DIST_DIR=.next-test pnpm dev --port 3001` (pasta ignorada pelo git; outra pasta não ignorada quebra o CSS do Tailwind). Para resolver: `sudo rm -rf .next`.

**Avisos de chat e lembrete (branch `feat/avisos-chat-lembrete`) — publicado; o que a branch faz**
- **Reservas → barbeiro:** cliente marca, remarca ou cancela e o barbeiro (e o admin) recebem aviso. Já funcionava desde 2026-11-26; só conferido.
- **Chat nos dois sentidos:** cliente escreve → admin e os barbeiros que veem o cliente no chat (outro barbeiro não); estúdio escreve (resposta, "Avisar o cliente" da agenda, marketing) → o cliente. A mensagem automática "Remarquei…" não avisa (já tem o aviso de remarcação). Quem avisar é decidido na mesma gravação da mensagem (`app/_lib/push/chat-recipients.ts`); o envio vai depois da resposta.
- **Cliente pode ativar os avisos** em Meus dados; em Mensagens, enquanto não ativou, o subtítulo vira "Quer saber quando o estúdio responder? Ative os avisos" (também no iPhone sem o app instalado).
- **Lembrete do horário ao cliente:** Configurações → Lembrete ao cliente (desligado por padrão; 30 min, 1h, 2h, 3h ou 1 dia). Rodada a cada 15 min (Vercel Schedules `lembretes` em `vercel.json`, rota `/api/lembretes/executar` com `CRON_SECRET`, `app/_lib/reminders.ts`). Chega entre a antecedência escolhida e até 30 min antes dela (atraso de até 15 min por rodada no plano Hobby), nunca depois; a menos de 5 min do horário não envia. Um por reserva (`reservations.reminder_sent_at`, migração **`0009`**); cancelada não recebe; remarcar apaga a marca e vale de novo. Texto: "Lembrete do seu horário" / "Corte com Heitor hoje às 13:00." Tocar abre `/reservas`.
- A checagem do `CRON_SECRET` foi para `app/_lib/cron-auth.ts` e vale também para a rota do marketing.

**Antes de ir para a produção (nesta ordem)** — itens 1 e 2 feitos em 2026-12-10; 3 a 5 estão em "Falta com o dono" no alto.
1. ~~Rodar a migração `0009` no banco de produção **antes** do push na `main`~~ feito em 2026-12-10: `node node_modules/drizzle-kit/bin.cjs migrate`. Sem ela o site inteiro quebra (toda leitura do banco pede a coluna nova; o build falhou no banco `dev` por isso). A coluna aceita nulo, então o código antigo continua funcionando com ela.
2. ~~Rodar a mesma migração no branch `dev` do Neon~~ feito em 2026-12-10 (coluna `reminder_sent_at` conferida). Atenção: o `drizzle.config.ts` lê o `.env` (produção); para o `dev`, passar `DATABASE_URL_UNPOOLED` do `.env.local` na linha de comando.
3. Depois do deploy: conferir no painel da Vercel (Schedules) que o `lembretes` apareceu e está ativo.
4. Ligar o lembrete em Configurações → Lembrete ao cliente.
5. Teste no celular de verdade (Android e iPhone com o app instalado): ativar os avisos como cliente e como barbeiro; mensagem nos dois sentidos; um lembrete chegando.

**Não testado (fica com o dono):** o aviso chegando de verdade no aparelho. O Chromium do Playwright e o Chrome controlado por automação recusam a inscrição de push ("permission denied"). Conferido no servidor de teste (porta 3100): a rota do lembrete (401 sem senha; `{"sent":1}` e depois `{"sent":0}` com reserva na janela), Configurações salva e volta preenchida, o cartão do cliente e a linha em Mensagens. Quem recebe e os textos estão nos testes automáticos (`tests/chat.test.ts`, `tests/reminders.test.ts`, `tests/push.test.ts`, `tests/cron.test.ts`).

**Decisões tomadas na execução (com o custo se estiverem erradas)**
1. ~~Lembrete abre `/reservas`, porque a página de uma reserva só não existe.~~ **Resolvido em 2026-12-18:** o lembrete abre `/reservas/<id>` (ver "Feito em 18/12").
2. Rodada por endereço protegido por senha (`path` + `CRON_SECRET`), igual ao marketing, em vez da função privada do Vercel Schedules: `@vercel/schedules` não está instalado e não deu para confirmar o caminho da função do Next sem `vercel build` com a conta. Custo: a rota é pública, protegida só pela senha.
3. Texto do lembrete não repete o profissional quando o nome do serviço já o tem ("Corte com Heitor hoje às 13:00."). Sem custo.
4. A resposta da rota (`sent`) conta também os lembretes marcados de quem não tem aparelho inscrito. Custo: o número pode ser maior que os avisos entregues.
5. A linha "Ative os avisos" aparece também no iPhone sem o app instalado (Meus dados explica como instalar). Custo: uma linha a mais no cabeçalho do chat.
6. O cartão de avisos da equipe passou a citar as mensagens dos clientes. Sem custo.
7. A ação de ativar os avisos (`subscribePush`) não tem teste automático; fica para o teste no aparelho. Custo: erro nela só aparece no navegador.
8. Melhoria pedida pela revisão: cada mensagem do chat não relê mais o banco inteiro para decidir quem avisar. Sem efeito visível.

**E-mails do sistema conferidos (2026-12-10)** — branch `feat/email-remarcacao`, sem migração — publicado:
- Conferido no Resend: boas-vindas, agendamento e senha entregues em produção; cancelamento só nos testes de 01/12 (ninguém cancelou em produção ainda); lembrete ainda não publicado. Os 5 montam sem marcador sobrando e com o link certo.
- **Novo e-mail "Agendamento remarcado"** (editável em Marketing → Templates → E-mails do sistema): vai quando o cliente remarca (site e API) e quando o estúdio remarca com "Avisar o cliente pelo chat e por e-mail". Card com o horário novo e uma linha "Antes".
- **`.env.local` com `RESEND_API_KEY=` vazio**: o `pnpm dev` herdava a chave da produção e mandou 5 bounces e 1 atraso para `cliente@shm.test` (26/11 a 04/12). Para testar envio, comentar a linha e usar `delivered@resend.dev`.
- Cliente "Milheiro teste" na produção (e-mail `@test.com`, 2 bounces em 21/11): o dono decidiu deixar a conta como está. Evitar marcar ou cancelar por ela com o "avisar" ligado, para não gerar novo bounce.
- Ficou como está: cliente cadastrado pelo painel não recebe boas-vindas (a senha é passada pessoalmente); marcar/cancelar/remarcar pelo estúdio só manda e-mail com "avisar" ligado.

**Pontos menores — feitos e publicados em 2026-12-10** (branch `fix/pontos-menores-2`, sem migração):
- Título do aviso de mensagem do estúdio: "Mensagem de Heitor" (neutro, serve para resposta e para mensagem iniciada pelo estúdio); sem autor, o nome de Configurações → Dados do estúdio.
- Lembrete: marcar ou remarcar já dentro da janela marca a reserva como "não precisa" (`resetReminder` em `app/_lib/reminders.ts`), então ninguém recebe lembrete minutos depois de marcar.
- Lembrete por **e-mail** para quem não tem aparelho inscrito nos avisos (mesma rodada; texto editável em Marketing → Templates → E-mails do sistema → "Lembrete do horário"). Sem Resend configurado, só marca.
- `public/sw.js`: aviso de chat não aparece se a mesma conversa está aberta e em foco. No Safari (iPhone/Mac) aparece sempre, porque o Safari cancela a inscrição de quem recebe aviso sem mostrar nada.
- `REMINDER_OPTIONS` foi para depois dos imports de `db.ts`.
- Continua: fora da Vercel (no computador) não há temporizador do lembrete; chamar a rota à mão (comando no `README.md`).

## Antes (2026-12-01)

**Feito em 2026-12-01:**
- Reserva de ponta a ponta no branch `dev` sem erro (detalhes em "Falta conferir", item 3, mais abaixo); os pontos achados foram corrigidos no branch `fix/pontos-do-teste-reserva` e publicados.
- **Campos de e-mail não aceitam espaço** (pedido do dono, commit `3e559fb`, publicado e conferido em produção). Vale para todos os campos `type="email"` do site (login, cadastro, esqueci a senha, Meus dados, ficha e novo cliente, profissionais, perfil, estúdio, envio de teste dos templates) e para os que forem criados depois: `app/_components/email-no-spaces.tsx`, montado uma vez em `app/layout.tsx`, barra no `beforeinput` o espaço digitado e tira os espaços do que for colado ou vier do corretor. O servidor já fazia `trim()` no e-mail. Conferido no Chrome (computador e celular) e no site publicado. **Falta:** conferir no Safari do iPhone (o WebKit não está instalado na máquina).
- **Branch `homolog` criada** a partir da `main` (pedido do dono): os ajustes vão primeiro para ela e depois para a `main`. Fluxo e comandos no `README.md`, seção "Branches: homolog → main". Por ora só no Git: sem banco nem variáveis na Vercel para ela (o dono pediu para não mexer na Vercel agora), então a conferência é local.
- **Script de contas de teste** (`scripts/criar-contas-teste.ts`, commit `27ce1f3`): passou a usar só o `DATABASE_URL` do `.env.local` (branch `dev` do Neon) e para se ele não existir, em vez de cair no `.env` da produção; ganhou a conta de barbeiro `heitor@shm.test` (profissional Heitor). Conferido: sem `.env.local` ele para sem conectar; no `dev`, as 3 contas criadas com papel certo e senha batendo com `.data/contas-teste.txt` (senhas regeneradas nesse dia). Foi para a `main` pelo PR #1 (`homolog` → `main`, commit `980c178`); `main` e `homolog` ficaram iguais.
- A `main` local seguia duas branches remotas (`main` e `feat/api-v1`) e recusava o push; agora segue só a `origin/main`.

**Feito em 2026-11-19:**
- 1.1 Admin real em produção (conta pessoal do dono); contas `@shm.test` apagadas da produção.
- 1.3 Limite de cadastros por IP (10/hora), migração `0004`.
- 1.4 Backups do Neon conferidos: snapshot `base-2026-11-19-admin-real` e restauração testada (ver "Como restaurar").
- 1.6 E-mails de boas-vindas e redefinição de senha conferidos em produção.
- Seção 2, itens 1, 2, 6, 7 e o "+55" do 8; o corte do chat da seção 4.
- Celular: boas-vindas do login em `/`, painel com animação, Esqueci/Criar nova senha no mesmo layout (`MobileSheet`); botão de olho em todos os campos de senha.

**Feito em 2026-11-20** (desenhos e planos em `app/doc/specs/` e `app/doc/plans/`):
- **Área do barbeiro** (`2026-11-20-area-barbeiro`): todo barbeiro tem, fixo, Minha agenda (calendário com marcar/remarcar/cancelar), Clientes (só os que já atendeu; a ficha abre para qualquer horário com ele), Histórico (só os dele) e Meus dados. Configurações → Equipe só com Admin/Barbeiro. Barbeiro não troca e-mail nem autorizações do cliente. Barbeiro sem profissional vai para Meus dados.
- **Início do admin** (`2026-11-20-inicio-chat-notificacoes`, parte 1): números (Hoje, Faturado) e a agenda do dia no visual da Agenda.
- **Chat do barbeiro** (parte 2, migração `0006`): menu Chat com os clientes dele, na conversa única do estúdio; o cliente vê o nome de quem respondeu.
- **Sino de notificações** (parte 3, migração `0007`): ao lado do ícone de usuário, para admin e barbeiro; marcações, remarcações, cancelamentos, mensagens, dia fechado, "Confirme quem veio", cliente novo e falhas de envio. Abrir marca tudo como visto; avisos com mais de 30 dias são apagados.
- Ícone de usuário do barbeiro leva a Meus dados (`/conta`).

**Feito em 2026-11-23:**
- Snapshot do Neon trocado (`base-2026-11-23-sino-chat`) e a seção 3 conferida no navegador.
- Seção 4: Descadastrar no layout de celular; barbeiro salva Meus dados sem telefone; admin define nova senha do barbeiro; e-mails de marketing com o rodapé do estúdio.
- Seção 2 inteira: limite de login também em paralelo; login com o mesmo tempo com ou sem conta; `Authorization` não-Bearer não derruba o cookie; API recusa cookie vindo de outro site; foto do login conferida.
- Pontos menores: login/cadastro não perdem o que foi digitado; sino não marca como visto aviso que não apareceu, leva os avisos ao renomear profissional, mostra a remarcação do cliente uma vez, junta falhas de marketing num aviso e passa o foco para a lista; cancelamento do barbeiro registrado como barbeiro; barbeiro sem profissional vê só Meus dados; 404 do painel leva direto ao início de cada um.

**Feito em 2026-11-25** (lista de ajustes do dono, em `Analise.md`):
- Seção 2 enviada e no ar.
- Celular do cliente: menu e ícone de usuário juntos à direita; card de serviço mais baixo (tempo em cima do preço); sem "+ Fila de espera" (não fazia nada); escolher o dia abre calendário e horários numa janela; confirmação sem Observação; cards de Minhas reservas e da confirmação não quebram mais.
- Login no computador com botões em pílula como no celular; Início do admin sem "Confirme quem veio" (continua no sino) e com Próximos dias na largura toda; Desativar e Excluir lado a lado no detalhe do cliente.
- Profissionais saíram de Serviços e foram para Configurações; linha de serviço no celular arrumada.
- E-mails do sistema com textos editáveis (Marketing → Templates → E-mails do sistema): assunto, título, texto, botão e observações, com marcadores; link, card da reserva e rodapé continuam automáticos; "Voltar ao texto original". Guardado em `settings` (chave `systemEmails`), sem migração.
- Sino: decidido com o dono que **admin vê o que outro admin fez** (menos o que ele mesmo fez), que já era o comportamento; ficou um teste para isso. Admin excluir cliente agora avisa os horários futuros cancelados (como quando o próprio cliente exclui a conta).
- Código: saiu o campo `menus` de `Customer` e o `menusOf` (sem uso desde a área do barbeiro). A coluna `users.menus` continua no banco, sem uso; a resposta de login/cadastro da API não traz mais `menus`.
- Horários de 15 em 15 min: não reproduziu (em produção o intervalo já é 45 min). Em 2026-11-26 o dono confirmou que não aparece mais: resolvido.

**Feito em 2026-11-26** (branch `feat/pwa`; desenho `app/doc/specs/2026-11-26-pwa-design.md`, plano `app/doc/plans/2026-11-26-pwa.md`):
- Decidido com o dono: o "app de celular" é um **PWA** (o próprio site instalável), não app de loja. Parte A (instalar) feita; parte B (notificações no celular) fica para depois.
- Manifesto (`app/manifest.ts`): nome "Studio Heitor Macks", embaixo do ícone **"SHM"**, abre em `/` em tela cheia, preto `#121212`. Ícones gerados por `node scripts/gerar-icones-app.mjs` (logo branco sobre preto) em `public/icons/` e `app/apple-icon.png`.
- Faixa "Instale o app do estúdio" no alto das áreas logadas, só no celular: no Android, botão "Instalar"; no iPhone, o caminho Compartilhar → "Adicionar à Tela de Início". "Agora não" esconde naquele aparelho; some quando já está instalado. Não aparece no login nem no computador.
- `pnpm test` com 213 de 213 (inclui `tests/pwa.test.ts`). Sem migração. (Depois da parte B: 244 de 244.)
- Como instalar à mão: **Android/Chrome** → menu ⋮ → "Instalar app"; **iPhone/Safari** → Compartilhar → "Adicionar à Tela de Início" (no navegador do Instagram/Facebook não dá: abrir no Safari).

**Avisos no celular (PWA parte B), 2026-11-26** (branch `feat/push`; desenho `app/doc/specs/2026-11-26-push-design.md`, plano `app/doc/plans/2026-11-26-push.md`):
- Barbeiro (e admin que ligar) recebe no aparelho, na hora, reserva **marcada, remarcada e cancelada** da agenda dele, com a regra do sino. Cartão "Avisos no celular" em **Meus dados** (barbeiro) e **Perfil** (admin); cliente não vê. No iPhone só com o app instalado (iOS 16.4+).
- Tabela `push_subscriptions` (migração `0008`), presa à sessão: sair, trocar senha, ser desativado ou excluído apaga. Envio com `web-push` depois da resposta (`after()`), urgência alta; 404/410 apaga a inscrição. Service worker `public/sw.js` (sem cache).
- Chaves: `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (mailto do dono) no `.env`; as de teste no `.env.test`. Na Vercel (produção) desde 26/11.
- Conferido no navegador por partes (o Chrome automatizado recusa a inscrição real): cartão, gravação, envio cifrado pelo servidor, aviso mostrado pelo service worker, sair/entrar, permissão negada, iPhone fora do app. **Falta:** aviso de verdade num celular.
- Pontos menores da revisão **feitos em 2026-11-26** (branch `fix/pontos-menores`): envio agendado com `after()` direto no `updateDb`; tempo limite de 10 s; só endereços de serviços de push conhecidos (Google, Mozilla, Microsoft, Apple); `clients.claim()` e abrir janela nova se não der para navegar; service worker instalado só ao "Ativar"; envio lê só as colunas de usuários; "Verificando…" no cartão. Faixa de instalar: toque duplo não gera erro; "Agora não" vale até recarregar mesmo sem armazenamento. App instalado não trava mais em pé.
- Ficaram de lado de propósito: ícones um pouco borrados (precisa de um logo maior ou em vetor do dono); marcou-e-cancelou em seguida pode deixar o aviso errado no celular (raro; precisaria de fila com ordem).

**Redesign da área do cliente, 2026-11-26** (branch `feat/redesign-cliente`; desenho `app/doc/specs/2026-11-26-redesign-cliente-design.md`, plano `app/doc/plans/2026-11-26-redesign-cliente.md`; telas no canvas "SHM — Área do cliente"):
- Primeira de três partes do redesign (depois: painel no celular, painel no computador). Admin e barbeiro não mudaram (barbeiro em Meus dados continua na moldura antiga).
- Moldura nova só do cliente (`app/_components/client/`): fundo `#f5f5f4` sem a foto; celular com barra de cima de 56 px e **tab bar** embaixo (Início, Agendar, Reservas, Mensagens com contador); computador com sidebar de 248 px (Novo agendamento, nome, Meus dados e Sair no rodapé). Títulos em Barlow Condensed. `viewportFit: "cover"` ligado no app inteiro para as áreas seguras do iPhone.
- Agendar em 3 passos com barra de progresso: lista compacta de serviços com a cor do profissional; horário com faixa de 4 dias ("N livres") + "Outra data" no celular e calendário + horários no computador; escolher o horário e tocar em **Continuar**. Confirmação com barra fixa no celular (sem Observação, decisão de 25/11) e resumo à direita no computador. Remarcar usa o mesmo seletor.
- Minhas reservas com abas Próximas/Anteriores (`?ver=anteriores`) e aviso de confirmação que fecha. Mensagens em tela cheia no celular; no computador, próximos horários ao lado.
- Conferido no navegador (390 e 1440 px) sem gravar no banco: reservar, remarcar, cancelar e mandar mensagem não foram enviados (as ações do servidor não mudaram). **Falta:** conferir num iPhone de verdade (teclado na conversa, área segura) e um fluxo completo de reserva.
- `pnpm test` com 253 de 253; `tsc` e lint sem erro.
- Decisões tomadas durante a execução (estão também no plano, seção de cada tarefa): `viewportFit: "cover"` no app inteiro; barra de cima com o logo some no agendamento, no remarcar e em Mensagens; faixa "Instale o app" só nas telas com a barra de cima; 4 dias sugeridos (com 5 o "Outra data" saía da tela); visitante vê "Entrar" no rodapé da sidebar; voltar da confirmação leva ao horário do último serviço; "Sim, cancelar" em vermelho; tab bar com 65 px + área segura.
- **Revisão final (2026-11-27), as 3 abaixo já corrigidas:**
  1. **Importante, Mensagens no computador:** com conversa longa a página inteira cresce, em vez de rolar só dentro da conversa, e o campo de escrever cai para fora da tela. Causa: `app/(painel)/mensagens/page.tsx` (`lg:h-auto lg:min-h-[480px] lg:flex-1`) dentro do `<main>` sem altura limitada em `app/_components/client/client-frame.tsx`. Correção pensada: no computador, envolver título + conversa num bloco `lg:h-[calc(100dvh-5rem)] lg:flex lg:flex-col` e a grade com `lg:min-h-0 lg:flex-1 lg:grid-rows-[minmax(0,1fr)]`. Reproduzir antes no navegador (dá para simular colando 40 parágrafos na lista de mensagens, sem gravar no banco).
  2. **"Entrar" da sidebar do visitante perde os serviços escolhidos:** `client-sidebar.tsx` usa `href="/login"` sem `next`; trocar por `loginHref` com o caminho e a busca atuais.
  3. **Confirmação do Remarcar no iPhone:** sem tab bar e sem barra fixa, sobra só `pb-6`; os botões podem ficar sob a barra do iPhone. Somar `env(safe-area-inset-bottom)` ao espaço de baixo quando `hidesTabs` for verdadeiro.
- **Pontos menores da revisão — feitos em 2026-12-10** (branch `fix/pontos-menores-2`): toast acima da barra de ação (`data-barra-acao` + `has-[]` na `ClientFrame`); dia de "Outra data" continua na faixa ao tocar em outro dia; "voltar" do passo 3 volta ao último serviço escolhido; resumo da confirmação gruda com `lg:top-10`; `<h1>` no celular na confirmação do Remarcar; `required` no rádio de pagamento. O ponto do `viewportFit` no admin não precisou: as barras de cima e de baixo do painel já usam a área segura.

**Pontos menores que sobraram** (os feitos estão nos resumos acima):
- Sino: o número pode atrasar até 30 s ao trocar de página (é o intervalo da atualização automática). Deixado assim de propósito: corrigir pediria recarregar a moldura a cada troca de página (o dobro de consultas).
- Barbeiro: admin de `ADMIN_EMAILS` não é rebaixado de verdade (hoje `ADMIN_EMAILS` não está ligado na Vercel). Só importa se a 1.2 voltar.

**Próximos passos, em ordem:**
1. **Pelo painel (dono do projeto):** criar o acesso de barbeiro do Heitor com o e-mail real (Configurações → Profissionais; saiu de Serviços em 2026-11-25). Com ele criado: marcar e cancelar uma reserva (fecha o teste de e-mail da 1.6) e conferir o sino e o chat do lado dele. Se precisar, "Nova senha" ao lado do acesso define outra senha provisória.
2. **Pontos menores que sobraram** (acima): os dois que restam ficaram de lado de propósito.
3. **Por último, 1.5 — domínio próprio** (combinado deixar para o fim); decidir junto o remetente dos e-mails (hoje `vagnerzezo.com.br`).

**Redesign — publicado em 2026-11-27.** O dono pediu para subir antes das conferências no aparelho (o combinado era publicar só depois). Branch `feat/redesign-cliente` juntado na `main` (avanço direto, sem conflito) e enviado; a Vercel publica sozinha. Sem migração nova.
- **Área do cliente.** As 3 correções da revisão final feitas; `pnpm test` com 255 de 255 depois delas.
- **Painel (admin e barbeiro, celular e computador juntos).** Desenho `app/doc/specs/2026-11-27-redesign-painel-design.md`, plano `app/doc/plans/2026-11-27-redesign-painel.md` (12 tarefas, todas com commit), decisões tarefa a tarefa em `.superpowers/sdd/2026-11-27-redesign-painel/progress.md` (fora do git). Desenhos nos canvases "SHM — Redesign mobile" e "SHM — Redesign desktop".
  - Tarefas 1 a 6: peças comuns, moldura (sidebar, tab bar com "Mais", sino), Início, Agenda, Clientes, Histórico.
  - **Chat:** um cartão na altura da janela (lista com busca e abas à esquerda, conversa à direita); aba "Todos os clientes" no endereço (`?ver=todos`). No celular a conversa ocupa a tela e esconde a barra de cima e a faixa "Instale o app" (`data-tela-cheia` no `PanelFrame`).
  - **Marketing:** abas sublinhadas no computador e pílulas no celular; Visão geral com "Execução automática", números dos **últimos 30 dias** (antes era o total), cartão por canal com **interruptor que liga/desliga na hora**; "Regra ativa", "Ativo" e "Template padrão" viraram interruptor (`switchClass` em `app/_components/ui.tsx`).
  - **Serviços:** um cartão com grupos por categoria; Desativar/Ativar e Excluir foram para o menu ⋮; "Novo serviço" flutuante no celular.
  - **Configurações:** uma seção por vez em `?secao=` (agenda, profissionais, equipe, estudio, emails; `settingsSection` em `staff/nav.ts`, com teste). Profissionais em cartões com acessos ao app e "Sou eu" como interruptor (grava ao tocar).
  - **Login no computador:** coluna de 560 px + foto em preto e branco; vale também para Esqueci a senha, Nova senha e Descadastrar. Celular sem mudança.
  - **Varredura das telas sem desenho:** ficha do cliente com título em Barlow e datas sem o ano; cartão "Avisos no celular" na largura dos outros; Meus dados do barbeiro com o título novo. Corrigido também um defeito que já existia: no celular, "Salvar alterações" (e "Minha agenda" do barbeiro) em Meus dados ficavam achatados (`flex-1` numa coluna).
  - Conferido no navegador em 1440 e 390 px, como admin e barbeiro, sem gravar nada (só sessões de login). `pnpm test` com 263 de 263; `tsc` e lint sem erro.
- **Banco do desenvolvimento (feito em 2026-11-27, com o ok do dono):** o `pnpm dev` usava o `.env`, que é a produção. Agora o `.env.local` aponta para o branch **`dev`** do projeto Neon `shm` (cópia da produção de 27/11, com as contas de teste); o `.env` continua na produção, para as migrações. Depois de trocar o `.env.local`, **reiniciar o `pnpm dev`** (a conexão fica guardada em `g.shmPool`). `scripts/criar-contas-teste.ts` passou a ler o `.env.local` antes do `.env`.
- **Contas de teste apagadas da produção (27/11):** `admin@shm.test`, `cliente@shm.test` e `heitor@shm.test`, com o que estava ligado a elas (3 reservas de teste, 3 mensagens, 10 sessões, 3 avisos do sino). Ficaram 5 usuários e 1 admin. Cópia do que saiu em `.data/backup-producao-2026-11-27-contas-teste.json`. Elas continuam no branch `dev`.
- **Ambiente:** a porta 3000 está ocupada por outro app; o dev deste projeto roda na 3001 (`pnpm dev --port 3001`). A `.next` antiga tinha arquivos do `root` e foi recriada.
- **Revisão final do branch feita (27/11):** 5 achados; corrigidos a data das próximas reservas no celular (faltava o mês), o script de contas de teste (agora recusa sem `.env.local`), a seta do passo 1 de volta ao carrinho e o `Suspense` da sidebar do cliente. `pnpm test` com 263 de 263.
- **Falta conferir, já com o site no ar** (se algo aparecer, corrigir num branch novo a partir da `main`):
  1. **No site publicado, logo depois do deploy:** abrir login, Início do admin, Agenda, Chat e a área do cliente no celular e no computador.
  2. **iPhone de verdade:** teclado no chat (cliente e painel), área segura embaixo, folhas de baixo (reserva, "Mais"), interruptores de Marketing/Configurações.
  3. ~~**Reserva de ponta a ponta no branch `dev`**~~ **Feito em 2026-12-01**, sem erro: cliente (celular) marcou, remarcou e cancelou; marcou de novo e o admin cancelou com motivo. E-mails de confirmação e cancelamento entregues (`delivered@resend.dev`); sino do admin e do barbeiro, Agenda dos dois e chat (mensagem "Remarquei…" e a de "cancelado pelo estúdio") certos. Banco `dev` limpo no fim e conferido tabela por tabela contra a cópia de antes. Observações do teste (não são defeitos, decidir com o dono):
     - Remarcar não manda e-mail ao cliente (só avisa o estúdio pelo chat); o e-mail de confirmação antigo fica com o horário velho. Não existe template de remarcação.
     - ~~Cancelar pelo cliente não mostra aviso na tela~~ **Corrigido (branch `fix/pontos-do-teste-reserva`):** mostra "Reserva cancelada.".
     - ~~No sino, o aviso "marcou" de uma reserva remarcada depois leva ao dia antigo~~ **Corrigido:** o link segue o dia atual da reserva; se ela foi cancelada, abre só o dia.
     - ~~Tab bar do barbeiro em 360 px corta "Minha agenda"~~ **Corrigido:** na tab bar fica "Agenda"; a sidebar do computador continua "Minha agenda".
     - Testes de 26 a 29/11 mandaram e-mail para `cliente@shm.test` (bounce no Resend): antes de testar reserva, trocar o e-mail dele para `delivered@resend.dev` no `dev` e devolver no fim.
  4. ~~Pontos menores da revisão da área do cliente~~ feitos em 2026-12-10 (ver acima).
- **Telas que ficaram fora do redesign: feitas em 2026-11-30** (branch `feat/redesign-restantes`; o dono pediu para aplicar os padrões já aprovados, sem desenho novo). **Publicado em 30/11** (juntado na `main`, sem migração):
  - **Equipe e permissões** (pedido do dono): uma linha por pessoa com iniciais; papel num seletor Admin | Barbeiro que grava ao tocar; explicação dos papéis uma vez só no alto.
  - **404** (`app/not-found.tsx`) e **páginas de erro** no visual novo, com a peça comum `app/_components/status-screen.tsx`. Antes só o admin tinha página de erro; agora também a área do cliente (`app/(painel)/error.tsx`), a do barbeiro (`app/barbeiro/error.tsx`) e o resto (`app/error.tsx`, login, senha, descadastrar). A página de erro não foi vista no navegador (não há como provocar um erro sem mexer no código).
  - **Marketing → Templates:** canal em pílulas; cartão com interruptor "Ativo" (grava ao tocar) e menu ⋮ com "Definir como padrão" e "Excluir"; Editar e Enviar teste como botões; "Novo template" flutuante no celular. E-mails do sistema no mesmo cartão; prévia com pílulas.
  - **Marketing → E-mails e Mensagens:** "Envios automáticos" com interruptor (antes botão Ligar/Desligar); regras numa lista em um cartão, tocar na regra abre a edição, interruptor "Regra ativa" e ⋮ com Excluir; "Nova regra" flutuante no celular.
  - **Marketing → Histórico:** envios numa lista em um cartão; vazio com o `EmptyState`. Formulários de template e regra só com as cores novas.
  - Peças novas: `RowMenu` (`app/_components/row-menu.tsx`, o ⋮ genérico; Serviços passou a usar), `fabClass` em `ui.tsx` (botão flutuante; Agenda, Clientes e Serviços passaram a usar), `ActionSwitch` e `pillClass` em `app/admin/marketing/ui.tsx`.
  - **Minha agenda do admin ligado a um profissional** (`/barbeiro`): conferida no `dev` (liguei e desliguei "Sou eu" no Heitor); já estava no visual novo.
  - Conferido no navegador (1440 e 390 px) no branch `dev`: criar template e regra, ligar/desligar, definir padrão, excluir pelo ⋮ (o template e a regra de teste foram apagados no fim).
  - Já ajustadas sem desenho próprio (só conferidas e corrigidas o que destoava): ficha do cliente, novo cliente, nova reserva, Meu perfil, Meus dados do barbeiro, Esqueci a senha, Nova senha e Descadastrar.

Em 2026-11-26 o dono pediu para deixar o acesso do Heitor (passo 1) e o domínio (passo 3) por último. O PWA e os avisos no celular (acima) já estão na `main` e no ar; falta instalar num celular de verdade e receber um aviso de verdade para conferir.

Estado no fim de 2026-11-25:
- **No ar na Vercel:** tudo até `5c7ab2b` (enviado em 2026-11-26, inclui `3ebd612`: admin excluir cliente avisa os horários cancelados; sai o campo `menus`). Deploy conferido (Ready, `shm-eta.vercel.app` respondendo).
- `pnpm test` com 201 de 201 (inclui `tests/email-texts.test.ts`); coleção da API (`pnpm test:api`) com 117 pedidos e 238 verificações, sem falhas (rodada depois de tirar `menus`).
- Nenhuma migração nova depois da `0007`; o snapshot do Neon `base-2026-11-23-sino-chat` já tem tudo do banco (os textos editados dos e-mails entram em `settings`, chave `systemEmails`).
- Fora do git: `Analise.md` (lista de ajustes do dono, toda feita em 2026-11-25, menos os horários de 15 min, que não reproduziram) e uma mudança solta em `app/not-found.tsx` (só um espaço no fim; não é nossa, não foi commitada).

**Lembretes:**
- Testes: `pnpm test` leva uns 13 minutos (banco de teste no Neon); não rodar junto com o servidor de teste (mesmo banco).
- Migração nova vai **antes** do push: `node node_modules/drizzle-kit/bin.cjs migrate` (usa o `.env`, banco de produção); no teste, `pnpm test:migrate`.
- `git push` sozinho falha ("multiple upstream branches"); usar `git push origin main` ou corrigir com `git config --unset-all branch.main.merge && git config branch.main.merge refs/heads/main`.
- Neon Free: só 6 horas de restauração e 1 snapshot manual; antes de mudança grande, trocar o snapshot (ver "Como restaurar").

---

## 1. Antes de divulgar o site (segurança da produção)

| # | O que fazer | Por quê |
|---|---|---|
| 1.1 | ~~Criar a conta de admin e apagar as contas de teste~~ **Feito (2026-11-19):** admin é a conta pessoal do dono do projeto; `cliente@`, `admin@` e `heitor@shm.test` apagadas da produção. **Falta:** criar pelo painel o acesso de barbeiro do Heitor com o e-mail real | O `.data/contas-teste.txt` local ficou obsoleto |
| 1.2 | Se um dia voltar a usar `ADMIN_EMAILS`, criar antes a conta de cada e-mail da lista | Quem se cadastrar com um e-mail da lista que ainda não tem conta vira admin. Por isso `ADMIN_EMAILS` não está configurado na Vercel |
| 1.3 | ~~Limitar tentativas também no **cadastro**~~ **Feito (2026-11-19):** até 10 cadastros por hora por IP, contando os recusados por e-mail em uso (tabela `signup_attempts`, migração `0004`) | Igual ao login, a contagem fica fora de trava (ver 2.3) |
| 1.4 | ~~Conferir os **backups do Neon**~~ **Feito (2026-11-19):** plano Free = volta até **6 horas** no tempo, 1 snapshot manual, sem backup agendado. Snapshot `base-2026-11-19-admin-real` criado e restauração testada num branch separado (apagado depois). Ver "Como restaurar" abaixo. **Trocado em 2026-11-23** por `base-2026-11-23-sino-chat` | Antes de mudanças grandes, apagar o snapshot antigo e criar outro (o Free só guarda 1). Backup recorrente (Launch ou `pg_dump` próprio) fica para quando houver clientes de verdade |
| 1.5 | **Domínio próprio** (ex.: `agenda.studioheitormacks.com.br`) na Vercel e trocar o `APP_URL` | Os links dos e-mails usam o `APP_URL`; hoje é `shm-eta.vercel.app` |
| 1.6 | ~~Mandar um **e-mail de teste** em produção~~ **Boas-vindas e redefinição de senha conferidos (2026-11-19):** chegaram na caixa de entrada do Hotmail, com imagens; o link de redefinição abre o formulário em produção (e um pedido novo invalida o link anterior, como esperado). Domínio `vagnerzezo.com.br` verificado no Resend (DKIM e SPF ok, DMARC `p=none`); imagens em `/img/email/` respondem 200. **Falta:** confirmação/cancelamento de reserva (testar depois de criar o acesso do Heitor) | O remetente é `vagnerzezo.com.br`, não um domínio do estúdio; rever junto com a 1.5 |

### Como restaurar o banco de produção

Projeto Neon **`shm`** (`long-lake-61916363`), branch `production`.

- **Algo apagado há menos de 6 horas:** `neon branches restore production production@<horário RFC 3339> --project-id long-lake-61916363` (ou no console: Branches → production → Restore). Dá para criar antes um branch no horário para conferir.
- **Voltar ao snapshot:** `neon snapshots restore base-2026-11-23-sino-chat --project-id long-lake-61916363 --name conferir` cria um branch separado para olhar; só `neon snapshots finalize <branch>` troca a produção por ele.
- **Novo snapshot** (o Free guarda 1): `neon snapshots delete <id>` e depois `neon snapshots create --project-id long-lake-61916363 --branch production --name <nome>`.

## 2. Itens adiados da revisão final (menores)

Detalhes na seção "Andamento" de `app/doc/plans/2026-11-11-api-v1.md`.

1. ~~Observação de reserva com mais de 300 caracteres é cortada sem aviso~~ **Feito (2026-11-19).** Agora é `400` no campo `note`; `\r\n` do formulário conta como 1 caractere.
2. ~~`PATCH /me` com só uma das autorizações zera a outra; tipo errado não dá 400~~ **Feito (2026-11-19).** Só as chaves enviadas mudam; tipo errado é `400` no campo `consent`.
3. ~~Limite de login burlável com várias tentativas ao mesmo tempo~~ **Feito (2026-11-23):** a tentativa é gravada antes de conferir a senha e entra na contagem.
4. ~~O tempo de resposta do login revela se o e-mail tem conta~~ **Feito (2026-11-23):** sem conta, a senha é conferida contra um hash de mentira (mesmo tempo).
5. ~~Um cabeçalho `Authorization` que não é `Bearer` faz o site ignorar o cookie~~ **Feito (2026-11-23):** só `Bearer` tem prioridade; outro tipo é ignorado e vale o cookie.
6. ~~Remarcar e o aviso no chat em transações separadas~~ **Feito (2026-11-19).** O aviso é gravado dentro de `rescheduleForCustomer`.
7. ~~"Remover profissional" mostra sucesso com outro admin ligado~~ **Feito (2026-11-19).** A tela mostra "Ligado a outro admin" e, se o domínio recusar, o erro aparece (o `ConfirmButton` aceita `{ error }`).
8. ~~A foto do login do celular também é baixada no computador~~ **Conferido (2026-11-23):** todas as telas usam a mesma foto com os mesmos tamanhos; o navegador baixa uma vez só. ~~"+55" digitado no telefone dá erro~~ **Feito (2026-11-19):** o DDI 55 na frente de 12 ou 13 dígitos é removido.
9. ~~As rotas da API aceitam o cookie do site sem checar `Origin`~~ **Feito (2026-11-23):** pedido que muda dados, com cookie e `Origin` de outro site, recebe 403 (app com Bearer e clientes sem `Origin` passam).

## 3. ~~Não conferido no navegador~~ Conferido no navegador (2026-11-23, servidor de teste)

- ~~Mensagem de conta desativada no login~~ ok: "Sua conta está desativada. Fale com o estúdio." (detalhe: o campo de e-mail fica vazio depois do erro).
- ~~Remarcar uma reserva pelo admin~~ ok: horário muda na Agenda, aviso "Reserva remarcada." e gravado no banco.
- ~~Mensagem de senha errada ao excluir a conta~~ ok: "Senha incorreta." e a conta continua ativa.
- ~~"Compareceu/Faltou" do admin na Agenda~~ ok: troca nos dois sentidos (Faltou ↔ Realizado) e grava no banco.

## 4. Produto e telas

- ~~Outras telas fora do painel no celular~~ **Feito (2026-11-19):** Esqueci minha senha e Criar nova senha usam o `MobileSheet` (mesmo layout de Entrar/Criar conta). **Descadastrar também (2026-11-23).**
- ~~**Barbeiro em "Meus dados"** precisa informar telefone~~ **Feito (2026-11-23):** para barbeiro o telefone é opcional (se informado, é conferido). De quebra, Meus dados e o perfil do admin recarregam ao salvar; antes o formulário voltava a mostrar os valores antigos.
- ~~**O admin não redefine a senha do barbeiro**~~ **Feito (2026-11-23):** "Nova senha" em Configurações → Profissionais (antes em Serviços), ao lado do acesso; encerra as sessões dele.
- ~~**Chat do site** corta mensagens acima de 2000 caracteres sem avisar~~ **Feito (2026-11-19):** o site usa a mesma regra da API e mostra o erro.
- ~~**E-mails de marketing** com rodapé simples~~ **Feito (2026-11-23):** mesmo rodapé dos e-mails do sistema, com "Deixar de receber" na última linha. O corpo continua o texto do template, sem a moldura com logo.
- **App de celular:** virou PWA (2026-11-26, parte A: instalar). **Parte B feita em 2026-11-26** para a equipe (marcação/remarcação/cancelamento). **Feito em 2026-12-04:** avisos para o cliente (chat e lembrete do horário). A API v1 continua pronta (`app/doc/api/openapi.yaml`) caso um app de loja volte a ser assunto.

## 5. Evolução da API e do banco (do mapeamento, seção 9)

- ~~**Profissional como entidade com id**~~ **Feito (2026-12-15):** ver "Onde paramos". A migração `0013`, que apaga as colunas antigas, rodou em 17/12.
- ~~Trocar o `readDb` por **consultas sob medida** na agenda e nos horários livres~~ **Feito (2026-12-15):** ver "Onde paramos". O resto (gravações, e-mails, lembretes, login e telas do admin) está no plano `app/doc/plans/2026-12-15-otimizacao-banco.md`.
- **CORS**, **limite de requisições geral** e **chave de idempotência** em `POST /reservations`, se o app precisar.
- Integrações futuras: WhatsApp como canal de mensagem e pagamento online (fora do escopo atual).

## 6. Vercel

- **Plano Hobby:** o cron do marketing roda 1 vez por dia (9h de Brasília). No Pro dá para voltar a cada 15 minutos (`vercel.json`).
- **Node:** a Vercel usa 26.x, e a máquina local usa 22. Fixar a mesma versão se aparecer diferença.
- **Deploys de preview** não têm variáveis de ambiente (de propósito, para não tocar no banco real); páginas que usam o banco dão erro neles. Isso inclui o preview da branch `homolog`.
- **Homolog online (quando o dono quiser):** criar a branch `homolog` no Neon (cópia da produção, ou vazia) e as variáveis de *Preview* só para a branch `homolog` (`DATABASE_URL`, `APP_URL`, `CRON_SECRET`, chaves VAPID). Não usar a `RESEND_API_KEY` de produção lá: o banco copiado tem e-mails de clientes reais. O cron do marketing só roda em produção. O endereço fixo seria `shm-git-homolog-…vercel.app`, atrás do login da Vercel.

## 7. Limpeza local

- Neon: a **produção é o projeto `shm`** (`long-lake-61916363`, São Paulo) e os testes ficam no **`shm-test`**. O antigo `shm-app` já não aparece na conta (conferido em 2026-11-19).
- ~~Branches locais antigos já incorporados na `main`~~ **Apagados em 2026-11-26.**
- Branch local `fix/zoom-campos` (2 commits fora da `main`): é a primeira versão do conserto do zoom nos campos, substituída pelo `cfdf6d3` (`fix/zoom-campos-celular`), que já está na `main`. Pode ser apagada.
- Rodar o `pnpm dev` **sem `sudo`**.
