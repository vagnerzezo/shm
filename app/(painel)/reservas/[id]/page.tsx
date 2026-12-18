import type { Metadata } from "next";
import Link from "next/link";
import { clientPrimary, ClientTitle } from "@/app/_components/client/ui";
import { formatLongDate, formatWeekday, nowInStudio } from "@/app/_lib/availability";
import { keepBarberOut, requireUser } from "@/app/_lib/auth";
import { getReservations, isPast } from "@/app/_lib/reservations";
import { cn } from "@/lib/utils";
import { ReservationCard } from "../reservation-card";

export const metadata: Metadata = {
  title: "Sua reserva | Studio Heitor Macks",
};

/** Uma reserva só: é para onde o lembrete (aviso no celular e e-mail) leva o cliente. */
export default async function ReservaPage(props: PageProps<"/reservas/[id]">) {
  const { id } = await props.params;
  const customer = await requireUser(`/reservas/${id}`);
  keepBarberOut(customer);
  // Só as ativas do próprio cliente: cancelada ou de outra pessoa cai em "não encontrada".
  const reservation = (await getReservations(customer.id)).find((r) => r.id === id);

  const back = (
    <Link href="/reservas" className="flex items-center gap-1 self-start text-sm font-semibold text-[#5c5c5a] hover:text-[#121212]">
      <span aria-hidden>‹</span> Minhas reservas
    </Link>
  );

  if (!reservation) {
    return (
      <div className="flex flex-col gap-3.5 lg:gap-[22px]">
        {back}
        <ClientTitle title="Sua reserva" />
        <div className="flex flex-col items-center gap-4 rounded-[18px] border border-dashed border-[#d6d3d1] px-6 py-14 text-center">
          <p className="text-[#5c5c5a]">Essa reserva não está mais ativa. Ela pode ter sido cancelada.</p>
          <Link href="/reservas" className={cn(clientPrimary, "h-11 rounded-xl text-sm")}>
            Ver minhas reservas
          </Link>
        </div>
      </div>
    );
  }

  const past = isPast(reservation, nowInStudio());
  return (
    <div className="flex flex-col gap-3.5 lg:gap-[22px]">
      {back}
      <ClientTitle
        title="Sua reserva"
        description={`${formatWeekday(reservation.date)}, ${formatLongDate(reservation.date)} às ${reservation.time}`}
      />
      <ul>
        <ReservationCard reservation={reservation} past={past} />
      </ul>
    </div>
  );
}
