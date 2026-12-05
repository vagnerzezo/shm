"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { showPushHint } from "@/app/_lib/push/card-state";
import { readState } from "./push-card";

// Mensagens do cliente: no lugar do subtítulo, convida a ligar os avisos
// enquanto este aparelho não está recebendo. Ligado (ou sem como ligar), some.

export function PushHint({ publicKey, fallback }: { publicKey: string | null; fallback: string }) {
  const [hint, setHint] = useState(false);

  useEffect(() => {
    let alive = true;
    readState(publicKey)
      .then((s) => alive && setHint(showPushHint(s)))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [publicKey]);

  if (!hint) return <p className="truncate text-xs text-[#5c5c5a] lg:text-[13px]">{fallback}</p>;
  return (
    <p className="text-xs text-[#5c5c5a] lg:text-[13px]">
      Quer saber quando o estúdio responder?{" "}
      <Link href="/conta" className="font-semibold text-[#121212] underline underline-offset-4">
        Ative os avisos
      </Link>
    </p>
  );
}
