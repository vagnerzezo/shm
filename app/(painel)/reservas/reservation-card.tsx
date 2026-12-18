import Link from "next/link";
import { clientSecondary } from "@/app/_components/client/ui";
import { formatLongDate, formatShortMonth, formatWeekday } from "@/app/_lib/availability";
import { endTime } from "@/app/_lib/booking";
import type { Reservation } from "@/app/_lib/reservations";
import { formatDuration, formatPrice } from "@/app/_lib/services";
import { cn } from "@/lib/utils";
import { CancelButton } from "./cancel-button";

/** Cartão de uma reserva: na lista de Minhas reservas e na página da reserva. */
export function ReservationCard({ reservation, past }: { reservation: Reservation; past: boolean }) {
  const { id, service, date, time, note, attendance } = reservation;
  const missed = past && attendance === "faltou";
  const range = `${time} – ${endTime(time, service.durationMinutes)}`;
  const who = service.professionalName ?? "Qualquer profissional";

  const actions = !past && (
    <div className="flex shrink-0 gap-2">
      <Link href={`/reservas/${id}/remarcar`} className={cn(clientSecondary, "h-[38px] px-3.5 text-[13px] lg:h-10 lg:text-sm")}>
        Remarcar
      </Link>
      <CancelButton id={id} serviceName={service.name} when={`${formatWeekday(date)}, ${formatLongDate(date)} às ${time}`} />
    </div>
  );

  return (
    <li
      className={cn(
        "rounded-[18px] border border-[#e7e5e4] p-3.5 lg:flex lg:items-center lg:gap-5 lg:rounded-[20px] lg:px-5 lg:py-[18px]",
        past ? "bg-white/60" : "bg-white",
      )}
    >
      <div className="flex min-w-0 flex-1 gap-3 lg:items-center lg:gap-5">
        <span className="w-[52px] shrink-0 rounded-xl bg-[#f5f5f4] py-1.5 text-center lg:w-[68px] lg:rounded-[14px] lg:py-2">
          <span className="block text-[11px] font-bold text-[#5c5c5a] uppercase">{formatWeekday(date).slice(0, 3)}</span>
          <span className="block text-xl leading-tight font-bold lg:text-[26px]">{Number(date.slice(8))}</span>
          <span className="block text-[11px] font-bold lg:hidden">{time}</span>
          <span className="block text-[11px] font-bold text-[#5c5c5a] max-lg:hidden">{formatShortMonth(date)}</span>
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex justify-between gap-2">
            <span className="text-[15px] font-bold break-words lg:text-[17px]">{service.name}</span>
            <span className={cn("shrink-0 text-[15px] font-bold lg:hidden", missed && "text-[#a8a29e] line-through")}>
              {formatPrice(service.priceCents)}
            </span>
          </span>
          {missed && (
            <span className="mt-1 inline-flex rounded-full bg-red-50 px-2.5 py-0.5 text-xs font-semibold text-red-700">Você não compareceu</span>
          )}
          <span className="block text-[13px] text-[#5c5c5a] lg:mt-0.5 lg:text-sm">
            <span className="lg:hidden">
              {range} · {who}
            </span>
            <span className="max-lg:hidden">
              {past && `${formatLongDate(date)} · `}
              {range} · {who} · {formatDuration(service.durationMinutes)} · pagamento no dia
            </span>
          </span>
          <span className="block text-[13px] text-[#5c5c5a] lg:hidden">
            {/* A ficha da esquerda não tem o mês no celular: a data completa fica aqui. */}
            {past ? formatLongDate(date) : `${formatLongDate(date)} · pagamento no dia`}
          </span>
          {note && <span className="mt-1 block text-[13px] text-[#5c5c5a] italic">“{note}”</span>}
        </span>
      </div>
      <span className={cn("mr-3 text-lg font-bold max-lg:hidden", missed && "text-[#a8a29e] line-through")}>
        {formatPrice(service.priceCents)}
      </span>
      {actions && <div className="mt-3 pl-16 lg:mt-0 lg:pl-0">{actions}</div>}
    </li>
  );
}
