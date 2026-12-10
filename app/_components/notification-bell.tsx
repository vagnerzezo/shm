"use client";

import { Bell } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { markBellItemReadAction, markBellSeenAction } from "@/app/_lib/actions";
import { formatListTime } from "@/app/_lib/chat-format";
import type { BellItem } from "@/app/_lib/notifications";
import { cn } from "@/lib/utils";

/** O que a moldura do painel sabe da pessoa e passa para o cabeçalho de cada tela. */
type PanelValue = { bell: { unseen: number; items: BellItem[] } | null; profileHref: string };
type PanelContext = PanelValue & { seenAll: boolean; readKeys: Set<string>; markSeen: () => void; markRead: (key: string) => void };

const Ctx = createContext<PanelContext | null>(null);

/**
 * Fica no layout, que continua montado ao trocar de página: guarda o "já li"
 * (todos ou um a um) para o número não voltar enquanto o servidor ainda não mandou a versão nova.
 */
export function PanelProvider({ value, children }: { value: PanelValue; children: ReactNode }) {
  const router = useRouter();
  const [seenAll, setSeenAll] = useState(false);
  const [readKeys, setReadKeys] = useState<Set<string>>(() => new Set());
  // Chegou aviso novo do servidor (o número dele mudou): volta a mostrar.
  const lastUnseen = useRef(value.bell?.unseen ?? 0);
  useEffect(() => {
    const unseen = value.bell?.unseen ?? 0;
    if (unseen > 0 && unseen !== lastUnseen.current) setSeenAll(false);
    lastUnseen.current = unseen;
  }, [value.bell?.unseen]);
  const markSeen = () => {
    setSeenAll(true);
    // Até o aviso mais novo da lista na tela (vem ordenada): um que chegue depois continua novo.
    void markBellSeenAction(value.bell?.items[0]?.at).then(() => router.refresh());
  };
  const markRead = (key: string) => {
    setReadKeys((prev) => new Set(prev).add(key));
    void markBellItemReadAction(key).then(() => router.refresh());
  };
  return <Ctx.Provider value={{ ...value, seenAll, readKeys, markSeen, markRead }}>{children}</Ctx.Provider>;
}

export const usePanel = () => useContext(Ctx);

const iconButton = {
  /** Barra de cima do celular: redondo, sem borda. */
  bar: "relative grid size-11 place-items-center rounded-full text-[#121212] transition hover:bg-black/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black",
  /** Alto do conteúdo no computador: quadrado com borda, ao lado das ações da página. */
  page: "relative grid size-11 place-items-center rounded-xl border border-[#e7e5e4] bg-white text-[#121212] transition hover:border-[#121212] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black",
};

/** Sino de notificações: número de não lidos; clicar num aviso marca só ele; "Marcar todas como lidas" marca o resto. */
export function NotificationBell({ variant = "page" }: { variant?: "bar" | "page" }) {
  const panel = usePanel();
  const bell = panel?.bell;
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  // Lido na tela (clique ou "marcar todas") vale na hora, antes de o servidor responder.
  const isUnseen = (item: BellItem) => item.unseen && !panel?.seenAll && !panel?.readKeys.has(item.key);
  const unseen = bell ? bell.items.filter(isUnseen).length : 0;

  useEffect(() => {
    if (!open) return;
    // Ao abrir, o foco vai para a lista; Esc fecha e devolve o foco ao sino.
    panelRef.current?.focus();
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent) {
        if (e.key !== "Escape") return;
        setOpen(false);
        button.current?.focus();
      } else if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  if (!bell) return null;

  function toggle() {
    const next = !open;
    setOpen(next);
  }

  return (
    <div ref={box} className="relative">
      <button
        ref={button}
        type="button"
        onClick={toggle}
        aria-label={unseen > 0 ? `Notificações: ${unseen} ${unseen === 1 ? "nova" : "novas"}` : "Notificações"}
        aria-expanded={open}
        className={iconButton[variant]}
      >
        <Bell aria-hidden="true" className={variant === "bar" ? "size-[22px]" : "size-5"} />
        {unseen > 0 && (
          <span
            className={cn(
              "absolute min-w-4 rounded-full bg-[#dc2626] px-1 text-center text-[10px] leading-4 font-bold text-white",
              variant === "bar" ? "top-[7px] right-2 ring-2 ring-[#f5f5f4]" : "-top-1.5 -right-1.5 ring-2 ring-[#f5f5f4]",
            )}
          >
            {unseen > 9 ? "9+" : unseen}
          </span>
        )}
      </button>

      {open && (
        <div
          ref={panelRef}
          tabIndex={-1}
          role="dialog"
          aria-label="Notificações"
          className={cn(
            "z-30 overflow-hidden rounded-2xl border border-black/10 bg-white text-left shadow-2xl outline-none",
            // Celular: o sino não fica na beirada (o ícone de usuário vem depois), então a lista ocupa a largura da tela.
            variant === "bar"
              ? "fixed inset-x-4 top-[calc(3.75rem+env(safe-area-inset-top))]"
              : "absolute top-13 right-0 w-[min(22rem,calc(100vw-2rem))]",
          )}
        >
          <div className="flex items-center justify-between gap-3 border-b border-black/10 px-4 py-3">
            <p className="text-sm font-bold text-black">Notificações</p>
            {unseen > 0 && (
              <button
                type="button"
                onClick={() => panel?.markSeen()}
                className="rounded-md text-xs font-semibold text-black/60 underline-offset-2 transition hover:text-black hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black"
              >
                Marcar todas como lidas
              </button>
            )}
          </div>
          {bell.items.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-black/60">Nada novo por aqui.</p>
          ) : (
            <ul className="max-h-[60vh] divide-y divide-black/10 overflow-y-auto">
              {bell.items.map((item) => (
                <li key={item.id}>
                  <Link
                    href={item.href}
                    onClick={() => {
                      if (isUnseen(item)) panel?.markRead(item.key);
                      setOpen(false);
                    }}
                    className="flex items-start gap-3 px-4 py-3 transition hover:bg-black/[0.03]"
                  >
                    <span
                      aria-hidden="true"
                      className={cn("mt-1.5 size-2 shrink-0 rounded-full", isUnseen(item) ? "bg-red-600" : "bg-transparent")}
                    />
                    <span className="min-w-0 flex-1">
                      <span className={cn("block text-sm text-black", isUnseen(item) && "font-semibold")}>{item.text}</span>
                      <span className="block text-xs text-black/50">{formatListTime(item.at)}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
