# Avisos no celular: chat, reservas e lembrete ao cliente — desenho

Data: 2026-12-04. Situação: aguardando a leitura do Vagner.

Legenda: **[decidido]** veio do Vagner; **[escolha minha]** foi definido por mim e pode ser trocado.

Continua a parte B do PWA (`app/doc/specs/2026-11-26-push-design.md`). Tudo o que lá foi decidido (Web Push com `web-push` e VAPID, `public/sw.js`, tabela `push_subscriptions` presa à sessão, envio depois da resposta com `after()`, 404/410 apaga a inscrição) continua valendo. Aqui entra só o que muda.

## 1. Para quê

**[decidido]** Quem está do outro lado precisa **saber na hora**, no celular, sem abrir o app:

1. O barbeiro, quando o cliente **marca, remarca ou cancela** um horário.
2. Quem recebe uma **mensagem no chat**: a equipe quando o cliente escreve, e o cliente quando o estúdio responde.
3. O cliente, com um **lembrete antes do horário**, com a antecedência configurada em Configurações. Exemplo: corte às 13h com "1 hora antes" → aviso perto das 12h.

## 2. Objetivos

1. **Reservas → equipe:** já funciona desde 2026-11-26 (marcada, remarcada e cancelada vão para o barbeiro do horário e para o admin, nunca para quem fez a ação). Nada muda no código; só entra no teste de ponta a ponta.
2. **Chat, cliente escreve → equipe:** aviso para o admin e para os barbeiros que veem esse cliente no chat. É a mesma regra do contador de não lidas (`getUnreadCount`: barbeiro só os clientes da "ficha" dele, `customersFrom(db, scope, "ficha")`).
3. **Chat, estúdio escreve → cliente:** aviso para o cliente da conversa.
4. **Lembrete ao cliente:** liga e desliga, com a antecedência, em **Configurações** (admin). Cada reserva recebe no máximo um lembrete.
5. **Cliente pode ativar os avisos** no próprio aparelho (hoje só a equipe pode).

## 3. Fora do escopo / não-objetivos

- **[escolha minha]** Lembrete **por e-mail** para quem não ativou os avisos. A pergunta ficou sem resposta na conversa; o pedido falava em aviso no app. Pode entrar depois, reaproveitando a mesma verificação.
- Lembrete para o barbeiro (ele já vê a agenda).
- Aviso no celular do cliente para a reserva que **ele mesmo** marcou, remarcou ou cancelou. Quando é o **estúdio** que mexe e marca "Avisar o cliente", isso já vira mensagem no chat, e ela chega pelo objetivo 3.
- Hora exata do lembrete. Veja 6.4: no plano Hobby, ele chega entre a antecedência configurada e cerca de 30 minutos antes disso.
- Serviço de fora (cron-job.org, OneSignal) e Vercel Queues.

## 4. O que não pode acontecer (anti-objetivos)

- **Aviso em dobro** para a mesma coisa. Exemplo: a mensagem automática "Remarquei…" que o cliente gera ao remarcar não pode gerar um segundo aviso além do de "Remarcação".
- Lembrete de reserva **cancelada**, ou no horário **antigo** de uma reserva remarcada.
- Lembrete **chegar depois** do horário marcado, ou **dois lembretes** para a mesma reserva.
- Barbeiro receber aviso de mensagem de cliente que ele não vê no chat.
- Falha no envio desfazer ou atrasar a mensagem ou a reserva (já garantido pelo `after()`).
- A verificação do lembrete poder ser disparada por qualquer pessoa da internet.
- Mostrar na tela bloqueada mais do que o necessário: no chat, nome e começo da mensagem; no lembrete, serviço, profissional e hora.

## 5. Abordagens consideradas (para o lembrete)

O site não roda sozinho esperando; algo precisa chamá-lo. O projeto está no plano **Hobby** da Vercel.

- **A) Verificação a cada 15 minutos pela própria Vercel** (Vercel Schedules estático). Procura as reservas cujo lembrete já está na hora, envia e marca "lembrete enviado". Grátis, sem conta de fora, se cura sozinha (a rodada seguinte pega o que faltou) e enxerga cancelamentos e remarcações sem nada extra. Preço: no Hobby cada rodada pode atrasar até 15 minutos, então o aviso chega um pouco antes do pedido. **[decidido]** Escolhida.
- **B) A mesma verificação a cada 5 minutos, chamada por um serviço grátis de fora:** mais precisa, mas é mais uma conta para cuidar, que pode parar sem ninguém notar.
- **C) Um agendamento por reserva** (Schedules dinâmico + Queues): o mais preciso, mas remarcar e cancelar precisam mexer no alarme, usa dois produtos em beta e no Hobby também tem atraso.

Trocar depois para B, C ou para o plano Pro (rodar a cada minuto) não muda a parte que envia; só muda quem chama.

## 6. Como funciona

### 6.1 Cartão "Avisos no celular" para o cliente

- **[escolha minha]** O cartão (`app/_components/push-card.tsx`) aparece também para o **cliente**, em **Meus dados** (`/conta`), com o texto: "Receba as respostas do estúdio e o lembrete do seu horário." Equipe continua com o texto atual.
- Os mesmos estados de hoje (ativar, ligado, iPhone sem instalar, bloqueado, sem suporte).
- `app/_lib/push/actions.ts` deixa de recusar o cliente. A regra "a inscrição pertence à sessão" continua.
- **[escolha minha]** Na tela **Mensagens** do cliente, se os avisos não estão ligados neste aparelho, uma linha discreta "Quer saber quando o estúdio responder? Ative os avisos" leva para Meus dados. Some quando ligado.

### 6.2 Aviso do chat

- Disparado quando **`addMessage`** (`app/_lib/chat.ts`) grava uma mensagem, depois da resposta (`after()`). Assim entram: a resposta da equipe (`sendMessage`), a mensagem do cliente (site e API v1), as mensagens "Avisar o cliente" da agenda e as de marketing.
- **Não entra** a mensagem automática "Remarquei…", que é gravada direto em `rescheduleForCustomer` e já tem o aviso "Remarcação". Isso cumpre o anti-objetivo do aviso em dobro.
- **[escolha minha]** Mensagens de **marketing** também avisam o cliente. Elas aparecem no chat dele e ele precisa saber que chegaram.
- **Cliente escreveu → equipe:** título "Mensagem de {primeiro nome do cliente}", corpo = começo do texto (até 120 caracteres). Recebem os usuários ativos admin e os barbeiros cujo escopo inclui o cliente. Tocar abre a conversa no painel (o mesmo endereço do chat em `app/admin/chat/href.ts`).
- **Estúdio escreveu → cliente:** título "{primeiro nome de quem escreveu} respondeu", ou "Studio Heitor Macks" sem autor. Corpo = começo do texto. Tocar abre Mensagens na área do cliente.
- **[escolha minha]** `tag: chat-{clienteId}`: várias mensagens seguidas da mesma conversa substituem o aviso no aparelho em vez de empilhar.
- **[escolha minha]** Avisa mesmo se a pessoa estiver com a conversa aberta. Saber se ela está olhando exigiria rastrear quem está em cada tela; o service worker não mostra nada de diferente por isso. Pode ser refinado depois.
- Quem escreveu nunca recebe o próprio aviso (o admin que responde não é avisado da resposta dele).

### 6.3 Lembrete: configuração

- Nova chave em `settings`: **`reminder`** = `{ enabled: boolean, minutesBefore: number }`. Padrão: desligado, 60 minutos.
- **[escolha minha]** Em **Configurações** (`app/admin/configuracoes`), cartão novo **"Lembrete ao cliente"**: interruptor "Enviar lembrete no celular" e escolha da antecedência: **30 min, 1 hora, 2 horas, 3 horas, 1 dia**. Texto de ajuda: "Vai para os clientes que ativaram os avisos no celular. Pode chegar até 30 minutos antes do escolhido." Só o admin muda (as Configurações já são só do admin).

### 6.4 Lembrete: envio

- **Coluna nova** em `reservations`: `reminderSentAt` (timestamp, nulo). Migração **`0009`**.
- **Remarcar zera** `reminderSentAt` (pelo cliente, pelo painel e pela API), porque o horário novo merece lembrete.
- **Verificação a cada 15 minutos** (Vercel Schedules estático, `*/15 * * * *`, fuso `America/Sao_Paulo`). Em cada rodada, para cada reserva **não cancelada**, sem `reminderSentAt` e com o lembrete ligado:
  - `início` = data e hora da reserva no fuso do estúdio; `alvo` = `início − minutesBefore`.
  - **Envia** se `agora ≥ alvo − 30 min` e `agora < início − 5 min`.
  - A folga de 30 minutos cobre o pior caso de duas rodadas seguidas com atraso no Hobby, para o lembrete **nunca chegar depois** do alvo. Se a reserva foi marcada já dentro da janela, ela recebe o lembrete na rodada seguinte, se ainda faltar mais de 5 minutos.
  - **Marca `reminderSentAt` na mesma gravação** que decide enviar, numa `updateDb` com a trava que já existe. Duas rodadas sobrepostas não enviam duas vezes. O envio acontece depois da gravação; se falhar, não repete (uma rodada perdida vale mais que um lembrete duplicado).
  - **Marca também** quem não tem aparelho inscrito, para não reprocessar a cada rodada.
  - Cliente desativado: não envia.
- **Texto [escolha minha]:** título "Lembrete do seu horário"; corpo "{Serviço} com {Profissional} hoje às 13:00." ("amanhã às" quando for outro dia). Fica de fora o "daqui a 1 hora", porque a hora de chegada varia. `tag: lembrete-{reservaId}`. Tocar abre a lista de reservas do cliente (`/reservas`; não existe página de uma reserva só).
- **Proteção:** a verificação usa uma **função privada** do Vercel Schedules (sem endereço público). Se o Next.js não permitir apontar a função da rota (veja 8), usa uma rota pública com `CRON_SECRET`, igual a `app/api/marketing/executar/route.ts`.
- Sem chaves VAPID ou com o lembrete desligado, a rodada não faz nada.

### 6.5 Envio (código)

- **[escolha minha]** `app/_lib/push/dispatch.ts` passa a ter um envio genérico "para estes usuários, esta mensagem" (`sendToUsers(userIds, payload)`), usado pelos três casos: reserva (o que já existe), chat e lembrete. Assim fica num lugar só: buscar inscrições ativas, mandar e apagar as 404/410.
- A regra que pula cliente em `pushMessagesFor` continua para os avisos de **reserva** (o cliente não recebe o sino da equipe).

## 7. Testes

- **Domínio** (`node:test`, banco de teste, envio falso):
  - Chat: cliente escreve → admin e o barbeiro dele recebem, outro barbeiro não; equipe escreve → só o cliente recebe, e o autor não; "Remarquei…" não gera aviso de chat; marketing avisa o cliente.
  - Lembrete: janela (antes do alvo menos 30 min não envia; dentro envia; a menos de 5 min do início não envia); cancelada não envia; remarcada zera e envia de novo no horário novo; duas rodadas seguidas enviam uma vez só; desligado não envia; sem inscrição marca e não envia.
  - Cliente consegue se inscrever; inscrição do cliente apagada ao sair.
- **Navegador** (servidor de teste, porta 3100): cartão para o cliente; cartão "Lembrete ao cliente" em Configurações salva e volta preenchido; ativar no Chrome do computador e receber aviso real de chat nos dois sentidos.
- **Rodada do lembrete:** chamar a verificação à mão, localmente, com uma reserva dentro da janela.
- **Aparelho real (dono):** Android e iPhone com o app instalado; mensagem nos dois sentidos e um lembrete de verdade em produção.

## 8. Deixado para quem constrói

- **Como ligar o Vercel Schedules a uma rota do Next.js** (Next 16.3.6): conferir em `node_modules/next/dist/docs/` e com `vercel build` qual é o caminho da função para o alvo `function`. Se não der, usar alvo `path` com `CRON_SECRET`, e explicar o motivo no plano. O `crons` do marketing **não muda** nesta entrega.
- Formato exato de `sendToUsers` e onde o `addMessage` agenda o envio (dentro dele ou em quem chama), contanto que a mensagem automática da remarcação continue de fora.
- Visual dos cartões, seguindo `app/_components/ui.tsx` e os cartões existentes de Configurações.
- Endereço exato de "abrir a reserva" na área do cliente.
- Atualizar `PENDENCIAS.md` e o README (variáveis e Schedules) ao fim.
