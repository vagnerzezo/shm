# Relatório de capacidade e desempenho do banco — SHM

**Data:** 2026-12-15. **Escopo:** banco (Neon Postgres), código de acesso ao banco, hospedagem (Vercel) e e-mail (Resend), avaliados para o cenário abaixo.

**Cenário avaliado (por dia):** 17 agendamentos com e-mail de confirmação; ~20 conversas no chat (~120 mensagens); ~500 acessos; pessoas usando ao mesmo tempo (consultas, agendamentos e chat).

## Diagnóstico

| Pergunta | Resposta |
|---|---|
| A infraestrutura atual aguenta esse cenário? | **Não, do jeito que o código está.** O tráfego grátis do Neon (5 GB/mês) acaba em cerca de 2 semanas de movimento e o banco para até o mês seguinte. Antes disso, gravações e picos já ficam lentos. |
| O banco em si (Postgres) é o problema? | **Não.** Com 1 ano de dados ele monta todas as tabelas em 0,3 s no menor processador do Neon. O espaço também sobra: 31 MB em 2 anos, de 1 GB. |
| Onde está o problema? | **No jeito de acessar o banco.** Toda gravação, todo e-mail, a rotina de lembretes e algumas telas leem o banco inteiro; as gravações passam todas por uma trava única e seguram conexões enquanto esperam. |
| Precisa aumentar o servidor? | **Não precisa de servidor maior.** Precisa de: (1) otimizar o código (itens abaixo); (2) plano pago do Neon por causa das **horas de processamento** (com 500 acessos espalhados no dia, o banco fica acordado quase o dia todo e passa das 100 h grátis); (3) mudar a região das funções da Vercel para São Paulo. |
| Depois das otimizações, quanto cresce? | Estimativa: **cerca de 10 vezes o cenário** (~170 agendamentos e ~200 conversas por dia) no mesmo processador do Neon (0,25 a 2 unidades), antes de precisar de mais recursos. |

## 1. Dados reais usados

**Produção hoje** (consulta somente leitura em 15/12): 10 contas (2 clientes reais), 7 reservas, 19 mensagens, 8 avisos, 8 sessões; 8,8 MB; 36.630 transações confirmadas e 2 desfeitas (0,01%); 0 travamentos; 95% das leituras saem do cache; 3 conexões, todas pelo pooler; nenhuma referência quebrada.

**Consumo real do Neon de 1 a 15/12** (CLI do Neon, plano `free_v3`):

| Branch | Tempo acordado | Processamento | Tráfego | Tamanho |
|---|---|---|---|---|
| produção | 50,6 h (~3,4 h/dia) | 13,1 h | 96 MB | 33 MB |
| dev | 7,8 h | 2,0 h | 26 MB | 33 MB |

Processador configurado: 0,25 a 2 unidades, dorme após 5 min sem uso.

**Sinal do problema já na produção:** cada tabela teve ~13 mil leituras completas (`seq_scan`) e quase nenhuma por índice. É o `readDb` lendo tudo a cada tela ou gravação.

**Tempo de resposta do site publicado** (tela de agendamento, banco quase vazio): ~0,6 s, dos quais ~0,25 s são a distância entre as funções da Vercel (Washington, `iad1`) e o banco (São Paulo, `sa-east-1`).

## 2. Teste de carga

O banco de teste foi enchido com o volume do cenário, e o site foi medido chamando o próprio código. Depois o banco foi zerado.

Para entender os números: o banco de teste fica nos EUA (`us-east-2`) e as medições partiram do Brasil, uma distância parecida com a de hoje entre a Vercel em Washington e o banco em São Paulo. No servidor da Vercel a transferência é mais rápida, então **os tempos absolutos devem ser menores** (estimativa: 5 a 20 vezes). A **forma do problema** (crescimento com o volume, fila de gravações) e o **tráfego em bytes** não mudam.

### 2.1 Volume

| Volume | Reservas | Mensagens | Clientes | Tamanho do banco | Cada leitura completa baixa |
|---|---|---|---|---|---|
| 3 meses | 2.040 | 10.800 | 236 | 12 MB | 3 MB |
| 1 ano | 6.715 | 43.809 | 786 | 20 MB | 12 MB |
| 2 anos | 12.920 | 87.618 | 1.516 | 31 MB | 24 MB |

### 2.2 Uma pessoa por vez

| O que o site faz | 3 meses | 1 ano | 2 anos |
|---|---|---|---|
| Postgres monta todas as tabelas (sem enviar) | 0,19 s | 0,30 s | — |
| Agenda da semana (já otimizada) | 0,17 s | 0,35 s | 0,17 s |
| Horários livres (já otimizado) | 0,36 s | 0,5 s | 0,5 s |
| Reservas do cliente (já otimizado) | 0,17 s | 0,18 s | 0,16 s |
| Sino e contador do chat (parcial) | 3,3 s | 4,0 s | 4,7 s |
| Leitura do banco inteiro | 11 s | 49 s | 75 s |
| Uma gravação | 10 s | 40 s | 73 s |

### 2.3 Pico: 20 pessoas ao mesmo tempo

10 consultando (horários livres, agenda e sino), 5 marcando horário e 5 mandando mensagem.

| Volume | Consulta (mediana / pior) | Agendamento (mediana / pior) | Mensagem (mediana / pior) | Falhas |
|---|---|---|---|---|
| Início (30 dias de agenda cheia) | 17 s / 19 s | 4 s / 7 s | 12 s / 21 s | 0 |
| 3 meses | 1 min 43 s / 2 min 7 s | 28 s / 45 s | 1 min 22 s / 2 min 8 s | 0 |
| 1 ano | 5 min 13 s / 5 min 40 s | 2 min 23 s / 3 min 37 s | 5 min 55 s / 7 min | 0 |

No pico, **a consulta simples (0,2 s sozinha) fica mais lenta que o agendamento**. Explicação na seção 3.2.

## 3. Gargalos encontrados

### 3.1 Leitura do banco inteiro (`readDb` e `updateDb`)
`app/_lib/db.ts`: `readDb` monta todas as tabelas num JSON só; `updateDb` faz isso dentro da transação, copia (`structuredClone`) e compara linha a linha (`stable`) para gravar a diferença. O custo cresce com o banco inteiro, não com o que a ação precisa.

Ainda usam leitura completa:
- **toda gravação**: agendar, cancelar, remarcar, mensagem, marcar conversa como lida, marcar aviso do sino como lido;
- **todo e-mail**: `email-templates/send.ts` chama `readDb` em cada envio;
- **a rotina de lembretes**: `reminders.ts` chama `readDb` a cada 15 min, mesmo com o lembrete desligado, e `updateDb` quando está ligado;
- **as telas**: Clientes, Chat, Histórico, Configurações, Serviços e Marketing.

### 3.2 Trava única e conexões presas
`updateDb` usa `pg_advisory_xact_lock(7243001)`: uma trava só para o banco todo. Gravações de pessoas diferentes, em dias diferentes, esperam umas pelas outras.

Cada servidor do site tem no máximo 5 conexões (`new Pool({ max: 5 })`). Uma gravação esperando a trava **segura uma conexão** o tempo todo. Com 5 gravações na fila, as 5 conexões ficam presas e **até as consultas param**. É o que o teste de pico mostrou.

Na Vercel com Fluid Compute, várias requisições dividem a mesma instância e o mesmo pool. Na produção o efeito é o mesmo.

### 3.3 Região das funções
As funções rodam em Washington (`iad1`) e o banco fica em São Paulo. Cada consulta faz ida e volta entre os continentes (~120 ms); uma tela com 3 consultas em sequência perde ~0,4 s só nisso.

### 3.4 Horas de processamento do Neon
O plano grátis tem 100 horas por mês. O banco dorme após 5 min sem uso. Com 500 acessos espalhados por ~13 h de expediente, os intervalos raramente passam de 5 min, e o banco fica acordado o expediente inteiro: 13 h × 0,25 × 30 ≈ **98 horas/mês só no mínimo**, sem contar picos acima de 0,25 nem a rotina de lembretes acordando o banco à noite. Isso passa do limite **mesmo com o código otimizado**.

Hoje o banco fica ~3,4 h/dia acordado e gasta ~26 horas/mês.

## 4. Impacto de cada atividade no banco (código atual)

| Atividade | Por dia | O que faz no banco | Leituras completas/dia |
|---|---|---|---|
| Agendamento | 17 | 1 gravação completa e mais 1 leitura completa no e-mail de confirmação | ~34 |
| Lembrete | 96 rodadas | 1 leitura completa por rodada; com o lembrete ligado, mais gravação e e-mail | 96 a ~210 |
| Chat | ~120 mensagens | 1 gravação completa por mensagem e mais as marcações de lida | ~160 |
| Sino | ~30 | marcar visto ou lido = gravação completa | ~30 |
| Telas do admin | ~50 | Clientes, Chat, Histórico e Configurações leem tudo | ~50 |
| Clientes novos e senhas | ~3 | gravação e e-mail | ~6 |
| **Total** | | | **~380 a 490** |

**Tráfego estimado**, em leituras completas por dia vezes o tamanho de cada leitura:

| Momento | Por mês | Limite grátis |
|---|---|---|
| 2 semanas de movimento | ~5 GB | **atingido** |
| 3 meses | ~36 GB | 7 vezes o limite |
| 1 ano | ~144 GB | 29 vezes o limite |

**E-mail (Resend):** ~38 por dia (17 confirmações, até 17 lembretes, boas-vindas e cancelamentos), ~1.150 por mês. Cabe no grátis (100 por dia, 3.000 por mês). Uma campanha de marketing grande no mesmo dia gasta o limite do dia e as confirmações param.

**Vercel:** ~4 mil chamadas por dia (~120 mil por mês, de 1 milhão): o volume cabe. Os riscos são as gravações longas (limite de 300 s por chamada; a de 7 min no teste estouraria) e o plano Hobby não permitir uso comercial.

## 5. Estrutura: índices, tabelas e conexões

**Tabelas:** o modelo está bem feito. Chaves e referências estão certas, a exclusão em cascata apaga os dados de quem sai (LGPD) e os avisos com mais de 30 dias são apagados, então a tabela não cresce. Nenhuma referência quebrada na produção. Não precisa mudar a estrutura.

**Índices que já existem:** `reservations(date)`, `reservations(user_id)`, `messages(customer_id)`, `notifications(at)`, `dispatches(customer_id)`, `dispatches(status)`, `users(email)`, `sessions(token)`, `push_subscriptions(user_id)`. Hoje quase não são usados, porque o código lê tabelas inteiras.

**Índices a criar junto com as consultas otimizadas:**
- `messages(customer_id, created_at)`: abrir a conversa pelas últimas mensagens, com paginação;
- índice parcial `messages(customer_id) where read_at is null`: contadores de não lidas;
- `reservations(professional_id, date) where cancelled_at is null`: agenda do barbeiro e conferência de conflito de horário;
- `sessions(user_id)`: o login apaga as sessões vencidas do usuário (`sessions.ts`) e hoje percorre a tabela toda;
- limpeza periódica de sessões vencidas: hoje só saem quando o próprio usuário entra de novo.

**Conexões:** o pooler do Neon (PgBouncer) está em uso, o que é correto. O limite de 5 por instância é adequado **desde que as transações sejam curtas**. O problema não é o número de conexões, e sim transações longas na fila da trava.

## 6. O que otimizar, por ordem de impacto

| # | Mudança | Efeito | Esforço |
|---|---|---|---|
| 1 | **Rotina de lembretes:** ler só a configuração e as reservas das próximas horas; não tocar no banco se o lembrete estiver desligado; rodar só no horário em que faz sentido | −25% do tráfego; menos horas acordado à noite | pequeno |
| 2 | **E-mails:** cada envio lê só o cliente, a reserva e o serviço | −8% do tráfego | pequeno |
| 3 | **Região da Vercel para São Paulo (`gru1`)** | −~0,25 s por tela | configuração |
| 4 | **Gravações diretas:** agendar, cancelar, remarcar, mensagem e marcar como lida passam a gravar só a linha alterada (insert/update), sem ler o banco | resolve a fila e as conexões presas; gravação em ms; −60% do tráfego | grande |
| 5 | **Trava por profissional e dia** em vez de uma trava única (só no agendamento, para não marcar o mesmo horário duas vezes) | agendamentos de dias ou profissionais diferentes deixam de esperar uns pelos outros | médio, junto com o 4 |
| 6 | **Telas do admin** (Clientes, Chat, Histórico) com consultas filtradas e paginadas | telas em < 1 s com qualquer volume | médio |
| 7 | **Índices da seção 5** | consultas otimizadas continuam rápidas com o crescimento | pequeno, junto com o 4 e o 6 |

Plano de implementação, com arquivos, passos, testes e metas de cada item: `app/doc/plans/2026-12-15-otimizacao-banco.md`.

Os itens 1, 2, 3 e 7 resolvem pouco sozinhos. **O item 4 é o que muda o resultado.** Com os itens 1 a 6 feitos, cada ação lê poucos KB e o tráfego fica abaixo de 1 GB por mês, mesmo com 2 anos de dados.

## 7. Capacidade de crescimento

**Com o código atual:**
- o tráfego grátis acaba em ~2 semanas desse movimento;
- as gravações passam de ~10 s com cerca de 3 meses de dados (medido no teste; na Vercel, menos);
- picos de 20 pessoas já travam com o banco pequeno.

**Depois das otimizações:**

| Recurso | Uso no cenário | Até onde vai |
|---|---|---|
| Espaço | ~11 MB/ano | 1 GB grátis: dezenas de anos |
| Processamento do Postgres | consultas de milissegundos | 0,25 a 2 unidades: estimativa de ~10× o cenário antes de precisar de mais |
| Conexões | transações curtas | sobra com folga |
| Tráfego | < 1 GB/mês | 5 GB grátis |
| **Horas de processamento** | **~100 a 125 h/mês** | **100 h grátis: precisa do plano pago** |
| E-mail | ~1.150/mês | 3.000 grátis; Resend Pro se houver campanhas |
| Vercel | ~120 mil chamadas/mês | volume cabe no Hobby, mas o uso comercial exige Pro |

## 8. Recomendação

1. **Não aumentar o servidor do banco.** O processador atual sobra para esse cenário e para ~10 vezes ele.
2. **Otimizar o código** (seção 6) antes de abrir para o público com esse volume. Sem isso, o site cai por limite de tráfego em ~2 semanas.
3. **Neon:** passar para o plano pago (cobrança por uso) por causa das horas de processamento. Também ganha backup de mais de 6 horas.
4. **Vercel:** mudar as funções para São Paulo; plano Pro para uso comercial.
5. **Resend:** grátis atende; Pro só se houver campanhas grandes.

Preços dos planos pagos: conferir no painel de cada serviço (veja `RELATORIO_FERRAMENTAS.md`).

## 9. Depois das otimizações (2026-12-16)

Código da branch `perf/otimizacao-banco`, conforme o plano `plans/2026-12-15-otimizacao-banco.md`. Medido com `scripts/carga.ts` (só roda no banco de teste), do mesmo jeito da seção 2: o banco de teste fica nos EUA e as medições partiram do Brasil, ~150 ms por ida e volta. **Os tempos absolutos são dominados por essa distância.** Na Vercel em São Paulo, perto do banco, cada ida e volta leva poucos ms. Os **bytes** não dependem da distância.

**Volume:** 3 meses = 1.817 reservas, 10.920 mensagens, 180 clientes (12 MB); 1 ano = 6.492 reservas, 43.920 mensagens, 730 clientes (22 MB).

| O que o site faz | 3 meses | 1 ano | Antes (1 ano) |
|---|---|---|---|
| Login | 0,8 KB | 0,8 KB | 12 MB |
| Moldura do cliente (contador do chat) | 0,1 KB | 0,8 KB | — |
| Horários livres | 84 KB | 85 KB | (já parcial) |
| Moldura do painel (sino e contador) | 103 KB | 108 KB | ~1,5 MB |
| Conversas (admin / barbeiro) | 74 / 84 KB | 260 / 291 KB → **10 / 12 KB** (paginada no banco, 17/12) | 12 MB |
| Abrir uma conversa | 16 KB | 18 KB | 12 MB |
| Ficha do cliente | 5 KB | 5 KB | 12 MB |
| Mandar mensagem | 7 KB | 7 KB | 12 MB + gravação |
| Marcar conversa lida | 1 KB | 0,2 KB | 12 MB + gravação |
| Agendar | 25 KB | 69 KB | 12 MB + gravação |
| E-mail de confirmação | 16 KB | 40 KB | 12 MB |
| Rodada do lembrete ligado (desligado: 1 consulta pequena) | 26 KB | 26 KB | 12 MB |
| Clientes (lista) / Histórico sem filtro | 647 KB | 2,3 MB → **18 / 20 KB** (paginados no banco, 16/12) | 12 MB |

**Tempo, deste computador até o banco nos EUA:** leituras ~0,15 a 0,4 s (uma ida e volta); gravações ~0,6 a 1,1 s (6 a 7 idas e voltas: transação, travas, leitura, gravação). Antes, com 1 ano: leituras de 49 s e gravações de 40 s. **Não dependem mais do volume:** 3 meses e 1 ano dão o mesmo tempo, menos na lista de Clientes.

**Pico de 20 pessoas** (10 consultando, 5 agendando, 5 mandando mensagem), 1 ano:

| | Consulta | Agendamento | Mensagem | Falhas |
|---|---|---|---|---|
| Antes | 5 min 13 s / 5 min 40 s | 2 min 23 s / 3 min 37 s | 5 min 55 s / 7 min | 0 |
| Depois (mediana / pior) | 3,8 s / 4,1 s | 2,7 s / 4,3 s | 2,7 s / 3,5 s | 0 |

O que sobra no pico é a fila das 5 conexões de um processo só, somada aos 150 ms por ida e volta. Na Vercel cada acesso roda em instância própria e perto do banco: a estimativa é de décimos de segundo.

**Tráfego estimado por mês** (por dia: 400 acessos de clientes, 100 da equipe, 17 agendamentos com e-mail, 120 mensagens e 120 marcações de lida, 68 rodadas do lembrete): **1,1 GB com 3 meses e 1,4 GB com 1 ano**, contra ~36 GB e ~144 GB antes. Cabe nos 5 GB grátis do Neon com folga.

**Metas do plano:**
- tráfego < 1 GB/mês: **quase** (1,4 GB com 1 ano). O que mais pesa: a moldura do painel (~108 KB por tela da equipe) e a lista de conversas (260 KB), que mostra todos os clientes;
- gravações < 500 ms: não dá para provar daqui (cada ida e volta já custa 150 ms); conferir na produção depois do deploy em `gru1`;
- pico sem nenhuma operação > 2 s e sem falhas: **sem falhas**; o tempo, conferir na produção pelo mesmo motivo.

**Clientes e Histórico paginados no banco (16/12, branch `perf/paginacao-admin`):** o banco filtra, ordena, conta o resumo e devolve só as 25 linhas da página. Com 1 ano: Clientes 2,3 MB → 18 KB e Histórico sem filtro 2,3 MB → 20 KB, ~0,7 s daqui (4 consultas: catálogo, contagem, página, linhas da página). O CSV do histórico também filtra no banco. Essas telas não entram no cálculo de tráfego acima (são raras), então o 1,4 GB/mês não muda; cada vez que o admin abre uma delas, economiza ~2,3 MB.

**Lista de Conversas paginada no banco (17/12, branch `perf/paginacao-conversas`):** o banco filtra (aba e busca), ordena e devolve só os 30 primeiros clientes; "Mostrar mais" traz mais 30. A busca agora roda no servidor (a lista atualiza 0,3 s depois da última tecla). Com 1 ano: 260 KB → 10,5 KB (admin) e 291 KB → 12 KB (barbeiro). A tela do chat se recarrega a cada 5 s com o chat aberto; antes, cada recarga trazia os 260 KB da lista, agora ~10 KB. O cálculo abaixo não conta essas recargas, então a economia real é maior.

**Tráfego estimado por mês, 1 ano de dados (17/12): 1,1 GB** (era 1,4 GB). O que mais pesa agora:
- **horários livres** (85 KB por consulta do cliente): ~0,5 GB/mês;
- **moldura do painel** (sino e contador, ~118 KB por tela da equipe): ~0,35 GB/mês;
- agenda da semana (69 KB), lembretes e agendamentos: o resto.

Para ficar abaixo de 1 GB/mês, o próximo passo seria diminuir os horários livres (hoje leem as reservas de todos os dias abertos para agendamento) ou o sino.

Pico na rodada de 16/12 (com a paginação; o pico não usa essas telas): mediana / pior de 4,6 / 6,7 s nas consultas, 3,0 / 5,1 s nos agendamentos e 3,0 / 3,9 s nas mensagens, sem falhas. A diferença para a rodada anterior é da rede até o banco nos EUA.

Pico na rodada de 17/12 (com Conversas paginada): mediana / pior de 4,9 / 5,9 s nas consultas, 2,6 / 4,9 s nos agendamentos e 3,0 / 3,7 s nas mensagens, sem falhas. Mesma leitura das rodadas anteriores: o tempo é da distância até o banco de teste nos EUA.

**Horários livres mais leves (17/12 à noite, branch `perf/horarios-livres`):** o `getBookingBusy` lê só as 5 colunas que a conta usa (data, hora, serviço, profissional e se a reserva é do cliente), em linhas, em vez do JSON da reserva inteira com o nome de cada campo. Com 1 ano: **84,5 KB → 17,4 KB** por consulta (0,74 → 0,37 s daqui).

**Tráfego estimado por mês, 1 ano de dados (17/12 à noite): 0,73 GB** (era 1,1 GB). **Meta de < 1 GB/mês cumprida.** O que mais pesa agora é a moldura do painel (~118 KB por tela da equipe). Pico: mediana / pior de 4,2 / 5,8 s nas consultas, 2,6 / 4,4 s nos agendamentos e 2,9 / 3,7 s nas mensagens, sem falhas (mesma leitura: distância até o banco de teste nos EUA).
