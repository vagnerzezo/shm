import type { ProfessionalColor, StoredProfessional, StoredService } from "./db";

// Tipos e funções puras do catálogo (também usados no navegador). Os dados
// ficam no banco e são lidos por `catalog.ts`; aqui estão só os padrões de
// quando o banco ainda não tem catálogo salvo.

/**
 * Serviço como as telas usam: o do banco mais o nome de quem atende
 * (`professionalName`), já resolvido pelo catálogo. Só o `professionalId` é gravado.
 */
export type Service = StoredService & { professionalName?: string };
export type Professional = StoredProfessional;

/** Catálogo de exemplo: só para os testes e os scripts (o estúdio começa vazio). */
export const DEFAULT_SERVICES: Service[] = [
  { id: "barba-heitor", name: "Barba com Heitor", category: "Heitor", professionalId: "heitor", durationMinutes: 45, priceCents: 6000 },
  { id: "barba-jimmy", name: "Barba com Jimmy", category: "Barbearia", professionalId: "jimmy", durationMinutes: 45, priceCents: 5000 },
  { id: "barba-pigmentacao", name: "Barba I Pigmentação", category: "Barbearia", durationMinutes: 45, priceCents: 7000 },
  { id: "corte-heitor", name: "Corte com Heitor", category: "Heitor", professionalId: "heitor", durationMinutes: 45, priceCents: 7000 },
  { id: "corte-jimmy", name: "Corte com Jimmy", category: "Barbearia", professionalId: "jimmy", durationMinutes: 45, priceCents: 6500 },
  { id: "corte-barba-heitor", name: "Corte e barba com Heitor", category: "Heitor", professionalId: "heitor", durationMinutes: 75, priceCents: 12000 },
  { id: "corte-barba-jimmy", name: "Corte e barba com Jimmy", category: "Barbearia", professionalId: "jimmy", durationMinutes: 75, priceCents: 10000 },
  { id: "corte-barba-promo-heitor", name: "Corte e barba promocional com Heitor", category: "Heitor", professionalId: "heitor", durationMinutes: 75, priceCents: 10000 },
  { id: "corte-esfoliacao", name: "Corte e esfoliação facial", category: "Barbearia", durationMinutes: 75, priceCents: 10000 },
];

/** Profissionais de exemplo: só para os testes e os scripts. */
export const DEFAULT_PROFESSIONALS: Professional[] = [
  { id: "heitor", name: "Heitor", color: "blue" },
  { id: "jimmy", name: "Jimmy", color: "violet" },
];

export const PROFESSIONAL_COLORS: { id: ProfessionalColor; label: string }[] = [
  { id: "blue", label: "Azul" },
  { id: "violet", label: "Roxo" },
  { id: "emerald", label: "Verde" },
  { id: "amber", label: "Laranja" },
  { id: "rose", label: "Rosa" },
  { id: "cyan", label: "Ciano" },
];

/** Classe da bolinha de cada cor de profissional (Configurações, área do cliente). */
export const PROFESSIONAL_DOT: Record<ProfessionalColor, string> = {
  blue: "bg-blue-500",
  violet: "bg-violet-500",
  emerald: "bg-emerald-500",
  amber: "bg-amber-500",
  rose: "bg-rose-500",
  cyan: "bg-cyan-500",
};

/** Cor do profissional fixo do serviço; `null` sem profissional ou se ele não está mais cadastrado. */
export function professionalColorOf(service: Service, professionals: Professional[]): ProfessionalColor | null {
  if (!service.professionalId) return null;
  return professionals.find((p) => p.id === service.professionalId)?.color ?? null;
}

/** Nome do profissional pelo código, na lista dada. */
export function professionalNameIn(professionals: Pick<Professional, "id" | "name">[], id: string | null | undefined) {
  return id ? professionals.find((p) => p.id === id)?.name : undefined;
}

/** Profissional que ainda atende (não foi removido). */
export const isActiveProfessional = (p: Professional) => !p.removedAt;

/** Categorias na ordem em que aparecem no catálogo. */
export function categoriesOf(services: Service[]) {
  return [...new Set(services.map((s) => s.category))];
}

export function findService(services: Service[], id: string | undefined) {
  return services.find((s) => s.id === id);
}

export const isActiveService = (s: Service) => s.active !== false;

export function formatPrice(cents: number) {
  return (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export function formatDuration(minutes: number) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h}h` : `${h}h${String(m).padStart(2, "0")}min`;
}

// "Corte com Heitor" -> "CH": primeira palavra + último nome próprio.
export function initials(name: string) {
  const words = name.split(" ").filter((w) => /^[A-ZÀ-Ú]/.test(w));
  const first = words[0]?.[0] ?? "";
  const last = words.length > 1 ? words[words.length - 1][0] : name.split(" ").at(-1)?.[0] ?? "";
  return (first + last).toUpperCase();
}
