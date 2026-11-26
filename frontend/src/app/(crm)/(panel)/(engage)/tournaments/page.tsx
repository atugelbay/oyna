"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ChevronRight, Plus } from "lucide-react";
import { CrmChips, CrmSectionActions } from "@/components/crm/CrmSection";
import { eventDate, tournamentStatus, TournamentEditor, type Tournament } from "@/components/crm/TournamentEditor";
import api from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { readApiUserError } from "@/lib/api-error-message";
import { useCrmVenue } from "@/lib/venue-context";

const filters = [{ value: "all", label: "Все" }, { value: "ACTIVE", label: "Активные" }, { value: "UPCOMING", label: "Предстоящие" }, { value: "past", label: "Завершённые" }];

export default function TournamentsPage() {
  const { selectedVenueId } = useCrmVenue();
  const { user } = useAuth();
  const [filter, setFilter] = useState("all");
  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [editor, setEditor] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const load = useCallback(async (signal?: AbortSignal) => {
    if (!selectedVenueId) return;
    setError(""); setLoading(true);
    try {
      const { data } = await api.get<Tournament[]>("/tournaments", { params: { venueId: selectedVenueId }, signal });
      setTournaments(data);
    } catch (err) { if (!signal?.aborted) setError(readApiUserError(err, "Не удалось загрузить турниры")); }
    finally { if (!signal?.aborted) setLoading(false); }
  }, [selectedVenueId]);
  useEffect(() => { const request = new AbortController(); setEditor(false); setTournaments([]); void load(request.signal); return () => request.abort(); }, [load]);
  const rows = tournaments.filter((row) => filter === "all" || (filter === "past" ? ["COMPLETED", "CANCELLED"].includes(row.status) : row.status === filter));

  return <>
    {(user?.role === "ADMIN" || user?.role === "MANAGER") && <CrmSectionActions><button type="button" className="crm-room-action" disabled={!selectedVenueId} onClick={() => setEditor(true)}><Plus size={16} />Новый турнир</button></CrmSectionActions>}
    <CrmChips value={filter} onChange={setFilter} options={filters} label="Статус турнира" />
    {error && <p role="alert" className="text-danger">{error}</p>}
    <div className="crm-table-wrap"><table className="crm-data-table"><thead><tr>{["Турнир", "Даты", "Команд", "Комнаты", "Лидер", "Статус", ""].map((label) => <th key={label}>{label}</th>)}</tr></thead>
      <tbody>{rows.map((row) => <tr key={row.id} data-clickable="true">
        <td><Link className="crm-table-link" href={`/tournaments/${row.id}`}>{row.name}</Link><small>{row.stage === "final" ? "Финал" : "Групповой этап"} · команды по 4 игрока</small></td>
        <td>{eventDate(row.dateStart)} – {eventDate(row.dateEnd)}</td><td>{row._count?.teams ?? 0} из {row.maxTeams}</td>
        <td>{row.rooms?.map((room) => room.name).join(" · ") || "—"}</td><td>{row.leader?.name ?? "—"}{row.leader && <small>{row.leader.score.toLocaleString("ru-RU")} очков</small>}</td>
        <td><span className="crm-status" data-color={tournamentStatus[row.status]?.color}>{tournamentStatus[row.status]?.label}</span></td>
        <td><Link className="crm-table-icon" href={`/tournaments/${row.id}`} aria-label={`Открыть ${row.name}`}><ChevronRight size={18} /></Link></td>
      </tr>)}</tbody>
    </table><p className="crm-table-note">{rows.length ? "Откройте турнир, чтобы посмотреть таблицу мест, команды и матчи." : loading ? "Загрузка…" : "Командные турниры не найдены"}</p></div>
    {editor && selectedVenueId && <TournamentEditor venueId={selectedVenueId} onClose={() => setEditor(false)} onSaved={() => { setEditor(false); void load(); }} />}
  </>;
}
