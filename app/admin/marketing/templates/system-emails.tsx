import Link from "next/link";
import { ConfirmButton } from "@/app/_components/confirm-button";
import { ArrowLeftIcon } from "@/app/_components/icons";
import type { Customer } from "@/app/_lib/auth";
import { emailProviderReady } from "@/app/_lib/email";
import { EMAIL_KINDS, buildSample, type EmailKind } from "@/app/_lib/email-templates/preview";
import { readParts } from "@/app/_lib/db";
import { emailTexts } from "@/app/_lib/email-templates/texts";
import { resetSystemEmailTexts } from "@/app/_lib/settings-actions";
import { getStudio } from "@/app/_lib/studio";
import { cn } from "@/lib/utils";
import { Badge, card, linkButton, pillClass, secondaryButton } from "../ui";
import { SystemEmailTestForm } from "./system-email-test-form";
import { SystemEmailTextsForm } from "./system-email-texts-form";

// E-mails automáticos do sistema (boas-vindas, agendamento, cancelamento,
// remarcação, lembrete, senha). O admin edita só os textos (`texts.ts`); o link, o card da reserva e
// os dados do estúdio (logo, contato, redes, de Configurações) são automáticos.

const WHEN: Record<EmailKind, string> = {
  "boas-vindas": "Quando o cliente cria a conta pelo site.",
  agendamento: "Quando o cliente marca pelo site, ou quando o estúdio marca com “avisar o cliente” ligado.",
  cancelamento: "Quando o cliente cancela, ou quando o estúdio cancela com “avisar o cliente” ligado.",
  remarcacao: "Quando o cliente remarca, ou quando o estúdio remarca com “avisar o cliente” ligado.",
  lembrete: "Antes do horário, com o lembrete ligado em Configurações, para quem não ativou os avisos no celular.",
  senha: "Quando o cliente usa “Esqueci minha senha”.",
};

const KINDS = Object.keys(EMAIL_KINDS) as EmailKind[];
const previewHref = (kind: EmailKind, mobile = false) =>
  `/admin/marketing/templates?canal=email&sistema=${kind}${mobile ? "&largura=celular" : ""}`;

export async function SystemEmailList({ viewer }: { viewer: Customer }) {
  const studio = await getStudio();
  const { systemEmails } = await readParts({}, ["systemEmails"]);
  // "url": só o assunto interessa aqui; não precisa embutir imagens.
  const samples = await Promise.all(KINDS.map((k) => buildSample(k, viewer, studio, "url", systemEmails?.[k])));

  return (
    <section className="mt-8">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-bold text-[#121212]">E-mails do sistema</h2>
        <Badge tone={emailProviderReady() ? "green" : "amber"}>
          {emailProviderReady() ? "Envio pelo Resend ativo" : "Resend não configurado"}
        </Badge>
      </div>
      <p className="mt-1 text-sm text-[#5c5c5a]">
        Enviados automaticamente, sem regra de marketing e sem depender da autorização do cliente. Logo, contato e redes
        vêm de Configurações → Dados do estúdio.
      </p>
      <ul className="mt-4 grid gap-4 lg:grid-cols-2">
        {KINDS.map((k, i) => (
          <li key={k} className={cn(card, "flex flex-col")}>
            <div className="flex-1 px-4 pt-4 pb-4 lg:px-5">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="mr-auto text-[15px] font-semibold text-[#121212]">{EMAIL_KINDS[k]}</h3>
                {systemEmails?.[k] && <Badge>Personalizado</Badge>}
                <Badge tone="outline">Automático</Badge>
              </div>
              <p className="mt-2 text-sm font-semibold text-[#121212]">{samples[i].subject}</p>
              <p className="mt-0.5 text-sm text-[#5c5c5a]">{WHEN[k]}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2 border-t border-[#f0efee] px-4 py-3 lg:px-5">
              <Link href={previewHref(k)} className={smallButton}>
                Editar textos e prévia
              </Link>
              <Link href={`${previewHref(k)}#enviar-teste`} className={smallButton}>
                Enviar teste
              </Link>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

const smallButton = cn(secondaryButton, "h-9 rounded-[10px] px-3");

export async function SystemEmailPreview({ kind, mobile, viewer }: { kind: EmailKind; mobile: boolean; viewer: Customer }) {
  // Imagens dentro do HTML: a prévia funciona mesmo com o site em localhost.
  const custom = (await readParts({}, ["systemEmails"])).systemEmails?.[kind];
  const email = await buildSample(kind, viewer, await getStudio(), "data", custom);

  return (
    <div className="flex flex-col gap-4 pb-1">
      <div className="flex flex-wrap items-center gap-3">
        <Link href="/admin/marketing/templates?canal=email" className={cn(linkButton, "inline-flex items-center gap-1.5")}>
          <ArrowLeftIcon className="size-4" />
          Templates de e-mail
        </Link>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="E-mails do sistema" className="-mx-4 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none] lg:mx-0 lg:flex-wrap lg:px-0">
          {KINDS.map((k) => (
            <Link key={k} href={previewHref(k, mobile)} aria-current={k === kind ? "page" : undefined} className={pillClass(k === kind)}>
              {EMAIL_KINDS[k]}
            </Link>
          ))}
        </nav>
        <nav aria-label="Largura" className="flex gap-2">
          <Link href={previewHref(kind, false)} aria-current={!mobile ? "page" : undefined} className={pillClass(!mobile)}>
            Computador
          </Link>
          <Link href={previewHref(kind, true)} aria-current={mobile ? "page" : undefined} className={pillClass(mobile)}>
            Celular
          </Link>
        </nav>
      </div>

      <SystemEmailTextsForm
        kind={kind}
        texts={emailTexts(kind, custom)}
        reset={
          custom && (
            <ConfirmButton
              action={resetSystemEmailTexts}
              fields={{ modelo: kind }}
              title="Voltar ao texto original?"
              description="Os textos que você mudou neste e-mail são apagados e ele volta a usar o texto original."
              confirmLabel="Voltar ao original"
              successMessage="Texto original restaurado."
              tone="neutral"
              className={linkButton}
            >
              Voltar ao texto original
            </ConfirmButton>
          )
        }
      />

      <div className={cn(card, "p-4")}>
        <p className="text-xs font-semibold tracking-[0.6px] text-[#5c5c5a] uppercase">Assunto</p>
        <p className="font-semibold text-[#121212]">{email.subject}</p>
        <p className="mt-1 text-sm text-[#5c5c5a]">{WHEN[kind]}</p>
      </div>

      <div className="flex justify-center rounded-[18px] border border-[#e7e5e4] bg-[#e9e9e9] p-3 sm:p-6">
        <iframe
          title={`Prévia: ${EMAIL_KINDS[kind]}`}
          srcDoc={email.html}
          sandbox=""
          className={cn("h-[1180px] rounded-lg border-0 bg-[#e9e9e9]", mobile ? "w-[375px]" : "w-full max-w-[680px]")}
        />
      </div>
      <p className="text-xs text-[#6b6b69]">
        Prévia com seus dados e o primeiro serviço do catálogo; a data é amanhã às 10:00. No envio real entram os dados de cada cliente.
      </p>

      <div id="enviar-teste">
        <SystemEmailTestForm kind={kind} defaultEmail={viewer.email} />
      </div>
    </div>
  );
}
