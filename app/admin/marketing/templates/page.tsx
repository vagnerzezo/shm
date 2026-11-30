import Link from "next/link";
import { RowMenu } from "@/app/_components/row-menu";
import { PlusIcon } from "@/app/_components/icons";
import type { Channel, Template } from "@/app/_lib/db";
import { channelOf, getMarketingData } from "@/app/_lib/marketing";
import { deleteTemplate, setDefaultTemplate, toggleTemplate } from "@/app/_lib/marketing-actions";
import { htmlToText } from "@/app/_lib/email-html";
import { channelLabel } from "@/app/_lib/marketing-template";
import { cn } from "@/lib/utils";
import { ActionSwitch, Badge, card, EmptyState, fabClass, pillClass, primaryButton, secondaryButton } from "../ui";
import { TemplateForm } from "./template-form";
import { TemplateTestButton } from "./template-test-button";
import { requireAdmin } from "@/app/_lib/auth";
import { isEmailKind } from "@/app/_lib/email-templates/preview";
import { SystemEmailList, SystemEmailPreview } from "./system-emails";

const smallButton = cn(secondaryButton, "h-9 rounded-[10px] px-3");

function TemplateCard({ template, usedBy }: { template: Template; usedBy: number }) {
  const t = template;
  const canBeDefault = t.active && !t.isDefault;
  return (
    <li className={cn(card, "flex flex-col")}>
      <div className="flex items-start gap-3 px-4 pt-4 lg:px-5">
        <div className={cn("min-w-0 flex-1", !t.active && "opacity-60")}>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[15px] font-semibold text-[#121212]">{t.name}</h3>
            {t.isDefault && <Badge tone="dark">Padrão</Badge>}
            {!t.active && <Badge>Inativo</Badge>}
          </div>
          <p className="mt-0.5 text-[13px] text-[#6b6b69]">
            {usedBy === 0 ? "Não usado por regras" : `Usado por ${usedBy} ${usedBy === 1 ? "regra" : "regras"}`}
          </p>
        </div>
        <ActionSwitch action={toggleTemplate} fields={{ id: t.id }} on={t.active} label={`Ativo: ${t.name}`} />
        <RowMenu
          label={`Mais ações de ${t.name}`}
          items={canBeDefault ? [{ label: "Definir como padrão", action: setDefaultTemplate, fields: { canal: t.channel, id: t.id } }] : []}
          danger={{
            label: "Excluir",
            action: deleteTemplate,
            fields: { id: t.id },
            title: `Excluir o template “${t.name}”?`,
            description:
              usedBy > 0
                ? `${usedBy === 1 ? "A regra que usa este template passa" : `As ${usedBy} regras que usam este template passam`} a usar o template padrão do canal. Isso não pode ser desfeito.`
                : "Nenhuma regra usa este template. Isso não pode ser desfeito.",
            confirmLabel: "Excluir template",
            successMessage: "Template excluído.",
          }}
        />
      </div>
      <div className={cn("flex-1 px-4 pt-3 pb-4 lg:px-5", !t.active && "opacity-60")}>
        {t.subject && <p className="text-sm font-semibold text-[#121212]">{t.subject}</p>}
        <p className="mt-0.5 line-clamp-3 text-sm whitespace-pre-wrap text-[#5c5c5a]">{htmlToText(t.body)}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t border-[#f0efee] px-4 py-3 lg:px-5">
        <Link href={`/admin/marketing/templates?editar=${t.id}`} className={smallButton}>
          Editar
        </Link>
        {t.channel === "email" && <TemplateTestButton id={t.id} name={t.name} className={smallButton} />}
      </div>
    </li>
  );
}

export default async function TemplatesPage(props: PageProps<"/admin/marketing/templates">) {
  const { canal, novo, editar, sistema, largura } = await props.searchParams;
  const admin = await requireAdmin("/admin/marketing/templates");
  if (isEmailKind(sistema)) {
    return <SystemEmailPreview kind={sistema} mobile={largura === "celular"} viewer={admin} />;
  }
  const { templates, rules } = await getMarketingData();
  const channel: Channel = channelOf(canal) ?? channelOf(novo) ?? "email";
  const editing = typeof editar === "string" ? templates.find((t) => t.id === editar) : undefined;
  const creating = channelOf(novo);
  const list = templates.filter((t) => t.channel === channel);
  const newHref = `/admin/marketing/templates?novo=${channel}`;

  if (editing || creating) {
    return <TemplateForm template={editing} channel={editing?.channel ?? creating!} />;
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <nav aria-label="Canal" className="flex gap-2">
          {(["email", "mensagem"] as const).map((c) => (
            <Link
              key={c}
              href={`/admin/marketing/templates?canal=${c}`}
              aria-current={c === channel ? "page" : undefined}
              className={pillClass(c === channel)}
            >
              {channelLabel[c]} ({templates.filter((t) => t.channel === c).length})
            </Link>
          ))}
        </nav>
        <Link href={newHref} className={cn(primaryButton, "ml-auto max-lg:hidden")}>
          <PlusIcon className="size-4" />
          Novo template de {channelLabel[channel].toLowerCase()}
        </Link>
      </div>

      {channel === "email" && (
        <>
          <h2 className="mt-6 text-lg font-bold text-[#121212]">Templates de marketing</h2>
          <p className="mt-1 text-sm text-[#5c5c5a]">Usados pelas regras de envio, só para quem autorizou receber e-mails.</p>
        </>
      )}

      {list.length === 0 ? (
        <div className="mt-4">
          <EmptyState>Nenhum template de {channelLabel[channel].toLowerCase()} ainda.</EmptyState>
        </div>
      ) : (
        <ul className="mt-4 grid gap-4 lg:grid-cols-2">
          {list.map((t) => (
            <TemplateCard
              key={t.id}
              template={t}
              // O padrão também atende as regras do canal sem template próprio.
              usedBy={
                rules.filter((r) => r.templateId === t.id || (t.isDefault && r.channel === t.channel && !r.templateId))
                  .length
              }
            />
          ))}
        </ul>
      )}

      {channel === "email" && <SystemEmailList viewer={admin} />}
      {/* Celular: espaço para o botão flutuante não cobrir o fim da lista. */}
      <div aria-hidden="true" className="h-20 lg:hidden" />

      <Link href={newHref} className={fabClass}>
        <PlusIcon className="size-5" />
        Novo template
      </Link>
    </>
  );
}
