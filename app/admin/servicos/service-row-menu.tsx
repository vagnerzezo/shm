"use client";

import { RowMenu } from "@/app/_components/row-menu";
import { deleteService, toggleService } from "@/app/_lib/catalog-actions";

/** Menu "⋮" de cada serviço: Desativar/Ativar e, se nenhuma reserva usa, Excluir. */
export function ServiceRowMenu({ id, name, active, canDelete }: { id: string; name: string; active: boolean; canDelete: boolean }) {
  return (
    <RowMenu
      label={`Mais ações de ${name}: ${active ? "desativar" : "ativar"}${canDelete ? " ou excluir" : ""}`}
      items={[{ label: active ? "Desativar" : "Ativar", action: toggleService, fields: { id } }]}
      danger={
        canDelete
          ? {
              label: "Excluir",
              action: deleteService,
              fields: { id },
              title: `Excluir “${name}”?`,
              description: "O serviço sai do catálogo de vez. Nenhuma reserva usa este serviço.",
              confirmLabel: "Excluir serviço",
              successMessage: "Serviço excluído.",
            }
          : undefined
      }
    />
  );
}
