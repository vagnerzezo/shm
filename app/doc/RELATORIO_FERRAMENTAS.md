# Relatório das ferramentas — SHM

**Data:** 2026-12-10. Limites dos planos grátis conforme as páginas públicas de 2026; conferir no painel de cada serviço antes de decidir algo. Uso medido no Neon em 01/12 a 10/12.

| Ferramenta | Para que serve | Plano | Custo | Limite | Uso hoje |
|---|---|---|---|---|---|
| **Neon** | Banco de dados (Postgres) | Free | R$ 0 | 1 GB de dados por projeto; 100 horas de processamento por mês; 5 GB de tráfego por mês; volta no tempo só 6 horas; 1 cópia manual | ~33 MB (produção) + ~33 MB (dev) = ~7% do espaço; ~4 h de processamento no mês (~4%); ~100 MB de tráfego (~2%) |
| **Resend** | E-mails (boas-vindas, agendamento, cancelamento, remarcação, lembrete, senha, marketing) | Free | R$ 0 | 100 e-mails por dia; 3.000 por mês; cada destinatário conta 1; passou do limite, o e-mail falha (não fica na fila) | Baixo (poucos por dia) |
| **Vercel** | Hospedagem do site e das rotinas automáticas | Hobby | R$ 0 | 100 GB de tráfego por mês; 1 milhão de chamadas de função por mês; 4 h de CPU ativa; função até 300 s; cron 1 vez por dia; **só uso não comercial** | Baixo |
| **Avisos no celular** (Web Push, Apple e Google) | Avisos de reserva, chat e lembrete | — | R$ 0 | Sem limite de quantidade | — |
| **GitHub** | Guarda o código; cada envio na `main` publica o site | Free | R$ 0 | Sem limite que afete o projeto | — |

## Resumo simples

- **Banco de dados:** Neon grátis, com limite de 1 GB e 100 horas de processamento por mês. Hoje usa cerca de 7% do espaço e 4% do processamento. Se passar do limite de processamento ou de tráfego, o banco **para até o mês seguinte** (o site fica fora do ar).
- **E-mail:** Resend grátis, manda até 100 e-mails por dia e 3.000 por mês. Cada agendamento gera de 1 a 2 e-mails (confirmação e, para quem não ativou os avisos no celular, o lembrete), então dá folga para cerca de 50 agendamentos por dia. Passou do limite, o e-mail não sai e aparece um aviso de falha no sino.
- **Hospedagem:** Vercel grátis (Hobby), com folga de sobra para o movimento de um estúdio.
- **Avisos no celular:** grátis e sem limite.

## Pontos de atenção

1. **Campanha de marketing por e-mail:** cada cliente conta 1 e-mail. Uma campanha para mais de 100 clientes passa do limite do dia e os e-mails do sistema (confirmação, senha) também param até a meia-noite (horário de Londres, 21h de Brasília). Com muitos clientes, o Resend Pro custa US$ 20 por mês (50.000 e-mails, sem limite por dia).
2. **Vercel Hobby é para uso pessoal, não comercial.** Um estúdio cobrando pelos serviços é uso comercial pelas regras da Vercel. O plano Pro custa US$ 20 por mês e também libera o cron do marketing a cada 15 minutos.
3. **Backup do Neon grátis volta só 6 horas.** Para clientes de verdade, vale o plano Launch (cobrança pelo uso, cerca de US$ 5 a 15 por mês nesse tamanho) ou uma cópia própria agendada.
4. **E-mails saem de `vagnerzezo.com.br`.** Junto com o domínio próprio, trocar o remetente para o domínio do estúdio.

## Quando pagar (sugestão)

| Situação | O que contratar | Custo aproximado |
|---|---|---|
| Começar a usar com clientes de verdade | Vercel Pro | US$ 20/mês |
| Campanhas para mais de 100 clientes, ou mais de ~50 agendamentos por dia | Resend Pro | US$ 20/mês |
| Querer backup de mais de 6 horas | Neon Launch | ~US$ 5 a 15/mês |
| Domínio próprio (`.com.br`) | Registro.br | ~R$ 40/ano |

Fontes: [Neon — limites do Free](https://neon.com/faqs/free-plan-limits-and-quotas), [Resend — preços 2026](https://coss.com/blog/resend-pricing), [Vercel — Hobby 2026](https://dev.to/abhijais1/is-vercel-free-what-the-hobby-plan-covers-in-2026-2ke).
