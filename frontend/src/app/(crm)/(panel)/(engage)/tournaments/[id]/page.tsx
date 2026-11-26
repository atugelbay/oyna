"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { ChevronRight, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import api from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { readApiUserError } from "@/lib/api-error-message";
import { CrmDrawer } from "@/components/crm/CrmDrawer";
import { CrmChips, CrmDetailRow, CrmField, CrmMetric, CrmSection, CrmSectionActions } from "@/components/crm/CrmSection";
import { eventDate, TournamentEditor, tournamentStatus, type Tournament } from "@/components/crm/TournamentEditor";

type Player = { id: string; nickname: string; phone?: string };
type Member = { id: string; isCaptain: boolean; user: Player };
type Team = { id: string; name: string; attempt: number; disqualified: boolean; members: Member[] };
type MatchStatus = "PREPARING" | "PREPARED" | "PLAYING" | "COUNTED" | "ABORTED" | "CANCELLED";
type Match = { id: string; roomId: string; teamId: string; attempt: number; stage: string; setId: string; status: MatchStatus; score: number | null; reason: string | null;
  createdAt: string; startedAt: string | null; finishedAt: string | null; room: { name: string }; team: { name: string; attempt: number }; roster: { player_id: string; nickname: string }[] };
type Detail = Tournament & { teams: Team[]; matches: Match[]; results: { teamId: string | null; score: number; rank: number; user?: Player }[] };
type Standing = { team: Team; byRoom: Map<string, Match>; total: number; played: number; rank: number };
const playing = (match: Match) => ["PREPARING", "PREPARED", "PLAYING"].includes(match.status);
const fmt = new Intl.NumberFormat("ru-RU");
const time = new Intl.DateTimeFormat("ru-RU", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Almaty" });
const matchStatus: Record<MatchStatus, { label: string; color: string }> = {
  PREPARING: { label: "Команда отправлена", color: "cyan" }, PREPARED: { label: "Готов к старту", color: "cyan" }, PLAYING: { label: "Идёт", color: "success" },
  COUNTED: { label: "Засчитан", color: "success" }, ABORTED: { label: "Прерван", color: "warning" }, CANCELLED: { label: "Отменён", color: "muted" },
};

export default function TournamentDetailPage() {
  return <Suspense fallback={<p>Загрузка турнира…</p>}><TournamentDetail /></Suspense>;
}

function TournamentDetail() {
  const id = useParams<{ id: string }>().id;
  const showHistory = useSearchParams().get("tab") === "history";
  const { user } = useAuth();
  const owner = user?.role === "ADMIN";
  const canEdit = owner || user?.role === "MANAGER";
  const [data, setData] = useState<Detail | null>(null);
  const [error, setError] = useState("");
  const [editor, setEditor] = useState<"edit" | "team" | "match" | null>(null);
  const [teamId, setTeamId] = useState("");
  const [matchId, setMatchId] = useState("");
  const load = useCallback(async (signal?: AbortSignal) => {
    try { const { data: row } = await api.get<Detail>(`/tournaments/${id}`, { signal }); setData(row); setError(""); }
    catch (err) { if (!signal?.aborted) setError(readApiUserError(err, "Не удалось загрузить турнир")); }
  }, [id]);
  useEffect(() => {
    const request = new AbortController();
    setData(null);
    void load(request.signal);
    const timer = window.setInterval(() => void load(request.signal), 4000);
    return () => { request.abort(); window.clearInterval(timer); };
  }, [load]);
  if (!data || data.id !== id) return <p role={error ? "alert" : "status"}>{error || "Загрузка турнира…"}</p>;
  const rooms = data.rooms ?? [];
  const matches = data.matches ?? [];
  const rows: Standing[] = data.teams.map((team) => {
    const byRoom = new Map(matches.filter((match) => match.teamId === team.id && match.status === "COUNTED" && match.attempt === team.attempt).map((match) => [match.roomId, match]));
    const total = byRoom.size ? [...byRoom.values()].reduce((sum, match) => sum + (match.score ?? 0), 0) :
      team.attempt === 1 ? data.results.filter((result) => result.teamId === team.id).reduce((sum, result) => sum + result.score, 0) : 0;
    return { team, byRoom, total, played: byRoom.size, rank: 0 };
  }).sort((a, b) => Number(a.team.disqualified) - Number(b.team.disqualified) || b.total - a.total || a.team.name.localeCompare(b.team.name));
  rows.forEach((row, index) => { row.rank = index && rows[index - 1].total === row.total ? rows[index - 1].rank : index + 1; });
  const selected = rows.find((row) => row.team.id === teamId);
  const match = matches.find((row) => row.id === matchId);
  const canMatch = data.status === "ACTIVE" && rooms.length > 0;
  const readyTeam = (row: Standing) => !row.team.disqualified && row.team.members.length === 4 && row.played < rooms.length && !matches.some((match) => match.teamId === row.team.id && playing(match));
  const leader = rows.find((row) => !row.team.disqualified && (row.played || row.total));
  const days = Math.max(0, Math.ceil((new Date(data.dateEnd).getTime() - Date.now()) / 86400000));

  return <CrmSection title={data.name} subtitle={`События › Турниры · ${eventDate(data.dateStart)} – ${eventDate(data.dateEnd)} · команды по 4 игрока`} tabs={[
    { href: `/tournaments/${id}`, label: "Таблица", match: !showHistory }, { href: `/tournaments/${id}?tab=history`, label: "История сеансов", match: showHistory },
  ]}>
    <CrmSectionActions>
      <Link className="crm-cash-outline" href="/tournaments">К турнирам</Link>
      {canEdit && <button type="button" className="crm-cash-outline" onClick={() => setEditor("edit")}>Изменить</button>}
      {canMatch && <button type="button" className="crm-room-action" onClick={() => { setTeamId(""); setEditor("match"); }}><Plus size={16} />Новый матч</button>}
    </CrmSectionActions>
    {error && <p role="alert" className="text-danger">{error}</p>}
    <div><span className="crm-status" data-color={tournamentStatus[data.status].color}>{tournamentStatus[data.status].label}{data.status === "ACTIVE" ? data.stage === "final" ? " · финал" : " · идёт групповой этап" : ""}</span></div>
    {!showHistory && <>
      <div className="crm-stat-row"><CrmMetric label="Команд" value={`${rows.length} из ${data.maxTeams}`} />
        <CrmMetric label="Прошли все комнаты" value={rooms.length ? rows.filter((row) => !row.team.disqualified && row.played === rooms.length).length : "—"} />
        <CrmMetric label="Лидер" value={leader?.team.name ?? "—"} detail={leader && `${fmt.format(leader.total)} очков`} /><CrmMetric label="Дней до конца" value={days} detail={eventDate(data.dateEnd)} /></div>
      <div className="crm-section-split">
        <div className="crm-table-wrap">
          <header className="crm-section-panel-title px-4 py-2"><h2>Таблица мест</h2>{owner && ["ACTIVE", "UPCOMING"].includes(data.status) && <button type="button" className="crm-cash-outline" onClick={() => setEditor("team")}><Plus size={15} />Добавить команду</button>}</header>
          <table className="crm-data-table"><thead><tr><th>Место</th><th>Команда</th>{rooms.map((room) => <th key={room.id}>{room.name}</th>)}<th>Сумма</th><th>Прогресс</th><th /></tr></thead>
            <tbody>{rows.map((row) => <tr key={row.team.id} data-clickable="true">
              <td>{row.team.disqualified ? "—" : row.rank}</td><td><button type="button" className="crm-table-link" onClick={() => setTeamId(row.team.id)}>{row.team.name}</button><small>капитан {row.team.members.find((member) => member.isCaptain)?.user.nickname ?? "—"}</small></td>
              {rooms.map((room) => <td key={room.id}>{row.byRoom.has(room.id) ? fmt.format(row.byRoom.get(room.id)?.score ?? 0) : "—"}</td>)}
              <td className="font-semibold">{fmt.format(row.total)}</td>
              <td>{row.team.disqualified ? <span className="text-danger">Дисквалифицирована</span> : rooms.length > 0 && <div className="crm-match-progress"><progress className="crm-player-progress" max={rooms.length} value={row.played} aria-label={`Сыграно ${row.played} из ${rooms.length}`} /><small>{row.played} из {rooms.length}</small></div>}</td>
              <td><button className="crm-table-icon" type="button" onClick={() => setTeamId(row.team.id)} aria-label={`Открыть ${row.team.name}`}><ChevronRight size={18} /></button></td>
            </tr>)}</tbody>
          </table>
          <p className="crm-table-note">{rows.length ? "Сумма — очки засчитанных матчей. После прерывания комнату можно пройти заново." : "Команды ещё не зарегистрированы"}</p>
          {!rows.length && data.results.some((result) => result.user) && <p className="crm-table-note">Ранее записанные результаты · {data.results.filter((result) => result.user).map((result) => `${result.user?.nickname} — ${fmt.format(result.score)}`).join(" · ")}</p>}
        </div>
        <section className="crm-section-panel space-y-5">
          <header><h2>Правила</h2></header>
          {data.description && <p className="whitespace-pre-wrap">{data.description}</p>}
          <p>Команда — 4 игрока<small>С аккаунтами. Один игрок может состоять в одной команде турнира.</small></p>
          <p>Одна попытка на команду<small>Все комнаты нужно пройти в один день. Сбросить попытку может владелец.</small></p>
          <p>Матч — 10 минут<small>Прерванный матч можно переиграть. Очки идут в таблицу турнира.</small></p>
          <p>Замена игрока<small>Владелец может заменить игрока между комнатами.</small></p>
        </section>
      </div>
    </>}
    {(showHistory || matches.some(playing)) && <div className="crm-table-wrap"><table className="crm-data-table">
      <thead><tr>{["Время", "Команда", "Игроки", "Комната", "Очки", "Статус", ""].map((label) => <th key={label}>{label}</th>)}</tr></thead>
      <tbody>{(showHistory ? matches : matches.filter(playing)).map((row) => <tr key={row.id} data-clickable="true">
        <td>{time.format(new Date(row.startedAt ?? row.createdAt))}</td><td>{row.team.name}{row.team.attempt !== row.attempt && <small>Попытка {row.attempt}</small>}</td>
        <td>{row.roster.map((player) => player.nickname).join(" · ")}</td><td>{row.room.name}<small>{row.stage === "final" ? "Финал" : "Групповой этап"}</small></td>
        <td>{row.score != null ? fmt.format(row.score) : "—"}</td><td><span className="crm-status" data-color={matchStatus[row.status].color}>{matchStatus[row.status].label}</span></td>
        <td><button className="crm-table-icon" type="button" aria-label={`Матч ${row.team.name} · ${row.room.name}`} onClick={() => setMatchId(row.id)}><ChevronRight size={18} /></button></td>
      </tr>)}</tbody></table>{matches.length === 0 && <p className="crm-table-note">Матчей пока нет</p>}</div>}
    {editor === "edit" && <TournamentEditor row={data} locked={matches.length > 0} venueId={data.venueId} onClose={() => setEditor(null)} onSaved={() => { setEditor(null); void load(); }} />}
    {editor === "team" && <TeamEditor id={id} onClose={() => setEditor(null)} onSaved={() => { setEditor(null); void load(); }} />}
    {editor === "match" && <MatchEditor tournament={data} teams={rows.filter(readyTeam)} initialTeam={teamId} onClose={() => { setEditor(null); setTeamId(""); }} onSaved={(newId) => { setEditor(null); setTeamId(""); setMatchId(newId); void load(); }} />}
    {selected && !editor && <TeamDrawer tournament={data} row={selected} editable={owner && !matches.some((item) => item.teamId === selected.team.id && playing(item)) && !selected.team.disqualified} canMatch={canMatch && readyTeam(selected)} onMatch={() => setEditor("match")} onClose={() => setTeamId("")} onChanged={() => void load()} />}
    {match && !editor && <MatchDrawer match={match} onClose={() => setMatchId("")} onChanged={() => void load()} />}
  </CrmSection>;
}

function PlayerPicker({ label, excluded, onSelect }: { label: string; excluded: string[]; onSelect: (player: Player) => void }) {
  const [query, setQuery] = useState("");
  const [list, setList] = useState<Player[]>([]);
  useEffect(() => {
    const request = new AbortController();
    setList([]);
    if (query.trim().length < 2) return;
    const timer = setTimeout(() => {
      api.get<{ data?: Player[] } | Player[]>("/users/search", { params: { q: query.trim(), limit: 8 }, signal: request.signal })
        .then(({ data }) => setList(Array.isArray(data) ? data : data.data ?? [])).catch(() => {});
    }, 180);
    return () => { clearTimeout(timer); request.abort(); };
  }, [query]);
  return <div><CrmField label={label}><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Ник или телефон" /></CrmField>
    {list.filter((player) => !excluded.includes(player.id)).map((player) => <div className="crm-drawer-row" key={player.id}>
      <div>{player.nickname}<small>{player.phone}</small></div>
      <button type="button" className="crm-cash-outline" aria-label={`Выбрать ${player.nickname}`} onClick={() => { onSelect(player); setQuery(""); }}>Выбрать</button>
    </div>)}</div>;
}

function TeamEditor({ id, onClose, onSaved }: { id: string; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState("");
  const [players, setPlayers] = useState<Player[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (players.length !== 4) return;
    setBusy(true); setError("");
    try { await api.post(`/tournaments/${id}/teams`, { name, playerIds: players.map((player) => player.id) }); onSaved(); }
    catch (err) { setError(readApiUserError(err, "Не удалось создать команду")); }
    finally { setBusy(false); }
  }
  return <CrmDrawer title="Новая команда" onClose={onClose} footer={<button type="submit" form="team-editor" className="crm-cash-cta" disabled={busy || players.length !== 4 || !name.trim()}>Создать команду</button>}>
    <form id="team-editor" className="crm-drawer-stack" onSubmit={save}>
      <CrmField label="Название команды"><input required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} /></CrmField>
      <section><h3 className="crm-field-heading">Состав · {players.length} из 4</h3>
        {players.map((player, index) => <div className="crm-drawer-row" key={player.id}>
          <div>{player.nickname}{index === 0 && " · капитан"}<small>{player.phone}</small></div>
          <button type="button" className="crm-table-icon" aria-label={`Удалить ${player.nickname}`} onClick={() => setPlayers(players.filter(({ id: key }) => key !== player.id))}><Trash2 size={17} /></button>
        </div>)}
        {players.length < 4 && <PlayerPicker label={players.length ? "Добавить игрока" : "Капитан"} excluded={players.map((player) => player.id)} onSelect={(player) => setPlayers([...players, player])} />}
      </section>
      {error && <p role="alert" className="text-danger">{error}</p>}
    </form>
  </CrmDrawer>;
}

function TeamDrawer({ tournament, row, editable, canMatch, onMatch, onClose, onChanged }: { tournament: Detail; row: Standing; editable: boolean; canMatch: boolean; onMatch: () => void; onClose: () => void; onChanged: () => void }) {
  const [replace, setReplace] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { team } = row;
  async function action(name: string, body?: Record<string, string>) {
    setBusy(true); setError("");
    try { await api.post(`/tournaments/${tournament.id}/teams/${team.id}/${name}`, body); setReplace(""); onChanged(); }
    catch (err) { setError(readApiUserError(err, "Изменения не внесены")); }
    finally { setBusy(false); }
  }
  return <CrmDrawer title={team.name} onClose={onClose} footer={<>
    {editable && <button type="button" className="crm-cash-outline" disabled={busy} onClick={() => { if (window.confirm("Дисквалифицировать команду?")) void action("disqualify"); }}>Дисквалифицировать</button>}
    {canMatch && <button type="button" className="crm-cash-cta" onClick={onMatch}>Новый матч</button>}
  </>}>
    <div className="crm-drawer-stack">
      <span className="crm-status" data-color={team.disqualified ? "danger" : "success"}>{team.disqualified ? "Дисквалифицирована" : `${row.rank} место · ${fmt.format(row.total)} очков`}</span>
      <section><h3 className="crm-field-heading">Участники · {team.members.length} из 4</h3>
        {team.members.map(({ id, user, isCaptain }) => <CrmDetailRow key={id} value={editable && <button type="button" className="crm-cash-outline" disabled={busy} onClick={() => setReplace(user.id)}>Заменить</button>}>{user.nickname}{isCaptain && " · капитан"}<small>{user.phone}</small></CrmDetailRow>)}
        {replace && <PlayerPicker label="Новый участник" excluded={team.members.map(({ user }) => user.id)} onSelect={(user) => { if (!busy) void action("substitute", { outUserId: replace, inUserId: user.id }); }} />}
      </section>
      <section><h3 className="crm-field-heading">Очки по комнатам</h3>
        {tournament.rooms.map((room) => {
          const match = row.byRoom.get(room.id);
          return <CrmDetailRow key={room.id} value={<span className="crm-status" data-color={match ? "success" : "muted"}>{match ? "Засчитан" : "Осталась"}</span>}>{room.name}<small>{match ? `${fmt.format(match.score ?? 0)} очков` : "Ещё не играли"}</small></CrmDetailRow>;
        })}
      </section>
      <section><h3 className="crm-field-heading">Попытка</h3>
        <CrmDetailRow value={editable && <button type="button" className="crm-cash-outline" disabled={busy} onClick={() => { if (window.confirm("Сбросить очки текущей попытки?")) void action("reset-attempt"); }}>Сбросить попытку</button>}>
          {tournament.rooms.length && row.played >= tournament.rooms.length ? "Все комнаты пройдены" : "Попытка идёт"}
        </CrmDetailRow>
      </section>
      {error && <p role="alert" className="text-danger">{error}</p>}
    </div>
  </CrmDrawer>;
}

function MatchEditor({ tournament, teams, initialTeam, onClose, onSaved }: { tournament: Detail; teams: Standing[]; initialTeam: string; onClose: () => void; onSaved: (id: string) => void }) {
  const [teamId, setTeamId] = useState(teams.some((row) => row.team.id === initialTeam) ? initialTeam : teams[0]?.team.id ?? "");
  const [roomId, setRoomId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const team = teams.find((row) => row.team.id === teamId);
  const eligible = tournament.rooms.filter((room) => !team?.byRoom.has(room.id) && !tournament.matches.some((match) => match.roomId === room.id && playing(match)));
  const room = eligible.find((row) => row.id === roomId);
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!room || !team) return;
    setBusy(true); setError("");
    try { const { data } = await api.post<{ id: string }>(`/tournaments/${tournament.id}/matches`, { teamId, roomId }); onSaved(data.id); }
    catch (err) { setError(readApiUserError(err, "Матч не подготовлен")); }
    finally { setBusy(false); }
  }
  return <CrmDrawer title="Новый матч" onClose={onClose} footer={<button type="submit" form="match-prepare" className="crm-cash-cta" disabled={busy || !room || !team}>Подготовить</button>}>
    <form id="match-prepare" className="crm-drawer-stack" onSubmit={save}>
      <CrmField label="Команда"><select required value={teamId} onChange={(e) => { setTeamId(e.target.value); setRoomId(""); }}>
        {!teams.length && <option value="">Нет готовых команд</option>}{teams.map((row) => <option key={row.team.id} value={row.team.id}>{row.team.name}</option>)}
      </select></CrmField>
      <section><h3 className="crm-field-heading">Комната</h3>
        <CrmChips label="Комната" options={eligible.map((row) => ({ value: row.id, label: row.name }))} value={roomId} onChange={setRoomId} />
        {!eligible.length && <p className="text-text-secondary">Свободных комнат для этого матча нет</p>}
      </section>
      <section><h3 className="crm-field-heading">Этап</h3><p>{tournament.stage === "final" ? "Финал" : "Групповой"}</p>{room && <small>Набор комнаты · {room.key}_{tournament.stage}_v1</small>}</section>
      <section><h3 className="crm-field-heading">Состав</h3>{team?.team.members.map(({ user, isCaptain }) => <div key={user.id}>{user.nickname}{isCaptain && " · капитан"}<small className="block text-text-secondary">{user.phone}</small></div>)}</section>
      {error && <p role="alert" className="text-danger">{error}</p>}
    </form>
  </CrmDrawer>;
}

function MatchDrawer({ match, onClose, onChanged }: { match: Match; onClose: () => void; onChanged: () => void }) {
  const [pending, setPending] = useState<"start" | "stop" | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { setPending(null); }, [match.status, match.reason]);
  async function action(kind: "start" | "stop") {
    setPending(kind); setError("");
    try {
      if (kind === "start") await api.post(`/tournaments/matches/${match.id}/start`);
      else await api.delete(`/tournaments/matches/${match.id}`);
      onChanged();
    } catch (err) { setPending(null); setError(readApiUserError(err, "Команда не отправлена")); }
  }
  const status = matchStatus[match.status];
  return <CrmDrawer title={`${match.team.name} · ${match.room.name}`} onClose={onClose} footer={<>
    {playing(match) && <button type="button" className="crm-cash-outline" disabled={pending === "stop"} onClick={() => void action("stop")}>{match.status === "PLAYING" ? "Прервать" : "Отменить подготовку"}</button>}
    {match.status === "PREPARED" && <button type="button" className="crm-cash-cta" disabled={!!pending} onClick={() => void action("start")}>Начать матч</button>}
  </>}>
    <div className="crm-drawer-stack">
      <span className="crm-status" data-color={status.color}>{status.label}</span>
      {pending && <p role="status">Ждём подтверждения от комнаты…</p>}
      {match.status === "PREPARED" && <p className="text-text-secondary">Матч можно начать здесь или кнопкой «Начать» на моноблоке.</p>}
      {match.status === "PREPARING" && <p className="text-text-secondary">Комната получит состав и турнирный набор.</p>}
      <CrmDetailRow value={match.setId}>Турнирный набор</CrmDetailRow>
      {match.score != null && <CrmDetailRow value={fmt.format(match.score)}>Очки</CrmDetailRow>}
      {match.reason && match.reason !== "time" && <p role="status" className="text-text-secondary">{match.reason}</p>}
      {error && <p role="alert" className="text-danger">{error}</p>}
      <section><h3 className="crm-field-heading">Состав</h3>{match.roster.map((player) => <p key={player.player_id}>{player.nickname}</p>)}</section>
    </div>
  </CrmDrawer>;
}
