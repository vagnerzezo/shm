"use client";

import { useActionState, useEffect } from "react";
import { toast } from "@/app/_components/toaster";
import { FormError, fieldClass, labelClass, primaryButton, switchClass } from "@/app/_components/ui";
import type { ReminderSettings } from "@/app/_lib/db";
import { saveReminder } from "@/app/_lib/settings-actions";
import { cn } from "@/lib/utils";

const LABELS: Record<ReminderSettings["minutesBefore"], string> = {
  30: "30 minutos",
  60: "1 hora",
  120: "2 horas",
  180: "3 horas",
  1440: "1 dia",
};

export function ReminderForm({ settings }: { settings: ReminderSettings }) {
  const [state, action, pending] = useActionState(saveReminder, { error: null, saved: false });
  useEffect(() => {
    if (state.saved) toast("Lembrete salvo.");
  }, [state]);

  return (
    <form action={action} className="flex flex-col gap-4">
      <label className="flex items-center gap-3 text-sm font-semibold">
        <input type="checkbox" role="switch" name="ativo" defaultChecked={settings.enabled} className={switchClass} />
        Enviar lembrete do horário
      </label>
      <label className="max-w-xs">
        <span className={labelClass}>Quanto tempo antes do horário</span>
        <select name="antecedencia" defaultValue={settings.minutesBefore} className={cn(fieldClass, "mt-1.5")}>
          {Object.entries(LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <FormError message={state.error} />
      <div>
        <button type="submit" disabled={pending} className={primaryButton}>
          Salvar
        </button>
      </div>
    </form>
  );
}
