"use client";

import { useEffect } from "react";

const SPACE = /\s/;

function isEmailInput(target: EventTarget | null): target is HTMLInputElement {
  return target instanceof HTMLInputElement && target.type === "email" && !target.readOnly;
}

// Campos de e-mail do site inteiro não aceitam espaço: digitado, colado ou
// vindo do corretor do celular. Se o texto inserido tem espaço, entra só o
// que sobra sem ele (insertText dispara o evento normal, então o React vê).
export function EmailNoSpaces() {
  useEffect(() => {
    function onBeforeInput(event: InputEvent) {
      if (!isEmailInput(event.target) || !event.inputType.startsWith("insert")) return;
      const data = event.data ?? event.dataTransfer?.getData("text/plain") ?? null;
      if (data === null || !SPACE.test(data)) return;
      event.preventDefault();
      const clean = data.replace(/\s+/g, "");
      if (clean) document.execCommand("insertText", false, clean);
    }
    document.addEventListener("beforeinput", onBeforeInput, true);
    return () => document.removeEventListener("beforeinput", onBeforeInput, true);
  }, []);
  return null;
}
