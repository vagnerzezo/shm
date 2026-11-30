import Link from "next/link";
import { RowMenu } from "@/app/_components/row-menu";
import { PlusIcon } from "@/app/_components/icons";
import type { Channel, SendRule } from "@/app/_lib/db";
import { emailProviderReady, getMarketingData, resolveTemplate } from "@/app/_lib/marketing";
import { deleteRule, setDefaultTemplate, toggleRule } from "@/app/_lib/marketing-actions";
import { channelLabel } from "@/app/_lib/marketing-template";
import { cn } from "@/lib/utils";
import { RuleForm } from "./rule-form";
import { ActionSwitch, Badge, card, ChannelSwitch, EmptyState, fabClass, fieldClass, primaryButton, secondaryButton } from "./ui";

const paths: Record<Channel, string> = { email: "/admin/marketing/emails", mensagem: "/admin/marketing/mensagens" };

/** Tela de configuração de um canal. Só lê e altera dados do canal recebido. */
export async function ChannelSettings({
  channel,
  editId,
  creating,
}: {
  channel: Channel;
  editId?: string;
  creating: boolean;
}) {
  const data = await getMarketingData();
  const settings = data.settings[channel];
  const templates = data.templates.filter((t) => t.channel === channel);
  const activeTemplates = templates.filter((t) => t.active);
  const defaultTemplate = templates.find((t) => t.isDefault && t.active) ?? null;
  const rules = data.rules.filter((r) => r.channel === channel).sort((a, b) => a.daysAfter - b.daysAfter);
  const dispatches = data.dispatches.filter((d) => d.channel === channel);
  const authorized = data.customers.filter((c) => c.consent?.[channel]).length;
  const editing = editId ? rules.find((r) => r.id === editId) : undefined;
  const label = channelLabel[channel].toLowerCase();
  const plural = channel === "email" ? "e-mails" : "mensagens";

  function templateInfo(rule: SendRule) {
    const used = resolveTemplate(data.templates, rule);
    const own = rule.templateId ? templates.find((t) => t.id === rule.templateId) : undefined;
    if (!used) return { text: "Sem template: os envios vão falhar", warn: true };
    if (rule.templateId && own && !own.active) return { text: `“${own.name}” está inativo; usando o padrão “${used.name}”`, warn: true };
    return { text: rule.templateId ? used.name : `Padrão do canal (${used.name})`, warn: false };
  }

  return (
    <div className="flex flex-col gap-5">
      <section className={cn(card, "flex items-start gap-4 p-4 lg:rounded-[20px] lg:p-5")}>
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-bold text-[#121212]">
            Envios automáticos de <span className="whitespace-nowrap">{plural}</span>
          </h2>
          <p className="mt-1 text-sm text-[#5c5c5a]">
            {authorized} {authorized === 1 ? "cliente autorizou" : "clientes autorizaram"} receber <span className="whitespace-nowrap">{plural}</span>.{" "}
            {channel === "email"
              ? emailProviderReady()
                ? "Envio pelo Resend configurado."
                : "Resend não configurado: defina RESEND_API_KEY e MARKETING_EMAIL_FROM, senão os envios ficam com falha."
              : "As mensagens chegam na conversa do cliente no chat do sistema."}
          </p>
        </div>
        <ChannelSwitch channel={channel} enabled={settings.enabled} label={`Envios automáticos de ${plural}`} />
      </section>

      <section className={cn(card, "p-4 lg:rounded-[20px] lg:p-5")}>
        <h2 className="text-lg font-bold text-[#121212]">Template padrão</h2>
        <p className="mt-1 text-sm text-[#5c5c5a]">Usado pelas regras de {label} que não escolhem um template próprio.</p>
        <form action={setDefaultTemplate} className="mt-3 flex flex-wrap items-end gap-2">
          <input type="hidden" name="canal" value={channel} />
          <label className="w-full sm:w-auto sm:min-w-60 sm:flex-1">
            <span className="sr-only">Template padrão</span>
            <select name="id" defaultValue={defaultTemplate?.id ?? ""} className={fieldClass}>
              <option value="">Nenhum</option>
              {activeTemplates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
          <button className={primaryButton}>Salvar</button>
          <Link href={`/admin/marketing/templates?canal=${channel}`} className={secondaryButton}>
            Gerenciar templates
          </Link>
        </form>
      </section>

      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="mr-auto">
            <h2 className="text-lg font-bold text-[#121212]">Regras de envio</h2>
            <p className="text-sm text-[#5c5c5a]">Cada regra envia uma vez por ciclo de ausência do cliente.</p>
          </div>
          {!creating && !editing && (
            <Link href={`${paths[channel]}?nova=1`} className={cn(primaryButton, "max-lg:hidden")}>
              <PlusIcon className="size-4" />
              Nova regra
            </Link>
          )}
        </div>

        {(creating || editing) && (
          <RuleForm
            key={editing?.id ?? "nova"}
            channel={channel}
            rule={editing}
            templates={activeTemplates.map((t) => ({ id: t.id, name: t.name }))}
            defaultName={defaultTemplate?.name ?? null}
            cancelHref={paths[channel]}
          />
        )}

        {rules.length === 0 ? (
          <EmptyState>Nenhuma regra de {label} ainda.</EmptyState>
        ) : (
          <ul className={cn(card, "divide-y divide-[#f0efee] overflow-hidden lg:rounded-[20px]")}>
            {rules.map((rule) => {
              const info = templateInfo(rule);
              const pending = dispatches.filter((d) => d.ruleId === rule.id && d.status === "pendente").length;
              const sent = dispatches.filter((d) => d.ruleId === rule.id && d.status === "enviado").length;
              return (
                <li key={rule.id} className="flex items-start gap-3 px-4 py-3.5 lg:gap-4 lg:px-5 lg:py-4">
                  <Link
                    href={`${paths[channel]}?editar=${rule.id}`}
                    className={cn("flex min-w-0 flex-1 items-start gap-3 lg:gap-4", !rule.active && "opacity-60")}
                  >
                    <span className="grid size-[52px] shrink-0 place-items-center rounded-[14px] bg-[#121212] text-center text-white">
                      <span>
                        <span className="block text-lg leading-none font-bold">{rule.daysAfter}</span>
                        <span className="block text-[10px] font-semibold tracking-wide">{rule.daysAfter === 1 ? "DIA" : "DIAS"}</span>
                      </span>
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="text-[15px] font-semibold text-[#121212]">{rule.name}</span>
                        {!rule.active && <Badge>Pausada</Badge>}
                      </span>
                      <span className="block text-[13px] text-[#5c5c5a]">
                        Após {rule.daysAfter} {rule.daysAfter === 1 ? "dia" : "dias"} sem novo agendamento
                      </span>
                      <span className={cn("block text-[13px]", info.warn ? "font-semibold text-amber-800" : "text-[#5c5c5a]")}>
                        Template: {info.text}
                      </span>
                      <span className="block text-xs text-[#6b6b69]">
                        {pending} {pending === 1 ? "pendente" : "pendentes"} · {sent} {sent === 1 ? "enviado" : "enviados"}
                      </span>
                    </span>
                  </Link>
                  <ActionSwitch action={toggleRule} fields={{ id: rule.id }} on={rule.active} label={`Regra ativa: ${rule.name}`} />
                  <RowMenu
                    label={`Mais ações de ${rule.name}`}
                    items={[]}
                    danger={{
                      label: "Excluir",
                      action: deleteRule,
                      fields: { id: rule.id },
                      title: `Excluir a regra “${rule.name}”?`,
                      description:
                        pending > 0
                          ? `${pending} ${pending === 1 ? "envio pendente é cancelado" : "envios pendentes são cancelados"}. O que já foi enviado continua no histórico.`
                          : "O que já foi enviado continua no histórico.",
                      confirmLabel: "Excluir regra",
                      successMessage: "Regra excluída.",
                    }}
                  />
                </li>
              );
            })}
          </ul>
        )}
        {/* Celular: espaço para o botão flutuante não cobrir o aviso. */}
        <p className="text-[13px] text-[#5c5c5a] max-lg:pb-20">
          Toque numa regra para editar. Pausar ou excluir uma regra remove os envios pendentes dela; o que já foi enviado
          continua no histórico.
        </p>
      </section>

      {!creating && !editing && (
        <Link href={`${paths[channel]}?nova=1`} className={fabClass}>
          <PlusIcon className="size-5" />
          Nova regra
        </Link>
      )}
    </div>
  );
}
