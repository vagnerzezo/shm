"use client";

import { ArrowDown, Check, Copy, Ellipsis, Share, SquarePlus } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { DISMISS_KEY, installBannerFor, type InstallBanner as Kind } from "@/app/_lib/install-banner";
import { linkButton, primaryButton } from "./ui";

// Faixa "Instale o app do estúdio", no alto das áreas logadas, só no celular.
// Android: o botão abre a instalação do Chrome. iPhone: a Apple não deixa um
// site se instalar sozinho, então o botão abre os passos desenhados do Safari.
// iPhone dentro do Instagram/WhatsApp etc.: pede para abrir no Safari.

type PromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<unknown> };

// O Chrome avisa que dá para instalar uma vez por carregamento de página, e
// isso pode acontecer no /login, antes de a faixa existir. Por isso o aviso é
// guardado aqui, no nível do módulo, que o layout raiz carrega em toda página
// (via <InstallPromptCatcher />).
let savedPrompt: PromptEvent | null = null;
let installed = false;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((fn) => fn());

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    savedPrompt = e as PromptEvent;
    notify();
  });
  window.addEventListener("appinstalled", () => {
    installed = true;
    savedPrompt = null;
    notify();
  });
}

/** Só carrega este módulo em toda página, para não perder o aviso de instalação. */
export function InstallPromptCatcher() {
  return null;
}

// "Agora não" também fica guardado aqui: sem armazenamento no navegador, a
// faixa continua escondida ao trocar de tela, até recarregar.
let dismissedThisLoad = false;

function readDismissed() {
  if (dismissedThisLoad) return true;
  try {
    return localStorage.getItem(DISMISS_KEY) === "1";
  } catch {
    return false;
  }
}

function saveDismissed() {
  dismissedThisLoad = true;
  try {
    localStorage.setItem(DISMISS_KEY, "1");
  } catch {
    // Sem armazenamento: vale só até recarregar.
  }
}

export function InstallBanner() {
  // Começa vazia: servidor e navegador montam o mesmo HTML.
  const [kind, setKind] = useState<Kind>(null);
  const [closed, setClosed] = useState(false);

  useEffect(() => {
    const update = () => {
      const nav = navigator as Navigator & { standalone?: boolean };
      setKind(
        installBannerFor({
          userAgent: nav.userAgent,
          maxTouchPoints: nav.maxTouchPoints ?? 0,
          standalone: installed || matchMedia("(display-mode: standalone)").matches || nav.standalone === true,
          dismissed: readDismissed(),
          hasPrompt: savedPrompt !== null,
        }),
      );
    };
    update();
    listeners.add(update);
    return () => {
      listeners.delete(update);
    };
  }, []);

  if (!kind || closed) return null;

  const dismiss = () => {
    saveDismissed();
    setClosed(true);
  };

  const install = async () => {
    const prompt = savedPrompt;
    if (!prompt) return;
    // O pedido de instalação só pode ser usado uma vez: um segundo toque não chama de novo.
    savedPrompt = null;
    try {
      await prompt.prompt();
      await prompt.userChoice;
    } catch {
      // Navegador recusou mostrar: nada a fazer.
    }
    setClosed(true);
  };

  return (
    <div
      role="region"
      aria-label="Instalar o app"
      className="mb-4 flex shrink-0 flex-col gap-3 rounded-xl border border-black/10 bg-white/85 p-4 lg:hidden"
    >
      <div>
        <p className="text-sm font-semibold text-black">
          {kind === "ios-app" ? "Para instalar o app, abra no Safari" : "Instale o app do estúdio"}
        </p>
        <p className="mt-1 text-sm text-black/70">
          {kind === "ios-app"
            ? "Dentro deste app não dá para instalar. Copie o link e cole no Safari, ou toque em ••• e escolha abrir no navegador."
            : "Acesso direto da tela inicial e avisos dos seus horários."}
        </p>
      </div>
      <div className="flex items-center gap-4">
        {kind === "android" && (
          <button type="button" onClick={install} className={primaryButton}>
            Instalar
          </button>
        )}
        {kind === "ios" && <IosInstallButton />}
        {kind === "ios-app" && <CopyLinkButton />}
        <button type="button" onClick={dismiss} className={linkButton}>
          Agora não
        </button>
      </div>
    </div>
  );
}

/** iPhone: abre os passos do Safari numa janela que sobe de baixo, perto da barra do Safari. */
function IosInstallButton() {
  const dialog = useRef<HTMLDialogElement>(null);
  const close = () => dialog.current?.close();
  return (
    <>
      <button type="button" onClick={() => dialog.current?.showModal()} className={primaryButton}>
        Instalar
      </button>
      <dialog
        ref={dialog}
        aria-labelledby="instalar-iphone-titulo"
        onClick={(e) => e.target === dialog.current && close()}
        className="m-0 mt-auto w-full max-w-none rounded-t-[28px] bg-white p-0 text-[#121212] backdrop:bg-black/50"
      >
        <div className="px-5 pt-5 pb-[calc(16px+env(safe-area-inset-bottom))]">
          <div className="mx-auto mb-4 h-1.5 w-10 rounded-full bg-black/15" aria-hidden="true" />
          <h2 id="instalar-iphone-titulo" className="text-lg font-bold">
            Instalar no iPhone
          </h2>
          <p className="mt-1 text-sm text-[#5c5c5a]">São três toques no Safari. O app fica na tela inicial, como os outros.</p>
          <ol className="mt-4 flex flex-col gap-3">
            <Step n={1} icon={<Share className="size-5" />}>
              Toque em <b>Compartilhar</b> na barra do Safari. Se não aparecer, toque antes em{" "}
              <Ellipsis aria-label="mais opções" className="inline size-4 align-[-3px]" /> ou no menu ao lado do endereço.
            </Step>
            <Step n={2} icon={<SquarePlus className="size-5" />}>
              Role a lista e toque em <b>Adicionar à Tela de Início</b>.
            </Step>
            <Step n={3} icon={<Check className="size-5" />}>
              Toque em <b>Adicionar</b>. Se aparecer &quot;Abrir como App Web&quot;, deixe ligado.
            </Step>
          </ol>
          <button type="button" onClick={close} className={`${primaryButton} mt-5 w-full`}>
            Entendi
          </button>
          <p className="mt-3 flex items-center justify-center gap-1.5 text-xs font-semibold text-[#5c5c5a]">
            A barra do Safari fica logo abaixo
            <ArrowDown aria-hidden="true" className="size-4 animate-bounce" />
          </p>
        </div>
      </dialog>
    </>
  );
}

function Step({ n, icon, children }: { n: number; icon: ReactNode; children: ReactNode }) {
  return (
    <li className="flex items-start gap-3 rounded-2xl bg-[#f5f5f4] p-3">
      <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-xl bg-white text-[#0a84ff] shadow-sm">
        {icon}
      </span>
      <span className="text-sm leading-5">
        <span className="sr-only">Passo {n}: </span>
        {children}
      </span>
    </li>
  );
}

/** Dentro do Instagram/WhatsApp: copia o endereço para colar no Safari. */
function CopyLinkButton() {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(location.origin);
      setCopied(true);
    } catch {
      // Sem acesso à área de transferência: o texto da faixa já explica o outro caminho.
    }
  };
  return (
    <button type="button" onClick={copy} className={`${primaryButton} gap-2`}>
      {copied ? <Check aria-hidden="true" className="size-4" /> : <Copy aria-hidden="true" className="size-4" />}
      {copied ? "Link copiado" : "Copiar link"}
    </button>
  );
}
