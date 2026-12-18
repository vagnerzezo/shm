"use client";

import { KeyRound, Mail, Pencil, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useActionState, useState } from "react";
import { ConfirmButton } from "@/app/_components/confirm-button";
import { toast } from "@/app/_components/toaster";
import { FormError, card, fieldClass, labelClass, primaryButton, secondaryButton, switchKnob, switchTrack } from "@/app/_components/ui";
import {
  createBarberAccessAction,
  deleteProfessional,
  linkOwnAccountAction,
  removeBarberAccessAction,
  saveProfessional,
  setBarberPasswordAction,
  setStaffEmailAction,
  type CatalogFormState,
} from "@/app/_lib/catalog-actions";
import type { ProfessionalColor } from "@/app/_lib/db";
import { initials } from "@/app/_lib/chat-format";
import { PROFESSIONAL_COLORS, PROFESSIONAL_DOT } from "@/app/_lib/services";
import { cn } from "@/lib/utils";

type Row = {
  /** Código fixo do profissional (não muda ao renomear). */
  id: string;
  name: string;
  color: ProfessionalColor;
  dot: string;
  services: number;
  upcoming: number;
  /** Contas da equipe ligadas a ele (barbeiro ou outro admin), menos a de quem está logado. */
  access: Access[];
  /** A conta do admin logado está ligada a ele. */
  isMe: boolean;
};

type Access = { id: string; email: string; role: "admin" | "barbeiro" };

const swatch = PROFESSIONAL_DOT;
/** Estado de "adicionar profissional" (os códigos só têm letras minúsculas, números e hífens). */
const NEW = "__novo__";

function ProfessionalForm({ professional, onDone }: { professional?: Row; onDone: () => void }) {
  // Fecha dentro da própria ação: ao adicionar, este formulário pode desmontar
  // (a lista recarrega) antes de um efeito conseguir avisar.
  const [state, action, pending] = useActionState(async (prev: CatalogFormState, formData: FormData) => {
    const result = await saveProfessional(prev, formData);
    if (result.saved) {
      toast(professional ? "Profissional atualizado." : "Profissional adicionado.");
      onDone();
    }
    return result;
  }, { error: null });

  return (
    <form action={action} className="flex flex-col gap-3 rounded-[14px] border border-[#e7e5e4] bg-white p-4">
      {professional && <input type="hidden" name="id" value={professional.id} />}
      <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
        <label>
          <span className={labelClass}>Nome</span>
          <input
            name="nome"
            required
            maxLength={40}
            defaultValue={professional?.name}
            autoFocus
            className={cn(fieldClass, "mt-1.5")}
          />
        </label>
        <fieldset>
          <legend className={labelClass}>Cor na agenda</legend>
          <div className="mt-1.5 flex h-11 items-center gap-1.5">
            {PROFESSIONAL_COLORS.map((c) => (
              <label key={c.id} title={c.label} className="cursor-pointer">
                <input
                  type="radio"
                  name="cor"
                  value={c.id}
                  defaultChecked={(professional?.color ?? "emerald") === c.id}
                  className="peer sr-only"
                />
                <span
                  className={cn(
                    "block size-7 rounded-full ring-offset-2 transition peer-checked:ring-2 peer-checked:ring-black peer-focus-visible:ring-2 peer-focus-visible:ring-black/50",
                    swatch[c.id],
                  )}
                />
                <span className="sr-only">{c.label}</span>
              </label>
            ))}
          </div>
        </fieldset>
      </div>
      {professional && professional.services > 0 && (
        <p className="text-xs text-[#5c5c5a]">Mudar o nome atualiza os serviços e os períodos fechados deste profissional.</p>
      )}
      {professional && professional.access.length > 0 && (
        <p className="text-xs text-[#6b6b69]">E-mail e senha ficam no cartão, em “Acesso ao app”.</p>
      )}
      <FormError message={state.error} />
      <div className="flex gap-2">
        <button type="submit" disabled={pending} className={cn(primaryButton, "h-10")}>
          {pending ? "Salvando..." : "Salvar"}
        </button>
        <button type="button" onClick={onDone} className={cn(secondaryButton, "h-10")}>
          Cancelar
        </button>
      </div>
      {professional && <RemoveZone p={professional} />}
    </form>
  );
}

/** Rodapé do "Editar": remover o profissional, ou o que falta para poder. */
function RemoveZone({ p }: { p: Row }) {
  const blocked = blockReason(p);
  return (
    <div className="mt-1 border-t border-[#f0efee] pt-3 text-xs text-[#6b6b69]">
      {blocked ? (
        <p>{blocked}</p>
      ) : (
        <ConfirmButton
          action={deleteProfessional}
          fields={{ id: p.id }}
          title={`Remover ${p.name}?`}
          description="Ele não tem serviços. Some da lista de profissionais e do filtro do histórico."
          confirmLabel="Remover"
          successMessage="Profissional removido."
          className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#b91c1c] underline-offset-4 hover:underline"
        >
          <Trash2 aria-hidden="true" className="size-3.5" />
          Remover {p.name}
        </ConfirmButton>
      )}
    </div>
  );
}

/** Acesso do barbeiro ao site e ao app: nome, e-mail e senha provisória. */
function AccessForm({ professional, onDone }: { professional: { id: string; name: string }; onDone: () => void }) {
  const [state, action, pending] = useActionState(async (prev: CatalogFormState, formData: FormData) => {
    const result = await createBarberAccessAction(prev, formData);
    if (result.saved) {
      toast(`Acesso criado para ${professional.name}.`);
      onDone();
    }
    return result;
  }, { error: null });

  return (
    <form action={action} className="flex w-full flex-col gap-3 rounded-[14px] border border-[#e7e5e4] bg-white p-4">
      <input type="hidden" name="profissional" value={professional.id} />
      <p className="text-sm text-[#5c5c5a]">
        A pessoa entra com este e-mail e esta senha e vê só a agenda de {professional.name}. Passe a senha para ela, que pode
        trocar depois.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label>
          <span className={labelClass}>Nome</span>
          <input name="nome" required maxLength={80} defaultValue={professional.name} autoFocus className={cn(fieldClass, "mt-1.5")} />
        </label>
        <label>
          <span className={labelClass}>E-mail</span>
          <input name="email" type="email" required maxLength={120} autoComplete="off" className={cn(fieldClass, "mt-1.5")} />
        </label>
        <label>
          <span className={labelClass}>Senha provisória</span>
          <input
            name="senha"
            type="text"
            required
            minLength={8}
            maxLength={100}
            autoComplete="off"
            className={cn(fieldClass, "mt-1.5")}
          />
        </label>
      </div>
      <FormError message={state.error} />
      <div className="flex gap-2">
        <button type="submit" disabled={pending} className={cn(primaryButton, "h-10")}>
          {pending ? "Criando..." : "Criar acesso"}
        </button>
        <button type="button" onClick={onDone} className={cn(secondaryButton, "h-10")}>
          Cancelar
        </button>
      </div>
    </form>
  );
}

/** Nova senha provisória para o acesso do barbeiro; as sessões abertas dele são encerradas. */
function PasswordForm({ access, professional, onDone }: { access: Access; professional: string; onDone: () => void }) {
  const [state, action, pending] = useActionState(async (prev: CatalogFormState, formData: FormData) => {
    const result = await setBarberPasswordAction(prev, formData);
    if (result.saved) {
      toast(`Nova senha definida para ${professional}.`);
      onDone();
    }
    return result;
  }, { error: null });

  return (
    <form action={action} className="flex w-full flex-col gap-3 rounded-[14px] border border-[#e7e5e4] bg-white p-4">
      <input type="hidden" name="id" value={access.id} />
      <p className="text-sm text-[#5c5c5a]">
        {access.email} passa a entrar com esta senha e sai do site e do app onde estiver conectado. Passe a senha para a
        pessoa, que pode trocar depois em Meus dados.
      </p>
      <label className="sm:max-w-xs">
        <span className={labelClass}>Nova senha provisória</span>
        <input
          name="senha"
          type="text"
          required
          minLength={8}
          maxLength={100}
          autoComplete="off"
          autoFocus
          className={cn(fieldClass, "mt-1.5")}
        />
      </label>
      <FormError message={state.error} />
      <div className="flex gap-2">
        <button type="submit" disabled={pending} className={cn(primaryButton, "h-10")}>
          {pending ? "Salvando..." : "Definir senha"}
        </button>
        <button type="button" onClick={onDone} className={cn(secondaryButton, "h-10")}>
          Cancelar
        </button>
      </div>
    </form>
  );
}

/** Novo e-mail de login para o acesso. A senha continua a mesma. */
function EmailForm({ access, professional, onDone }: { access: Access; professional: string; onDone: () => void }) {
  const [state, action, pending] = useActionState(async (prev: CatalogFormState, formData: FormData) => {
    const result = await setStaffEmailAction(prev, formData);
    if (result.saved) {
      toast(`E-mail de ${professional} atualizado.`);
      onDone();
    }
    return result;
  }, { error: null });

  return (
    <form action={action} className="flex w-full flex-col gap-3 rounded-[14px] border border-[#e7e5e4] bg-white p-4">
      <input type="hidden" name="id" value={access.id} />
      <p className="text-sm text-[#5c5c5a]">A pessoa passa a entrar com o novo e-mail. A senha continua a mesma.</p>
      <label className="sm:max-w-sm">
        <span className={labelClass}>Novo e-mail</span>
        <input
          name="email"
          type="email"
          required
          maxLength={120}
          autoComplete="off"
          autoFocus
          defaultValue={access.email}
          className={cn(fieldClass, "mt-1.5")}
        />
      </label>
      <FormError message={state.error} />
      <div className="flex gap-2">
        <button type="submit" disabled={pending} className={cn(primaryButton, "h-10")}>
          {pending ? "Salvando..." : "Salvar e-mail"}
        </button>
        <button type="button" onClick={onDone} className={cn(secondaryButton, "h-10")}>
          Cancelar
        </button>
      </div>
    </form>
  );
}

/** Por que ainda não dá para remover (ou `null` se dá). */
function blockReason(p: Row) {
  if (p.services > 0) return "Para remover este profissional, mova ou exclua os serviços dele antes.";
  if (p.upcoming > 0) return "Para remover este profissional, remarque ou cancele os horários dele antes.";
  if (p.access.length > 0) return "Para remover este profissional, tire o acesso ao app dele antes.";
  if (p.isMe) return "Para remover este profissional, desligue o “Sou eu” antes.";
  return null;
}

const smallButton = "inline-flex h-9 items-center gap-1.5 rounded-[10px] border bg-white px-3 text-[13px] font-semibold transition";

function ProfessionalItem({
  p,
  linkedToMe,
  onEdit,
  accessOpen,
  setAccessOpen,
  passwordFor,
  setPasswordFor,
}: {
  p: Row;
  linkedToMe: string | null;
  onEdit: () => void;
  accessOpen: boolean;
  setAccessOpen: (open: boolean) => void;
  passwordFor: string | null;
  setPasswordFor: (id: string | null) => void;
}) {
  return (
    <article className={cn(card, "overflow-hidden lg:rounded-[20px]")}>
      <header className="flex items-center gap-3 p-4">
        <span
          aria-hidden="true"
          className={cn("grid size-11 shrink-0 place-items-center rounded-full text-[15px] font-bold text-white", p.dot)}
        >
          {initials(p.name)}
        </span>
        <span className="min-w-0 flex-1">
          <h3 className="truncate text-[17px] leading-tight font-bold">{p.name}</h3>
          <span className="mt-0.5 block text-[13px] text-[#5c5c5a]">
            {p.services} {p.services === 1 ? "serviço" : "serviços"}
            {p.upcoming > 0 && ` · ${p.upcoming} ${p.upcoming === 1 ? "horário marcado" : "horários marcados"}`}
          </span>
        </span>
        <button type="button" onClick={onEdit} className={cn(smallButton, "border-[#e7e5e4] px-3.5 hover:border-[#121212]")}>
          <Pencil aria-hidden="true" className="size-3.5" />
          Editar
        </button>
      </header>

      <section aria-label={`Acesso de ${p.name} ao app`} className="border-t border-[#f0efee] px-4 py-3.5">
        <p className="mb-2 text-xs font-semibold tracking-wide text-[#6b6b69] uppercase">Acesso ao app</p>
        {p.access.length > 0 ? (
          <ul className="flex flex-col gap-2">
            {p.access.map((a) => (
              <li key={a.id} className="rounded-[14px] bg-[#f5f5f4] p-3">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  <span className="flex min-w-0 flex-1 items-center gap-2.5">
                    <span className="grid size-8 shrink-0 place-items-center rounded-full bg-white text-[#44403c]">
                      <Mail aria-hidden="true" className="size-4" />
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold">{a.email}</span>
                      <span className="block text-xs text-[#5c5c5a]">
                        {a.role === "admin" ? "Admin · vê todo o estúdio" : "Barbeiro · vê a própria agenda"}
                      </span>
                    </span>
                  </span>
                  {passwordFor !== `senha:${a.id}` && passwordFor !== `email:${a.id}` && (
                    <span className="flex shrink-0 flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => setPasswordFor(`email:${a.id}`)}
                        className={cn(smallButton, "border-[#d6d3d1] hover:border-[#121212]")}
                      >
                        Trocar e-mail
                      </button>
                      <button
                        type="button"
                        onClick={() => setPasswordFor(`senha:${a.id}`)}
                        className={cn(smallButton, "border-[#d6d3d1] hover:border-[#121212]")}
                      >
                        <KeyRound aria-hidden="true" className="size-3.5" />
                        Nova senha
                      </button>
                    </span>
                  )}
                </div>
                {passwordFor === `senha:${a.id}` && (
                  <div className="mt-3">
                    <PasswordForm access={a} professional={p.name} onDone={() => setPasswordFor(null)} />
                  </div>
                )}
                {passwordFor === `email:${a.id}` && (
                  <div className="mt-3">
                    <EmailForm access={a} professional={p.name} onDone={() => setPasswordFor(null)} />
                  </div>
                )}
                {!passwordFor?.endsWith(a.id) && (
                  <div className="mt-2.5 border-t border-[#e7e5e4] pt-2.5 text-xs text-[#6b6b69]">
                    {a.role === "admin" ? (
                      <>
                        Para tirar este acesso, mude para Barbeiro em{" "}
                        <Link href="/admin/configuracoes?secao=equipe" className="font-semibold text-[#121212] underline underline-offset-2">
                          Equipe e permissões
                        </Link>
                        .
                      </>
                    ) : (
                      <ConfirmButton
                        action={removeBarberAccessAction}
                        fields={{ id: a.id }}
                        title={`Remover o acesso de ${p.name}?`}
                        description={`A conta ${a.email} é apagada e sai do site e do app na hora. O profissional e a agenda dele continuam.`}
                        confirmLabel="Remover acesso"
                        successMessage="Acesso removido."
                        className="font-semibold text-[#b91c1c] underline-offset-2 hover:underline"
                      >
                        Remover acesso
                      </ConfirmButton>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        ) : accessOpen ? (
          <AccessForm professional={p} onDone={() => setAccessOpen(false)} />
        ) : (
          <button
            type="button"
            onClick={() => setAccessOpen(true)}
            className="flex w-full items-center gap-3 rounded-[14px] border border-dashed border-[#a8a29e] bg-[#fafaf9] p-3 text-left transition hover:border-[#121212]"
          >
            <span className="grid size-8 shrink-0 place-items-center rounded-full bg-white text-[#44403c]">
              <Plus aria-hidden="true" className="size-4" />
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-semibold">Criar acesso para {p.name}</span>
              <span className="block text-xs text-[#5c5c5a]">E-mail e senha para entrar e ver a própria agenda.</span>
            </span>
          </button>
        )}
      </section>

      <form action={linkOwnAccountAction} className="flex items-center gap-3 border-t border-[#f0efee] px-4 py-3.5">
        <input type="hidden" name="profissional" value={p.isMe ? "" : p.id} />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold">Sou eu</span>
          <span className="block text-xs text-[#5c5c5a]">
            {p.isMe
              ? "Sua conta de admin também vê esta agenda"
              : linkedToMe
                ? `Sua conta passa de ${linkedToMe} para ${p.name}`
                : "Sua conta de admin também passa a ver esta agenda"}
          </span>
        </span>
        <button
          type="submit"
          role="switch"
          aria-checked={p.isMe}
          aria-label={`Sou eu: ${p.name}`}
          className={cn(switchTrack, p.isMe && "bg-[#121212]")}
        >
          <span aria-hidden="true" className={cn(switchKnob, p.isMe && "translate-x-5")} />
        </button>
      </form>
    </article>
  );
}

/** `linkedToMe`: nome do profissional ligado à conta do admin logado. */
export function ProfessionalsCard({ professionals, linkedToMe }: { professionals: Row[]; linkedToMe: string | null }) {
  // Código em edição, NEW para adicionar, ou null.
  const [selected, setEditing] = useState<string | null>(null);
  const close = () => setEditing(null);
  // Profissional com o formulário de acesso aberto.
  const [accessFor, setAccessFor] = useState<string | null>(null);
  // Acesso (id da conta) com o formulário de nova senha aberto.
  const [passwordFor, setPasswordFor] = useState<string | null>(null);
  // Profissional removido em outra aba conta como nada em edição.
  const editing = selected === NEW || professionals.some((p) => p.id === selected) ? selected : null;

  return (
    <section aria-labelledby="profissionais-titulo" className="flex flex-col gap-3.5">
      <div>
        <h2 id="profissionais-titulo" className="text-lg font-bold">
          Profissionais
        </h2>
        <p className="text-sm text-[#5c5c5a]">Quem atende. A cor marca as reservas de cada um na agenda.</p>
      </div>

      {professionals.length === 0 && <p className="text-sm text-[#5c5c5a]">Nenhum profissional cadastrado.</p>}

      <div className="grid gap-3.5 xl:grid-cols-2">
        {professionals.map((p) =>
          editing === p.id ? (
            <ProfessionalForm key={p.id} professional={p} onDone={close} />
          ) : (
            <ProfessionalItem
              key={p.id}
              p={p}
              linkedToMe={linkedToMe}
              onEdit={() => setEditing(p.id)}
              accessOpen={accessFor === p.id}
              setAccessOpen={(open) => setAccessFor(open ? p.id : null)}
              passwordFor={passwordFor}
              setPasswordFor={setPasswordFor}
            />
          ),
        )}
      </div>

      {editing === NEW ? (
        <ProfessionalForm onDone={close} />
      ) : (
        <button type="button" onClick={() => setEditing(NEW)} className={cn(primaryButton, "h-[52px] rounded-[14px] text-[15px] lg:h-11 lg:self-start lg:rounded-xl lg:text-sm")}>
          Adicionar profissional
        </button>
      )}
    </section>
  );
}
