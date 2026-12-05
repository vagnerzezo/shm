// Textos curtos dos avisos no celular.

/** Primeiro nome, para o título do aviso. */
export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? "";
}

/** Começo do texto para o corpo do aviso (a tela bloqueada não precisa da mensagem inteira). */
export function preview(text: string, max = 120): string {
  const t = text.trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
}
