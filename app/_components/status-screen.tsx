"use client";

import Link from "next/link";
import { useEffect, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { displayClass } from "./client/ui";
import { primaryButton, secondaryButton } from "./ui";

// Telas de "não encontrado" e "algo deu errado", no visual do redesign.

export function StatusScreen({
  eyebrow,
  title,
  children,
  actions,
  className,
}: {
  eyebrow: string;
  title: string;
  children: ReactNode;
  actions: ReactNode;
  className?: string;
}) {
  return (
    <div role={eyebrow === "Erro" ? "alert" : undefined} className={cn("m-auto flex max-w-md flex-col items-center px-6 py-16 text-center", className)}>
      <p className="text-[13px] font-bold tracking-[1.5px] text-[#5c5c5a] uppercase">{eyebrow}</p>
      <h1 className={cn(displayClass, "mt-2 text-[38px] text-[#121212] lg:text-5xl")}>{title}</h1>
      <div className="mt-3 text-[15px] text-[#5c5c5a]">{children}</div>
      <div className="mt-7 flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:justify-center">{actions}</div>
    </div>
  );
}

/** Conteúdo dos `error.tsx`: tentar de novo ou voltar ao início da área. */
export function ErrorScreen({
  error,
  retry,
  home,
  className,
}: {
  error: Error & { digest?: string };
  retry: () => void;
  home: string;
  className?: string;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <StatusScreen
      eyebrow="Erro"
      title="Algo deu errado nesta tela"
      className={className}
      actions={
        <>
          <button type="button" onClick={() => retry()} className={primaryButton}>
            Tentar de novo
          </button>
          <Link href={home} className={secondaryButton}>
            Ir para o início
          </Link>
        </>
      }
    >
      <p>Nada foi perdido. Tente de novo; se continuar, volte ao início e repita o que estava fazendo.</p>
      {error.digest && <p className="mt-2 font-mono text-xs text-[#6b6b69]">Código: {error.digest}</p>}
    </StatusScreen>
  );
}
