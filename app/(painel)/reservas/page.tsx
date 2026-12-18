import type { Metadata } from "next";
import Link from "next/link";
import { clientPrimary, ClientTitle } from "@/app/_components/client/ui";
import { nowInStudio } from "@/app/_lib/availability";
import { keepBarberOut, requireUser } from "@/app/_lib/auth";
import { getReservations, isPast } from "@/app/_lib/reservations";
import { cn } from "@/lib/utils";
import { CreatedNotice } from "./created-notice";
import { ReservationCard } from "./reservation-card";

export const metadata: Metadata = {
  title: "Minhas reservas | Studio Heitor Macks",
};

export default async function ReservasPage(props: PageProps<"/reservas">) {
  const { nova, ver } = await props.searchParams;
  const customer = await requireUser("/reservas");
  keepBarberOut(customer);
  const reservations = await getReservations(customer.id);
  const now = nowInStudio();
  const upcoming = reservations.filter((r) => !isPast(r, now));
  // Histórico do mais recente para o mais antigo.
  const past = reservations.filter((r) => isPast(r, now)).reverse();
  const created = Number(nova) || 0;
  const showPast = ver === "anteriores";
  const shown = showPast ? past : upcoming;

  const tab = (active: boolean) =>
    cn(
      "grid h-9 place-items-center rounded-[9px] px-4 text-sm font-semibold transition",
      active ? "bg-white shadow-[0_1px_2px_rgba(0,0,0,0.12)]" : "text-[#5c5c5a] hover:text-[#121212]",
    );

  return (
    <div className="flex flex-col gap-3.5 lg:gap-[22px]">
      <header className="flex flex-col gap-3.5 lg:flex-row lg:items-end lg:justify-between lg:gap-6">
        <ClientTitle title="Minhas reservas" description={<span className="max-lg:hidden">Olá, {customer.name}</span>} />
        <nav aria-label="Reservas" className="grid grid-cols-2 rounded-xl bg-[#e9e8e6] p-[3px] lg:flex">
          <Link href="/reservas" aria-current={showPast ? undefined : "page"} className={tab(!showPast)}>
            Próximas ({upcoming.length})
          </Link>
          <Link href="/reservas?ver=anteriores" aria-current={showPast ? "page" : undefined} className={tab(showPast)}>
            Anteriores
          </Link>
        </nav>
      </header>

      {created > 0 && !showPast && <CreatedNotice count={created} />}

      {shown.length === 0 ? (
        <div className="flex flex-col items-center gap-4 rounded-[18px] border border-dashed border-[#d6d3d1] px-6 py-14 text-center">
          <p className="text-[#5c5c5a]">{showPast ? "Nenhuma reserva anterior." : "Você não tem reservas marcadas."}</p>
          {!showPast && (
            <Link href="/agendamento" className={cn(clientPrimary, "h-11 rounded-xl text-sm")}>
              Agendar agora
            </Link>
          )}
        </div>
      ) : (
        <ul className="flex flex-col gap-2.5 lg:gap-3">
          {shown.map((r) => (
            <ReservationCard key={r.id} reservation={r} past={showPast} />
          ))}
        </ul>
      )}
    </div>
  );
}
