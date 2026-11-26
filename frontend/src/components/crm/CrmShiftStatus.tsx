"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import api from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { useCrmVenue } from "@/lib/venue-context";

type Shift = { number: number; openedAt: string; openedById: string; operatorName: string | null };
type ShiftStatus = { venueId: string; shift: Shift | null; failed: boolean };

const shiftTime = new Intl.DateTimeFormat("ru-RU", {
  timeZone: "Asia/Almaty",
  hour: "2-digit",
  minute: "2-digit",
});

export function CrmShiftStatus() {
  const { selectedVenueId } = useCrmVenue();
  const { user } = useAuth();
  const [status, setStatus] = useState<ShiftStatus | null>(null);

  useEffect(() => {
    if (!selectedVenueId) return;
    const venueId = selectedVenueId;
    let request: AbortController | undefined;

    async function refresh() {
      request?.abort();
      const controller = new AbortController();
      request = controller;
      try {
        const { data } = await api.get<Shift | null>("/cash/shifts/current", {
          params: { venueId },
          signal: controller.signal,
        });
        if (!controller.signal.aborted) setStatus({ venueId, shift: data, failed: false });
      } catch {
        if (!controller.signal.aborted) setStatus({ venueId, shift: null, failed: true });
      }
    }

    void refresh();
    const poll = window.setInterval(refresh, 30_000);
    window.addEventListener("crm:shift-changed", refresh);
    return () => {
      request?.abort();
      window.clearInterval(poll);
      window.removeEventListener("crm:shift-changed", refresh);
    };
  }, [selectedVenueId]);

  if (!selectedVenueId) return null;
  if (status?.venueId !== selectedVenueId || status.failed) {
    return (
      <p role="status" className="px-4 py-2 text-sm text-text-secondary">
        {status?.venueId === selectedVenueId ? "Не удалось проверить смену" : "Проверяем смену…"}
      </p>
    );
  }

  const { shift } = status;
  const canClose = shift && (user?.role === "ADMIN" || shift.openedById === user?.id);
  return (
    <div className="crm-shift flex flex-wrap items-center gap-3 text-sm">
      <p role="status" className={`rounded-full px-3 py-1.5 ${shift ? "bg-[#141c26] text-text-secondary" : "bg-danger/15 text-danger"}`}>
        {shift
          ? <><span className="mr-2 inline-block size-2 rounded-full bg-success" /><strong className="text-text-primary">Смена №{shift.number}</strong>{shift.operatorName ? ` · ${shift.operatorName}` : ""} · с {shiftTime.format(new Date(shift.openedAt))}</>
          : "Смена не открыта · продажи невозможны"}
      </p>
      {(!shift || canClose) && (
        <Link href={shift ? "/cash#close-shift" : "/cash#open-shift"} onClick={(event) => {
          if (window.location.pathname !== "/cash" || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          window.location.hash = shift ? "close-shift" : "open-shift";
        }} className={`rounded-full border px-3 py-1 font-medium hover:bg-white/10 ${shift ? "border-danger text-danger" : "border-surface-border text-cyan"}`}>
          {shift ? "Закрыть смену" : "Открыть смену"}
        </Link>
      )}
    </div>
  );
}
