import React, { useEffect, useRef, useState } from 'react';
import {
  Play,
  UserPlus,
  RefreshCw,
  Flag,
  Users,
  Pause,
  Trash2,
  Edit3,
  Trophy,
  CheckCircle2,
  X,
} from 'lucide-react';
import { apiFetch } from '../api';
import { FullTournamentPayload, Match, Player } from '../types';
import { ScoreModal } from './ScoreModal';

interface TournamentViewProps {
  activeTournament: FullTournamentPayload | null;
  players: Player[];
  lastPlayerIds: number[];
  onRefresh: () => Promise<void>;
}

export const TournamentView: React.FC<TournamentViewProps> = ({
  activeTournament,
  players,
  lastPlayerIds,
  onRefresh,
}) => {
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const seededFromLastRef = useRef(false);

  const [guestNames, setGuestNames] = useState<string[]>([]);
  const [guestInput, setGuestInput] = useState('');
  const [newPlayerInput, setNewPlayerInput] = useState('');
  // Americano is now default!
  const [mode, setMode] = useState<'americano' | 'mexicano'>('americano');
  const [courts, setCourts] = useState<1 | 2>(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const [editingMatch, setEditingMatch] = useState<Match | null>(null);
  const [showRosterModal, setShowRosterModal] = useState(false);
  const [lateGuestInput, setLateGuestInput] = useState('');
  const [justFinished, setJustFinished] = useState<FullTournamentPayload | null>(null);

  // Pre-select players from the previous finished tournament once loaded
  useEffect(() => {
    if (!seededFromLastRef.current && lastPlayerIds.length > 0) {
      seededFromLastRef.current = true;
      setSelectedIds(lastPlayerIds);
    }
  }, [lastPlayerIds]);

  const togglePlayer = (id: number) => {
    seededFromLastRef.current = true;
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const addOneTimeGuest = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = guestInput.trim();
    if (trimmed.length < 2) return;
    setGuestNames((prev) => [...prev, trimmed]);
    setGuestInput('');
  };

  const quickCreateClubPlayer = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newPlayerInput.trim();
    if (name.length < 2) return;
    setError('');
    try {
      const res = await apiFetch<{ player: Player }>('/api/players', {
        method: 'POST',
        body: JSON.stringify({ name }),
      });
      setNewPlayerInput('');
      seededFromLastRef.current = true;
      await onRefresh();
      setSelectedIds((prev) => [...prev, res.player.id]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка');
    }
  };

  const startTournament = async () => {
    setError('');
    setBusy(true);
    try {
      await apiFetch('/api/tournaments', {
        method: 'POST',
        body: JSON.stringify({
          mode,
          courts,
          pointsPerGame: 24,
          playerIds: selectedIds,
          guestNames,
        }),
      });
      setGuestNames([]);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось начать турнир');
    } finally {
      setBusy(false);
    }
  };

  // --- Post-Tournament Podium Summary Screen ---
  if (!activeTournament && justFinished) {
    return (
      <div className="space-y-4">
        <div className="rounded-3xl bg-gradient-to-b from-emerald-50 via-white to-white border border-emerald-200 shadow-sm p-6 text-center">
          <div className="inline-flex p-3 rounded-2xl bg-emerald-100 text-emerald-700 mb-3">
            <Trophy className="w-8 h-8" />
          </div>
          <h2 className="text-2xl font-extrabold text-slate-900 mb-1">
            Турнир завершён!
          </h2>
          <p className="text-sm text-slate-500 mb-5">
            Результаты и комментарий отправлены в ваш Telegram-чат 🎙
          </p>

          <div className="space-y-2 text-left mb-6">
            {justFinished.standings.map((s) => {
              const medal =
                s.place === 1 ? '🥇' : s.place === 2 ? '🥈' : s.place === 3 ? '🥉' : `${s.place}.`;
              return (
                <div
                  key={s.participantId}
                  className="flex items-center justify-between rounded-2xl bg-slate-50 border border-slate-200 px-4 py-3"
                >
                  <div className="flex items-center gap-3">
                    <span className="text-lg font-bold w-7 text-center text-slate-700">
                      {medal}
                    </span>
                    <div>
                      <div className="font-bold text-slate-900">
                        {s.displayName}
                        {s.isGuest && (
                          <span className="ml-1.5 text-xs text-slate-500 font-normal">
                            (гость)
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500">
                        {s.wins}В / {s.draws}Н / {s.losses}П · мячи {s.pointsFor}:{s.pointsAgainst}
                      </div>
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-lg font-extrabold text-emerald-600 tabular-nums">
                      {s.avgPoints.toFixed(2)}
                    </div>
                    <div className="text-[11px] text-slate-400">ср. балл</div>
                  </div>
                </div>
              );
            })}
          </div>

          <button
            onClick={() => setJustFinished(null)}
            className="w-full py-3.5 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold shadow-sm"
          >
            Готово · Новый турнир
          </button>
        </div>
      </div>
    );
  }

  // --- SETUP SCREEN (No Active Tournament) ---
  if (!activeTournament) {
    const totalSelected = selectedIds.length + guestNames.length;

    return (
      <div className="space-y-5">
        <div className="rounded-3xl bg-white border border-slate-200 shadow-sm p-5">
          <h1 className="text-xl font-extrabold text-slate-900 mb-1">Новый турнир 🎾</h1>
          <p className="text-sm text-slate-500 mb-4">
            Выберите участников, формат и запускайте игры до 24 очков
          </p>

          {error && (
            <div className="mb-4 rounded-2xl bg-rose-50 border border-rose-200 px-4 py-3 text-sm text-rose-700">
              {error}
            </div>
          )}

          {/* Mode Selector (Americano first & pre-selected) */}
          <div className="mb-4">
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
              Формат турнира
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setMode('americano')}
                className={`p-3 rounded-2xl border text-left transition ${
                  mode === 'americano'
                    ? 'bg-emerald-50 border-emerald-500 text-slate-900 shadow-2xs'
                    : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                }`}
              >
                <div className="font-bold text-sm">Americano</div>
                <div className="text-xs text-slate-500 mt-0.5">
                  Каждый играет с каждым по очереди
                </div>
              </button>
              <button
                type="button"
                onClick={() => setMode('mexicano')}
                className={`p-3 rounded-2xl border text-left transition ${
                  mode === 'mexicano'
                    ? 'bg-emerald-50 border-emerald-500 text-slate-900 shadow-2xs'
                    : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                }`}
              >
                <div className="font-bold text-sm">Mexicano</div>
                <div className="text-xs text-slate-500 mt-0.5">
                  Пары по текущему месту (#1+#4 vs #2+#3)
                </div>
              </button>
            </div>
          </div>

          {/* Courts Selector */}
          <div className="mb-5">
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
              Количество кортов
            </label>
            <div className="grid grid-cols-2 gap-2">
              {[1, 2].map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setCourts(c as 1 | 2)}
                  className={`py-2.5 px-3 rounded-xl border font-semibold text-sm transition ${
                    courts === c
                      ? 'bg-emerald-50 border-emerald-500 text-emerald-700'
                      : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {c === 1 ? '1 корт (4 в игре)' : '2 корта (от 8 чел.)'}
                </button>
              ))}
            </div>
          </div>

          {/* Registered Players Chips */}
          <div className="mb-4">
            <div className="flex items-center justify-between mb-2">
              <label className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Игроки клуба ({selectedIds.length} выбрано)
              </label>
              {selectedIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedIds([])}
                  className="text-xs font-semibold text-slate-400 hover:text-slate-700"
                >
                  Сбросить
                </button>
              )}
            </div>

            {players.length === 0 ? (
              <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 text-sm text-slate-500 text-center">
                Пока нет профилей. Добавьте коллег чуть ниже!
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                {players.map((p) => {
                  const active = selectedIds.includes(p.id);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => togglePlayer(p.id)}
                      className={`flex items-center justify-between px-3.5 py-3 rounded-2xl border text-sm font-semibold transition active:scale-[0.98] ${
                        active
                          ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm shadow-emerald-600/20'
                          : 'bg-slate-50 border-slate-200 text-slate-800 hover:bg-slate-100'
                      }`}
                    >
                      <span className="truncate">{p.name}</span>
                      {active && <CheckCircle2 className="w-4 h-4 shrink-0 ml-1.5" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Quick-add permanent player */}
          <form onSubmit={quickCreateClubPlayer} className="flex gap-2 mb-4">
            <input
              type="text"
              value={newPlayerInput}
              onChange={(e) => setNewPlayerInput(e.target.value)}
              placeholder="+ Новый постоянный игрок в базу..."
              className="flex-1 rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-base text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-emerald-500"
            />
            <button
              type="submit"
              className="px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-sm font-semibold text-slate-800 shrink-0"
            >
              Создать
            </button>
          </form>

          {/* One-time tournament guests */}
          <div className="pt-3 border-t border-slate-200">
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
              Гости только на сегодня (не идут в общий рейтинг)
            </label>
            <form onSubmit={addOneTimeGuest} className="flex gap-2 mb-2">
              <input
                type="text"
                value={guestInput}
                onChange={(e) => setGuestInput(e.target.value)}
                placeholder="Имя гостя на 1 турнир..."
                className="flex-1 rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-base text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-emerald-500"
              />
              <button
                type="submit"
                className="px-3.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-sm font-semibold text-slate-800 flex items-center gap-1 shrink-0"
              >
                <UserPlus className="w-4 h-4" />
                Гость
              </button>
            </form>

            {guestNames.length > 0 && (
              <div className="flex flex-wrap gap-2 mt-2">
                {guestNames.map((g, idx) => (
                  <span
                    key={idx}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-xs font-semibold"
                  >
                    {g} (гость)
                    <button
                      type="button"
                      onClick={() =>
                        setGuestNames((prev) => prev.filter((_, i) => i !== idx))
                      }
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        <button
          type="button"
          disabled={totalSelected < 4 || busy}
          onClick={startTournament}
          className="w-full py-4 rounded-2xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-200 disabled:text-slate-400 text-white font-extrabold text-base flex items-center justify-center gap-2 shadow-md shadow-emerald-600/20 transition"
        >
          <Play className="w-5 h-5 fill-current" />
          {totalSelected < 4
            ? `Выберите минимум 4 игроков (сейчас ${totalSelected})`
            : `Начать турнир (${totalSelected} уч.)`}
        </button>
      </div>
    );
  }

  // --- ACTIVE TOURNAMENT VIEW ---
  const { tournament, participants, matches, standings } = activeTournament;
  const nameById = new Map<number, string>();
  participants.forEach((p) => nameById.set(p.id, p.display_name));

  const pendingMatches = matches
    .filter((m) => m.completed === 0)
    .sort((a, b) => a.court_number - b.court_number);
  const completedMatches = matches.filter((m) => m.completed === 1);

  const playingNowIds = new Set<number>();
  pendingMatches.forEach((m) => {
    playingNowIds.add(m.team1_p1);
    playingNowIds.add(m.team1_p2);
    playingNowIds.add(m.team2_p1);
    playingNowIds.add(m.team2_p2);
  });
  const restingParticipants = participants.filter(
    (p) => p.status === 'active' && !playingNowIds.has(p.id)
  );

  const saveScore = async (matchId: number, score1: number, score2: number) => {
    await apiFetch(`/api/tournaments/${tournament.id}/matches/${matchId}/score`, {
      method: 'POST',
      body: JSON.stringify({ score1, score2 }),
    });
    await onRefresh();
  };

  const reshuffleRound = async () => {
    await apiFetch(`/api/tournaments/${tournament.id}/reshuffle`, { method: 'POST' });
    await onRefresh();
  };

  const toggleCourtsLive = async () => {
    const nextCourts = tournament.courts === 1 ? 2 : 1;
    await apiFetch(`/api/tournaments/${tournament.id}/settings`, {
      method: 'PATCH',
      body: JSON.stringify({ courts: nextCourts }),
    });
    await onRefresh();
  };

  const finishTournament = async () => {
    if (completedMatches.length === 0) {
      if (window.confirm('Не сыграно ни одной игры. Отменить и удалить этот турнир?')) {
        await apiFetch(`/api/tournaments/${tournament.id}/cancel`, { method: 'POST' });
        await onRefresh();
      }
      return;
    }
    if (
      !window.confirm(
        `Завершить турнир (${completedMatches.length} игр) и отправить результаты в Telegram?`
      )
    ) {
      return;
    }
    setBusy(true);
    try {
      const res = await apiFetch<{ finishedTournament: FullTournamentPayload }>(
        `/api/tournaments/${tournament.id}/finish`,
        { method: 'POST' }
      );
      // Pre-select this tournament's registered players for next time!
      const nextDefaultIds = res.finishedTournament.participants
        .filter((p) => p.player_id !== null && p.status !== 'removed')
        .map((p) => p.player_id as number);
      seededFromLastRef.current = true;
      setSelectedIds(nextDefaultIds);

      setJustFinished(res.finishedTournament);
      await onRefresh();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Ошибка завершения');
    } finally {
      setBusy(false);
    }
  };

  const addLatePlayer = async (playerId?: number, guestName?: string) => {
    await apiFetch(`/api/tournaments/${tournament.id}/participants`, {
      method: 'POST',
      body: JSON.stringify({ playerId, guestName }),
    });
    setLateGuestInput('');
    await onRefresh();
  };

  const setParticipantStatus = async (
    participantId: number,
    status: 'active' | 'paused' | 'removed'
  ) => {
    await apiFetch(
      `/api/tournaments/${tournament.id}/participants/${participantId}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }
    );
    await onRefresh();
  };

  const nonParticipatingClubPlayers = players.filter(
    (pl) => !participants.some((part) => part.player_id === pl.id && part.status === 'active')
  );

  return (
    <div className="space-y-4">
      {/* Top Tournament Control Header */}
      <div className="rounded-3xl bg-white border border-slate-200 shadow-sm p-4">
        <div className="flex items-center justify-between gap-2 mb-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-bold uppercase">
                {tournament.mode === 'mexicano' ? 'Mexicano' : 'Americano'}
              </span>
              <button
                type="button"
                onClick={toggleCourtsLive}
                className="px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700 text-xs font-medium hover:bg-slate-200"
              >
                {tournament.courts} {tournament.courts === 1 ? 'корт' : 'корта'} ↻
              </button>
            </div>
            <div className="text-xs text-slate-500 mt-1">
              Игра до {tournament.points_per_game} очков · Сыграно: {completedMatches.length}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowRosterModal(true)}
              className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-semibold text-slate-800 flex items-center gap-1.5"
            >
              <Users className="w-4 h-4 text-emerald-600" />
              Состав ({participants.filter((p) => p.status === 'active').length})
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={finishTournament}
              className="px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-xs font-bold text-rose-700 flex items-center gap-1.5"
            >
              <Flag className="w-3.5 h-3.5" />
              Завершить
            </button>
          </div>
        </div>

        {/* Current Active Match(es) on Court */}
        {pendingMatches.length === 0 ? (
          <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 text-center text-sm text-amber-800">
            Активных игроков меньше 4. Откройте «Состав», чтобы вернуть или добавить игроков, либо завершите турнир.
          </div>
        ) : (
          <div className="space-y-3">
            {pendingMatches.map((m) => {
              const t1 = `${nameById.get(m.team1_p1)} / ${nameById.get(m.team1_p2)}`;
              const t2 = `${nameById.get(m.team2_p1)} / ${nameById.get(m.team2_p2)}`;
              return (
                <div
                  key={m.id}
                  className="rounded-2xl bg-emerald-50/40 border border-emerald-200 p-4"
                >
                  <div className="flex items-center justify-between text-xs text-slate-500 mb-3">
                    <span className="font-bold text-emerald-700">
                      Раунд {m.round_number} · Корт {m.court_number}
                    </span>
                    <button
                      type="button"
                      onClick={reshuffleRound}
                      className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-900"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Перемешать
                    </button>
                  </div>

                  <div className="grid grid-cols-11 items-center gap-2 text-center my-2">
                    <div className="col-span-5">
                      <div className="text-base font-extrabold text-slate-900 leading-snug">
                        {nameById.get(m.team1_p1)}
                      </div>
                      <div className="text-base font-extrabold text-slate-900 leading-snug">
                        {nameById.get(m.team1_p2)}
                      </div>
                    </div>
                    <div className="col-span-1 text-xs font-black uppercase text-slate-400">
                      VS
                    </div>
                    <div className="col-span-5">
                      <div className="text-base font-extrabold text-slate-900 leading-snug">
                        {nameById.get(m.team2_p1)}
                      </div>
                      <div className="text-base font-extrabold text-slate-900 leading-snug">
                        {nameById.get(m.team2_p2)}
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setEditingMatch(m)}
                    className="mt-3 w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-sm shadow-sm active:scale-[0.99] transition"
                  >
                    Записать счёт ({t1.split(' / ')[0]}... vs {t2.split(' / ')[0]}...)
                  </button>
                </div>
              );
            })}

            {restingParticipants.length > 0 && (
              <div className="px-3.5 py-2 rounded-xl bg-amber-50 border border-amber-200/80 text-xs text-amber-900 flex items-center justify-between">
                <span>Отдыхают в этом раунде:</span>
                <span className="font-bold">
                  {restingParticipants.map((p) => p.display_name).join(', ')}
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Live Inside-Tournament Standings (Clean Мячи X:Y instead of confusing negative diff) */}
      <div className="rounded-3xl bg-white border border-slate-200 shadow-sm p-4">
        <h2 className="text-sm font-bold text-slate-700 mb-3">
          Таблица текущего турнира
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-xs text-slate-400 border-b border-slate-200">
                <th className="py-2 text-left font-semibold w-6">#</th>
                <th className="py-2 text-left font-semibold">Игрок</th>
                <th className="py-2 text-center font-semibold">В/Н/П</th>
                <th className="py-2 text-center font-semibold">Мячи</th>
                <th className="py-2 text-right font-semibold">Ср. балл</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {standings.map((s) => (
                <tr key={s.participantId} className="hover:bg-slate-50">
                  <td className="py-2.5 font-bold text-slate-400">{s.place}</td>
                  <td className="py-2.5 font-semibold text-slate-900 pr-2">
                    {s.displayName}
                    {s.isGuest && (
                      <span className="ml-1 text-[11px] text-amber-600 font-normal">
                        (гость)
                      </span>
                    )}
                    {s.status === 'paused' && (
                      <span className="ml-1 text-[11px] text-slate-400 font-normal">
                        (пауза)
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 text-center text-slate-600 tabular-nums text-xs">
                    {s.wins}/{s.draws}/{s.losses}
                  </td>
                  <td className="py-2.5 text-center text-slate-500 tabular-nums text-xs">
                    {s.pointsFor}:{s.pointsAgainst}
                  </td>
                  <td className="py-2.5 text-right font-extrabold text-emerald-600 tabular-nums">
                    {s.avgPoints.toFixed(2)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Completed Matches History */}
      {completedMatches.length > 0 && (
        <div className="rounded-3xl bg-white border border-slate-200 shadow-sm p-4 space-y-2.5">
          <h2 className="text-sm font-bold text-slate-700 mb-1">
            Сыгранные матчи ({completedMatches.length})
          </h2>
          {completedMatches.map((m, idx) => {
            const gameNum = completedMatches.length - idx;
            const s1 = m.score1 ?? 0;
            const s2 = m.score2 ?? 0;
            return (
              <div
                key={m.id}
                className="rounded-2xl bg-slate-50 border border-slate-200/80 p-3.5"
              >
                <div className="flex items-center justify-between text-xs text-slate-400 mb-1.5">
                  <span>
                    Игра {gameNum} (Раунд {m.round_number}
                    {tournament.courts === 2 ? ` · Корт ${m.court_number}` : ''})
                  </span>
                  <button
                    type="button"
                    onClick={() => setEditingMatch(m)}
                    className="inline-flex items-center gap-1 text-sky-600 hover:text-sky-700 font-semibold"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    Изменить
                  </button>
                </div>
                <div className="flex items-center justify-between gap-2 text-sm">
                  <span
                    className={`font-semibold flex-1 ${
                      s1 > s2 ? 'text-slate-900' : 'text-slate-500'
                    }`}
                  >
                    {nameById.get(m.team1_p1)} / {nameById.get(m.team1_p2)}
                  </span>
                  <span className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 font-extrabold tabular-nums text-slate-900">
                    {s1} : {s2}
                  </span>
                  <span
                    className={`font-semibold flex-1 text-right ${
                      s2 > s1 ? 'text-slate-900' : 'text-slate-500'
                    }`}
                  >
                    {nameById.get(m.team2_p1)} / {nameById.get(m.team2_p2)}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {editingMatch && (
        <ScoreModal
          title={
            editingMatch.completed
              ? `Изменить счёт (Раунд ${editingMatch.round_number})`
              : `Счёт матча · Раунд ${editingMatch.round_number}`
          }
          team1Label={`${nameById.get(editingMatch.team1_p1)} / ${nameById.get(
            editingMatch.team1_p2
          )}`}
          team2Label={`${nameById.get(editingMatch.team2_p1)} / ${nameById.get(
            editingMatch.team2_p2
          )}`}
          targetPoints={tournament.points_per_game}
          initialScore1={editingMatch.score1}
          initialScore2={editingMatch.score2}
          onClose={() => setEditingMatch(null)}
          onSave={(s1, s2) => saveScore(editingMatch.id, s1, s2)}
        />
      )}

      {/* Mid-Tournament Roster Modal */}
      {showRosterModal && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/45 p-0 sm:p-4">
          <div className="w-full max-w-md max-h-[88vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white border-t sm:border border-slate-200 p-5 pb-safe shadow-2xl">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-bold text-slate-900">Управление составом</h3>
              <button
                onClick={() => setShowRosterModal(false)}
                className="p-2 rounded-full bg-slate-100 text-slate-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2 mb-5">
              {participants
                .filter((p) => p.status !== 'removed')
                .map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between rounded-2xl bg-slate-50 border border-slate-200 px-3.5 py-2.5"
                  >
                    <div>
                      <span className="font-semibold text-sm text-slate-900">
                        {p.display_name}
                      </span>
                      {p.is_guest === 1 && (
                        <span className="ml-1.5 text-xs text-amber-600">(гость)</span>
                      )}
                      {p.status === 'paused' && (
                        <span className="ml-1.5 text-xs text-slate-400">· на паузе</span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      {p.status === 'active' ? (
                        <button
                          type="button"
                          onClick={() => setParticipantStatus(p.id, 'paused')}
                          className="px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-xs font-semibold text-amber-800 flex items-center gap-1"
                        >
                          <Pause className="w-3.5 h-3.5" />
                          Пауза
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setParticipantStatus(p.id, 'active')}
                          className="px-2.5 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-700 flex items-center gap-1"
                        >
                          <Play className="w-3.5 h-3.5" />
                          Вернуть
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          if (window.confirm(`Убрать ${p.display_name} из турнира?`)) {
                            setParticipantStatus(p.id, 'removed');
                          }
                        }}
                        className="p-1.5 rounded-lg bg-rose-50 text-rose-600"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
            </div>

            {nonParticipatingClubPlayers.length > 0 && (
              <div className="mb-4">
                <div className="text-xs font-semibold uppercase text-slate-500 mb-2">
                  Добавить опоздавшего из клуба:
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {nonParticipatingClubPlayers.map((pl) => (
                    <button
                      key={pl.id}
                      type="button"
                      onClick={() => addLatePlayer(pl.id)}
                      className="px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-xs font-semibold text-emerald-700"
                    >
                      + {pl.name}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (lateGuestInput.trim().length >= 2) {
                  addLatePlayer(undefined, lateGuestInput.trim());
                }
              }}
              className="flex gap-2 pt-3 border-t border-slate-200"
            >
              <input
                type="text"
                value={lateGuestInput}
                onChange={(e) => setLateGuestInput(e.target.value)}
                placeholder="Или имя опоздавшего гостя..."
                className="flex-1 rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-base text-slate-900"
              />
              <button
                type="submit"
                className="px-3.5 rounded-xl bg-emerald-600 text-white font-bold text-xs"
              >
                + Гость
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
