"use client";

import { useCallback, useEffect, useState } from "react";
import { useCrmVenue } from "@/lib/venue-context";
import { HallHeader } from "@/components/crm/HallHeader";
import { RoomControlList } from "@/components/crm/RoomControlList";

export default function LivePage() {
  const { selectedVenueId, loading } = useCrmVenue();
  const [launchRoomId, setLaunchRoomId] = useState<string | null>(null);

  // Переход с главной: /live?launch=<roomId> сразу открывает запуск комнаты
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("launch");
    if (id) setLaunchRoomId(id);
  }, []);

  const onLaunchHandled = useCallback(() => {
    setLaunchRoomId(null);
    const url = new URL(window.location.href);
    if (url.searchParams.has("launch")) {
      url.searchParams.delete("launch");
      window.history.replaceState(null, "", url.toString());
    }
  }, []);

  return (
    <>
      <HallHeader subtitle="Обновление каждые 3 с" />
      <div className="crm-hall-content">
        {selectedVenueId ? (
          <RoomControlList key={selectedVenueId} venueId={selectedVenueId} launchRoomId={launchRoomId} onLaunchHandled={onLaunchHandled} />
        ) : <p className="text-text-secondary">{loading ? "Загрузка комнат…" : "Выберите игровую точку"}</p>}
      </div>
    </>
  );
}
