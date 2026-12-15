"use client";

import { useActionState, useEffect } from "react";
import { toast } from "@/app/_components/toaster";
import { Badge, FormError } from "@/app/_components/ui";
import { initials } from "@/app/_lib/chat-format";
import type { TeamMember } from "@/app/_lib/domain/team";
import { saveTeamMember } from "@/app/_lib/settings-actions";
import { cn } from "@/lib/utils";

const ROLES = [
  { id: "admin", label: "Admin", hint: "vê todos os menus e os dados de todo mundo." },
  { id: "barbeiro", label: "Barbeiro", hint: "vê a própria agenda, os clientes que já atendeu e o próprio histórico." },
] as const;

function Person({ member, children, note }: { member: TeamMember; children: React.ReactNode; note?: string }) {
  return (
    <div className="flex min-w-0 flex-1 items-center gap-3">
      <span
        aria-hidden="true"
        className="grid size-10 shrink-0 place-items-center rounded-full bg-[#f0efee] text-sm font-bold text-[#44403c]"
      >
        {initials(member.name)}
      </span>
      <span className="min-w-0">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="truncate text-[15px] font-semibold">{member.name}</span>
          {children}
        </span>
        <span className="block truncate text-[13px] text-[#5c5c5a]">
          {member.email}
          {member.professionalName && <> · {member.professionalName}</>}
        </span>
        {note && <span className="block text-[13px] text-[#6b6b69]">{note}</span>}
      </span>
    </div>
  );
}

/** Uma pessoa da equipe: tocar em Admin ou Barbeiro já grava. */
function MemberRow({ member }: { member: TeamMember }) {
  const [state, action, pending] = useActionState(saveTeamMember, { error: null });
  useEffect(() => {
    if (state.saved) toast("Acesso salvo.");
  }, [state]);

  return (
    <li className="py-3.5 first:pt-0 last:pb-0">
      <form action={action} className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <input type="hidden" name="id" value={member.id} />
        <Person member={member}>{!member.professionalId && <Badge>Sem profissional</Badge>}</Person>
        <div
          role="radiogroup"
          aria-label={`Papel de ${member.name}`}
          className={cn("flex shrink-0 rounded-xl bg-[#f0efee] p-1 max-sm:w-full", pending && "opacity-60")}
        >
          {ROLES.map((r) => {
            const active = member.role === r.id;
            const blocked = r.id === "barbeiro" && !member.professionalId;
            return (
              <button
                key={r.id}
                type="submit"
                name="papel"
                value={r.id}
                role="radio"
                aria-checked={active}
                disabled={pending || active || blocked}
                title={blocked ? "Ligue a pessoa a um profissional em Profissionais para ser barbeiro" : undefined}
                className={cn(
                  "h-9 flex-1 rounded-[9px] px-4 text-sm font-semibold transition sm:flex-none",
                  active ? "bg-white text-[#121212] shadow-[0_1px_2px_rgba(0,0,0,0.12)]" : "text-[#5c5c5a]",
                  !active && !blocked && "hover:text-[#121212]",
                  blocked && "cursor-not-allowed text-[#a8a29e]",
                  active && "cursor-default",
                )}
              >
                {r.label}
              </button>
            );
          })}
        </div>
      </form>
      <FormError message={state.error} className="mt-2" />
    </li>
  );
}

/** Configurações → Equipe. A conta de quem está logado aparece sem controles. */
export function TeamCard({ team, meId }: { team: TeamMember[]; meId: string }) {
  return (
    <>
      <dl className="mb-4 grid gap-1.5 rounded-xl bg-[#f5f5f4] px-4 py-3 text-[13px] text-[#5c5c5a]">
        {ROLES.map((r) => (
          <div key={r.id}>
            <dt className="inline font-semibold text-[#121212]">{r.label}</dt> <dd className="inline">{r.hint}</dd>
          </div>
        ))}
      </dl>
      <ul className="divide-y divide-[#f0efee]">
        {team.map((m) =>
          m.id === meId ? (
            <li key={m.id} className="flex py-3.5 first:pt-0 last:pb-0">
              <Person member={m} note="Admin · só outro admin muda o seu acesso">
                <Badge tone="outline">Você</Badge>
              </Person>
            </li>
          ) : (
            <MemberRow key={m.id} member={m} />
          ),
        )}
      </ul>
    </>
  );
}
