import React, { useState } from 'react';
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
  onRefresh: () => Promise<void>;
}

export const TournamentView: React.FC<TournamentViewProps> = ({
  activeTournament,
  players,
  onRefresh,
}) => {
  // --- Setup state when no tournament is active ---
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [guestNames, setGuestNames] = useState<string[]>([]);
  const [guestInput, setGuestInput] = useState('');
  const [newPlayerInput, setNewPlayerInput] = useState('');
  const [mode, setMode] = useState<'americano' | 'mexicano'>('mexicano');
  const [courts, setCourts] = useState<1 | 2>(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // --- Active tournament modals ---
  const [editingMatch, setEditingMatch] = useState<Match | null>(null);
  const [showRosterModal, setShowRosterModal] = useState(false);
  const [lateGuestInput, setLateGuestInput] = useState('');
  const [justFinished, setJustFinished] = useState<FullTournamentPayload | null>(null);

  const togglePlayer = (id: number) => {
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
        <div className="rounded-3xl bg-gradient-to-b from-emerald-500/20 via-slate-900 to-slate-900 border border-emerald-500/30 p-6 text-center">
          <div className="inline-flex p-3 rounded-2xl bg-emerald-500/20 text-emerald-400 mb-3">
            <Trophy className="w-8 h-8" />
          </div>
          <h2 className="text-2xl font-extrabold text-white mb-1">Турнир завершён!</h2>
          <p className="text-sm text-slate-400 mb-5">
            Результаты и комментарий отправлены в ваш Telegram-чат 🎙
          </p>

          <div className="space-y-2 text-left mb-6">
            {justFinished.standings.map((s) => {
              const medal =
                s.place === 1 ? '🥇' : s.place === 2 ? '🥈' : s.place === 3 ? '🥉' : `${s.place}.`;
              const diff = s.pointDiff > 0 ? `+${s.pointDiff}` : `${s.pointDiff}`;
              return (
                <div
                  key={s.participantId}
                  className="flex items-center justify-between rounded-2xl bg-slate-950/80 border border-slate-800 px-4 py-3"
                >
                  <div className="flex items-center gap-3">
                    <span className="text-lg font-bold w-7 text-center">{medal}</span>
                    <div>
                      <div className="font-bold text-white">
                        {s.displayName}
                        {s.isGuest && (
                          <span className="ml-1.5 text-xs text-slate-400 font-normal">
                            (гость)
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-400">
                        {s.wins}В / {s.draws}Н / {s.losses}П · разн. {diff}
                      </div>
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-lg font-extrabold text-emerald-400 tabular-nums">
                      {s.avgPoints.toFixed(2)}
                    </div>
                    <div className="text-[11px] text-slate-500">ср. балл</div>
                  </div>
                </div>
              );
            })}
          </div>

          <button
            onClick={() => setJustFinished(null)}
            className="w-full py-3.5 rounded-2xl bg-emerald-500 text-slate-950 font-bold"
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
        <div className="rounded-3xl bg-slate-900 border border-slate-800 p-5">
          <h1 className="text-xl font-extrabold text-white mb-1">Новый турнир 🎾</h1>
          <p className="text-sm text-slate-400 mb-4">
            Выберите участников, формат и запускайте игры до 24 очков
          </p>

          {error && (
            <div className="mb-4 rounded-2xl bg-rose-500/15 border border-rose-500/30 px-4 py-3 text-sm text-rose-300">
              {error}
            </div>
          )}

          {/* Mode Selector */}
          <div className="mb-4">
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
              Формат турнира
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setMode('mexicano')}
                className={`p-3 rounded-2xl border text-left transition ${
                  mode === 'mexicano'
                    ? 'bg-emerald-500/15 border-emerald-500 text-white'
                    : 'bg-slate-950 border-slate-800 text-slate-400'
                }`}
              >
                <div className="font-bold text-sm">Mexicano</div>
                <div className="text-xs text-slate-400 mt-0.5">
                  Пары по текущему месту (#1+#4 vs #2+#3)
                </div>
              </button>
              <button
                type="button"
                onClick={() => setMode('americano')}
                className={`p-3 rounded-2xl border text-left transition ${
                  mode === 'americano'
                    ? 'bg-emerald-500/15 border-emerald-500 text-white'
                    : 'bg-slate-950 border-slate-800 text-slate-400'
                }`}
              >
                <div className="font-bold text-sm">Americano</div>
                <div className="text-xs text-slate-400 mt-0.5">
                  Каждый играет с каждым по очереди
                </div>
              </button>
            </div>
          </div>

          {/* Courts Selector */}
          <div className="mb-5">
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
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
                      ? 'bg-emerald-500/15 border-emerald-500 text-emerald-300'
                      : 'bg-slate-950 border-slate-800 text-slate-400'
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
              <label className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Игроки клуба ({selectedIds.length} выбрано)
              </label>
            </div>

            {players.length === 0 ? (
              <div className="rounded-2xl bg-slate-950 border border-slate-800 p-4 text-sm text-slate-400 text-center">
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
                          ? 'bg-emerald-500 text-slate-950 border-emerald-400 shadow-md shadow-emerald-500/20'
                          : 'bg-slate-950 border-slate-800 text-slate-200 hover:border-slate-700'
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

          {/* Quick-add permanent player right from setup */}
          <form onSubmit={quickCreateClubPlayer} className="flex gap-2 mb-4">
            <input
              type="text"
              value={newPlayerInput}
              onChange={(e) => setNewPlayerInput(e.target.value)}
              placeholder="+ Новый постоянный игрок в базу..."
              className="flex-1 rounded-xl bg-slate-950 border border-slate-800 px-3.5 py-2.5 text-base text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
            />
            <button
              type="submit"
              className="px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-sm font-semibold text-white shrink-0"
            >
              Создать
            </button>
          </form>

          {/* One-time tournament guests (NOT saved to permanent club DB) */}
          <div className="pt-3 border-t border-slate-800/80">
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
              Гости только на сегодня (не идут в общий рейтинг)
            </label>
            <form onSubmit={addOneTimeGuest} className="flex gap-2 mb-2">
              <input
                type="text"
                value={guestInput}
                onChange={(e) => setGuestInput(e.target.value)}
                placeholder="Имя гостя на 1 турнир..."
                className="flex-1 rounded-xl bg-slate-950 border border-slate-800 px-3.5 py-2.5 text-base text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
              />
              <button
                type="submit"
                className="px-3.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-sm font-semibold text-slate-200 flex items-center gap-1 shrink-0"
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
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-300 text-xs font-semibold"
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
          className="w-full py-4 rounded-2xl bg-emerald-500 hover:bg-emerald-400 disabled:bg-slate-800 disabled:text-slate-500 text-slate-950 font-extrabold text-base flex items-center justify-center gap-2 shadow-lg shadow-emerald-500/20 transition"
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

  // Determine who sits out in the current pending round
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
      <div className="rounded-3xl bg-slate-900 border border-slate-800 p-4">
        <div className="flex items-center justify-between gap-2 mb-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 text-xs font-bold uppercase">
                {tournament.mode === 'mexicano' ? 'Mexicano' : 'Americano'}
              </span>
              <button
                type="button"
                onClick={toggleCourtsLive}
                className="px-2.5 py-0.5 rounded-full bg-slate-800 text-slate-300 text-xs font-medium hover:bg-slate-700"
              >
                {tournament.courts} {tournament.courts === 1 ? 'корт' : 'корта'} ↻
              </button>
            </div>
            <div className="text-xs text-slate-400 mt-1">
              Игра до {tournament.points_per_game} очков · Сыграно: {completedMatches.length}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowRosterModal(true)}
              className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 flex items-center gap-1.5"
            >
              <Users className="w-4 h-4 text-emerald-400" />
              Состав ({participants.filter((p) => p.status === 'active').length})
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={finishTournament}
              className="px-3 py-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/30 text-xs font-bold text-rose-300 flex items-center gap-1.5"
            >
              <Flag className="w-3.5 h-3.5" />
              Завершить
            </button>
          </div>
        </div>

        {/* Current Active Match(es) on Court */}
        {pendingMatches.length === 0 ? (
          <div className="rounded-2xl bg-amber-500/10 border border-amber-500/30 p-4 text-center text-sm text-amber-200">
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
                  className="rounded-2xl bg-slate-950 border border-emerald-500/40 p-4 shadow-lg shadow-emerald-500/5"
                >
                  <div className="flex items-center justify-between text-xs text-slate-400 mb-3">
                    <span className="font-semibold text-emerald-400">
                      Раунд {m.round_number} · Корт {m.court_number}
                    </span>
                    <button
                      type="button"
                      onClick={reshuffleRound}
                      className="inline-flex items-center gap-1 text-slate-400 hover:text-white"
                      title="Пересобрать пары раунда"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Перемешать
                    </button>
                  </div>

                  <div className="grid grid-cols-11 items-center gap-2 text-center my-2">
                    <div className="col-span-5">
                      <div className="text-base font-extrabold text-white leading-snug">
                        {nameById.get(m.team1_p1)}
                      </div>
                      <div className="text-base font-extrabold text-white leading-snug">
                        {nameById.get(m.team1_p2)}
                      </div>
                    </div>
                    <div className="col-span-1 text-xs font-black uppercase text-slate-500">
                      VS
                    </div>
                    <div className="col-span-5">
                      <div className="text-base font-extrabold text-white leading-snug">
                        {nameById.get(m.team2_p1)}
                      </div>
                      <div className="text-base font-extrabold text-white leading-snug">
                        {nameById.get(m.team2_p2)}
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setEditingMatch(m)}
                    className="mt-3 w-full py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-sm active:scale-[0.99] transition"
                  >
                    Записать счёт ({t1.split(' / ')[0]}... vs {t2.split(' / ')[0]}...)
                  </button>
                </div>
              );
            })}

            {restingParticipants.length > 0 && (
              <div className="px-3 py-2 rounded-xl bg-slate-950/70 border border-slate-800/80 text-xs text-slate-400 flex items-center justify-between">
                <span>Отдыхают в этом раунде:</span>
                <span className="font-semibold text-amber-300">
                  {restingParticipants.map((p) => p.display_name).join(', ')}
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Live Inside-Tournament Standings (Strictly NO Global Ratings!) */}
      <div className="rounded-3xl bg-slate-900 border border-slate-800 p-4">
        <h2 className="text-sm font-bold text-slate-300 mb-3">
          Таблица текущего турнира
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-xs text-slate-500 border-b border-slate-800">
                <th className="py-2 text-left font-medium w-6">#</th>
                <th className="py-2 text-left font-medium">Игрок</th>
                <th className="py-2 text-center font-medium">В/Н/П</th>
                <th className="py-2 text-center font-medium">Заб/Проп/+-</th>
                <th className="py-2 text-right font-medium">Ср. балл</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {standings.map((s) => {
                const diffStr = s.pointDiff > 0 ? `+${s.pointDiff}` : `${s.pointDiff}`;
                return (
                  <tr key={s.participantId} className="hover:bg-slate-800/30">
                    <td className="py-2.5 font-bold text-slate-400">{s.place}</td>
                    <td className="py-2.5 font-semibold text-white pr-2">
                      {s.displayName}
                      {s.isGuest && (
                        <span className="ml-1 text-[11px] text-amber-400 font-normal">
                          (гость)
                        </span>
                      )}
                      {s.status === 'paused' && (
                        <span className="ml-1 text-[11px] text-slate-400 font-normal">
                          (пауза)
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 text-center text-slate-300 tabular-nums text-xs">
                      {s.wins}/{s.draws}/{s.losses}
                    </td>
                    <td className="py-2.5 text-center text-slate-400 tabular-nums text-xs">
                      {s.pointsFor}/{s.pointsAgainst}/
                      <span
                        className={
                          s.pointDiff > 0
                            ? 'text-emerald-400 font-semibold'
                            : s.pointDiff < 0
                            ? 'text-slate-300'
                            : ''
                        }
                      >
                        {diffStr}
                      </span>
                    </td>
                    <td className="py-2.5 text-right font-extrabold text-emerald-400 tabular-nums">
                      {s.avgPoints.toFixed(2)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Completed Matches History (Editable) */}
      {completedMatches.length > 0 && (
        <div className="rounded-3xl bg-slate-900 border border-slate-800 p-4 space-y-2.5">
          <h2 className="text-sm font-bold text-slate-300 mb-1">
            Сыгранные матчи ({completedMatches.length})
          </h2>
          {completedMatches.map((m, idx) => {
            const gameNum = completedMatches.length - idx;
            const s1 = m.score1 ?? 0;
            const s2 = m.score2 ?? 0;
            return (
              <div
                key={m.id}
                className="rounded-2xl bg-slate-950 border border-slate-800/90 p-3.5"
              >
                <div className="flex items-center justify-between text-xs text-slate-500 mb-1.5">
                  <span>
                    Игра {gameNum} (Раунд {m.round_number}
                    {tournament.courts === 2 ? ` · Корт ${m.court_number}` : ''})
                  </span>
                  <button
                    type="button"
                    onClick={() => setEditingMatch(m)}
                    className="inline-flex items-center gap-1 text-sky-400 hover:text-sky-300 font-semibold"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    Изменить
                  </button>
                </div>
                <div className="flex items-center justify-between gap-2 text-sm">
                  <span
                    className={`font-semibold flex-1 ${
                      s1 > s2 ? 'text-white' : 'text-slate-400'
                    }`}
                  >
                    {nameById.get(m.team1_p1)} / {nameById.get(m.team1_p2)}
                  </span>
                  <span className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-800 font-extrabold tabular-nums text-white">
                    {s1} : {s2}
                  </span>
                  <span
                    className={`font-semibold flex-1 text-right ${
                      s2 > s1 ? 'text-white' : 'text-slate-400'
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

      {/* Score Entry / Edit Modal */}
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

      {/* Mid-Tournament Roster Management Modal (Latecomers, Pause, Remove) */}
      {showRosterModal && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 p-0 sm:p-4">
          <div className="w-full max-w-md max-h-[88vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-slate-900 border-t sm:border border-slate-800 p-5 pb-safe">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-bold text-white">Управление составом</h3>
              <button
                onClick={() => setShowRosterModal(false)}
                className="p-2 rounded-full bg-slate-800 text-slate-400"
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
                    className="flex items-center justify-between rounded-2xl bg-slate-950 border border-slate-800 px-3.5 py-2.5"
                  >
                    <div>
                      <span className="font-semibold text-sm text-white">
                        {p.display_name}
                      </span>
                      {p.is_guest === 1 && (
                        <span className="ml-1.5 text-xs text-amber-400">(гость)</span>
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
                          className="px-2.5 py-1.5 rounded-lg bg-slate-800 text-xs font-semibold text-amber-300 flex items-center gap-1"
                        >
                          <Pause className="w-3.5 h-3.5" />
                          Пауза
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setParticipantStatus(p.id, 'active')}
                          className="px-2.5 py-1.5 rounded-lg bg-emerald-500/20 text-xs font-semibold text-emerald-300 flex items-center gap-1"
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
                        className="p-1.5 rounded-lg bg-slate-800 text-rose-400"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
            </div>

            {nonParticipatingClubPlayers.length > 0 && (
              <div className="mb-4">
                <div className="text-xs font-semibold uppercase text-slate-400 mb-2">
                  Добавить опоздавшего из клуба:
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {nonParticipatingClubPlayers.map((pl) => (
                    <button
                      key={pl.id}
                      type="button"
                      onClick={() => addLatePlayer(pl.id)}
                      className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-emerald-300"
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
              className="flex gap-2 pt-3 border-t border-slate-800"
            >
              <input
                type="text"
                value={lateGuestInput}
                onChange={(e) => setLateGuestInput(e.target.value)}
                placeholder="Или имя опоздавшего гостя..."
                className="flex-1 rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-base text-white"
              />
              <button
                type="submit"
                className="px-3.5 rounded-xl bg-emerald-500 text-slate-950 font-bold text-xs"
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
