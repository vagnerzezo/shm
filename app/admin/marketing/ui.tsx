import type { Channel, DispatchStatus } from "@/app/_lib/db";
import { Badge, switchKnob, switchTrack } from "@/app/_components/ui";
import { setChannelEnabled } from "@/app/_lib/marketing-actions";
import { cn } from "@/lib/utils";

// Peças só do Marketing; as comuns vêm de `app/_components/ui`.
export {
  Badge,
  card,
  dangerLink,
  EmptyState,
  fabClass,
  fieldClass,
  labelClass,
  linkButton,
  primaryButton,
  secondaryButton,
  Stat,
  switchClass,
  switchKnob,
  switchTrack,
} from "@/app/_components/ui";

const statusTone: Record<DispatchStatus, "dark" | "muted" | "red" | "outline"> = {
  enviado: "dark",
  pendente: "outline",
  enviando: "outline",
  falha: "red",
  cancelado: "muted",
};

const statusLabel: Record<DispatchStatus, string> = {
  enviado: "Enviado",
  pendente: "Pendente",
  enviando: "Enviando",
  falha: "Falha",
  cancelado: "Cancelado",
};

export function StatusBadge({ status }: { status: DispatchStatus }) {
  return <Badge tone={statusTone[status]}>{statusLabel[status]}</Badge>;
}

export const dispatchStatuses = Object.entries(statusLabel).map(([id, label]) => ({
  id: id as DispatchStatus,
  label,
}));

/** Interruptor que grava ao tocar: um formulário com os `fields` e um botão `role="switch"`. */
export function ActionSwitch({
  action,
  fields,
  on,
  label,
}: {
  action: (formData: FormData) => Promise<void>;
  fields: Record<string, string>;
  on: boolean;
  label: string;
}) {
  return (
    <form action={action} className="flex">
      {Object.entries(fields).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <button type="submit" role="switch" aria-checked={on} aria-label={label} className={cn(switchTrack, on && "bg-[#121212]")}>
        <span aria-hidden="true" className={cn(switchKnob, on && "translate-x-5")} />
      </button>
    </form>
  );
}

/** Interruptor que liga ou desliga os envios automáticos de um canal. */
export function ChannelSwitch({ channel, enabled, label }: { channel: Channel; enabled: boolean; label: string }) {
  return <ActionSwitch action={setChannelEnabled} fields={{ canal: channel, ativo: String(!enabled) }} on={enabled} label={label} />;
}

/** Seletor em pílulas (canal, e-mail do sistema, largura da prévia). */
export function pillClass(active: boolean) {
  return cn(
    "flex h-[38px] shrink-0 items-center rounded-full border px-4 text-sm font-semibold whitespace-nowrap transition",
    active ? "border-[#121212] bg-[#121212] text-white" : "border-[#e7e5e4] bg-white text-[#121212] hover:border-[#121212]",
  );
}
