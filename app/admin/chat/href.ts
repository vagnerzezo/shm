export type ChatTab = "conversas" | "todos";

/** Endereço do chat com a aba (`?ver=todos`), o cliente aberto, a busca e quantos clientes a lista mostra. */
export function chatHref({ tab, cliente, q, mostrar }: { tab: ChatTab; cliente?: string; q?: string; mostrar?: number }) {
  const params = new URLSearchParams();
  if (cliente) params.set("cliente", cliente);
  if (tab === "todos") params.set("ver", "todos");
  if (q) params.set("q", q);
  if (mostrar) params.set("mostrar", String(mostrar));
  const query = params.toString();
  return query ? `/admin/chat?${query}` : "/admin/chat";
}
