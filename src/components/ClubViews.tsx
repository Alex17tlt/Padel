import React, { useEffect, useState } from 'react';
import {
  HelpCircle,
  ChevronDown,
  ChevronUp,
  Flame,
  HeartCrack,
  Send,
  Trash2,
  Copy,
  Check,
  UserPlus,
} from 'lucide-react';
import { apiFetch } from '../api';
import {
  FullTournamentPayload,
  HistoryItem,
  LeaderboardEntry,
  PairStat,
  Player,
} from '../types';

export const LeaderboardView: React.FC<{ syncTick: number }> = ({ syncTick }) => {
  const [season, setSeason] = useState<string>('');
  const [currentSeason, setCurrentSeason] = useState<string>('');
  const [availableSeasons, setAvailableSeasons] = useState<string[]>([]);
  const [tournamentCount, setTournamentCount] = useState(0);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [inactivePlayers, setInactivePlayers] = useState<Array<{ playerId: number; name: string }>>([]);
  const [sortBy, setSortBy] = useState<'points' | 'avg'>('points');
  const [expandedPlayerId, setExpandedPlayerId] = useState<number | null>(null);
  const [showFormula, setShowFormula] = useState(false);
  const [showInactive, setShowInactive] = useState(false);

  useEffect(() => {
    const q = season ? `?season=${encodeURIComponent(season)}` : '';
    apiFetch<{
      currentSeason: string;
      availableSeasons: string[];
      selectedSeason: string;
      tournamentCount: number;
      leaderboard: LeaderboardEntry[];
      inactivePlayers: Array<{ playerId: number; name: string }>;
    }>(`/api/leaderboard${q}`)
      .then((d) => {
        setCurrentSeason(d.currentSeason);
        setAvailableSeasons(d.availableSeasons);
        if (!season) setSeason(d.selectedSeason);
        setTournamentCount(d.tournamentCount);
        setLeaderboard(d.leaderboard);
        setInactivePlayers(d.inactivePlayers);
      })
      .catch(console.error);
  }, [season, syncTick]);

  const sorted = [...leaderboard].sort((a, b) => {
    if (sortBy === 'avg') {
      if (b.avgTournamentPoints !== a.avgTournamentPoints) {
        return b.avgTournamentPoints - a.avgTournamentPoints;
      }
    }
    if (b.points !== a.points) return b.points - a.points;
    return b.avgGameScore - a.avgGameScore;
  });

  return (
    <div className="space-y-4">
      <div className="rounded-3xl bg-white border border-slate-200 shadow-sm p-5">
        <div className="flex items-center justify-between gap-2 mb-3">
          <h1 className="text-xl font-extrabold text-slate-900">Рейтинг клуба</h1>
          <button
            type="button"
            onClick={() => setShowFormula((v) => !v)}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-700"
          >
            <HelpCircle className="w-3.5 h-3.5" />
            Как считается?
          </button>
        </div>

        {showFormula && (
          <div className="mb-4 rounded-2xl bg-emerald-50/60 border border-emerald-200 p-3.5 text-xs text-slate-700 space-y-1.5">
            <div className="font-bold text-emerald-800">
              Максимально прозрачная система (по среднему баллу):
            </div>
            <p>
              Все начинают сезон с <b>0 очков</b>. После каждого турнира игроку начисляется ровно его <b>средний балл за игру (Ср. балл)</b> в этом турнире:
            </p>
            <p className="font-mono text-emerald-800 bg-white border border-emerald-200 px-2.5 py-1.5 rounded-lg">
              Набрали 84 мяча за 6 игр → Ср. балл 14.00 → +14.00 в сезон
            </p>
            <p className="text-slate-500">
              Каждый выигранный мяч на корте идёт в пользу, никаких минусов нет, а разное число сыгранных матчей при отдыхе не влияет на честность. Нажмите на игрока ниже для расшифровки по турнирам.
            </p>
          </div>
        )}

        <div className="flex items-center gap-2 mb-3">
          <select
            value={season || currentSeason}
            onChange={(e) => setSeason(e.target.value)}
            className="flex-1 rounded-2xl bg-slate-50 border border-slate-200 px-4 py-3 text-sm font-semibold text-slate-900 focus:outline-none focus:border-emerald-500"
          >
            {availableSeasons.map((s) => (
              <option key={s} value={s}>
                Сезон {s} {s === currentSeason ? '· текущий' : ''}
              </option>
            ))}
            <option value="all">За всё время (общий)</option>
          </select>
        </div>

        <div className="flex items-center justify-between text-xs text-slate-500 mb-3">
          <span>Завершённых турниров: {tournamentCount}</span>
          <div className="flex gap-1 bg-slate-100 p-1 rounded-xl">
            <button
              type="button"
              onClick={() => setSortBy('points')}
              className={`px-2.5 py-1 rounded-lg font-semibold ${
                sortBy === 'points' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500'
              }`}
            >
              По сумме
            </button>
            <button
              type="button"
              onClick={() => setSortBy('avg')}
              className={`px-2.5 py-1 rounded-lg font-semibold ${
                sortBy === 'avg' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500'
              }`}
            >
              Ср./турнир
            </button>
          </div>
        </div>

        {sorted.length === 0 ? (
          <div className="rounded-2xl bg-slate-50 border border-slate-200 p-6 text-center text-sm text-slate-500">
            В этом периоде ещё нет завершённых турниров.
          </div>
        ) : (
          <div className="space-y-2">
            {sorted.map((item, idx) => {
              const expanded = expandedPlayerId === item.playerId;
              const medal =
                idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `${idx + 1}`;
              return (
                <div
                  key={item.playerId}
                  className="rounded-2xl bg-slate-50 border border-slate-200 overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedPlayerId(expanded ? null : item.playerId)
                    }
                    className="w-full px-4 py-3 flex items-center justify-between text-left hover:bg-slate-100/70 transition"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-6 text-center font-bold text-sm text-slate-500">
                        {medal}
                      </span>
                      <div className="truncate">
                        <div className="font-bold text-slate-900 truncate">{item.name}</div>
                        <div className="text-xs text-slate-500">
                          Турниров: {item.tournamentsPlayed} · Игр: {item.gamesPlayed} · Побед:{' '}
                          {item.winRate}%
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      <div className="text-right">
                        <div className="text-base font-extrabold text-emerald-600 tabular-nums">
                          +{item.points.toFixed(2)} очк.
                        </div>
                        <div className="text-[11px] text-slate-400 tabular-nums">
                          ср. {item.avgTournamentPoints.toFixed(2)} / турн.
                        </div>
                      </div>
                      {expanded ? (
                        <ChevronUp className="w-4 h-4 text-slate-400" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-slate-400" />
                      )}
                    </div>
                  </button>

                  {expanded && (
                    <div className="px-4 pb-3 pt-2 border-t border-slate-200 bg-white space-y-1.5">
                      <div className="text-[11px] font-semibold uppercase text-slate-400 mb-1">
                        История начислений игрока:
                      </div>
                      {item.breakdown.map((b) => (
                        <div
                          key={b.tournamentId}
                          className="flex items-center justify-between text-xs text-slate-700"
                        >
                          <span>
                            {new Date(b.finishedAt).toLocaleDateString('ru-RU', {
                              day: '2-digit',
                              month: 'short',
                            })}{' '}
                            · {b.mode === 'mexicano' ? 'Mexicano' : 'Americano'} ·{' '}
                            <b>{b.place} место</b>
                          </span>
                          <span className="font-bold text-emerald-600">
                            +{b.pointsAwarded.toFixed(2)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {inactivePlayers.length > 0 && (
          <div className="mt-4">
            <button
              type="button"
              onClick={() => setShowInactive((v) => !v)}
              className="w-full py-2.5 px-4 rounded-2xl bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-500 flex items-center justify-between"
            >
              <span>Без игр в этом сезоне ({inactivePlayers.length})</span>
              {showInactive ? (
                <ChevronUp className="w-4 h-4" />
              ) : (
                <ChevronDown className="w-4 h-4" />
              )}
            </button>
            {showInactive && (
              <div className="mt-2 px-4 py-3 rounded-2xl bg-slate-50 border border-slate-200 text-xs text-slate-600 flex flex-wrap gap-2">
                {inactivePlayers.map((p) => (
                  <span
                    key={p.playerId}
                    className="px-2.5 py-1 rounded-lg bg-white border border-slate-200"
                  >
                    {p.name}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export const StatsAndHistoryView: React.FC<{ syncTick: number }> = ({ syncTick }) => {
  const [subTab, setSubTab] = useState<'pairs' | 'history'>('pairs');
  const [strongest, setStrongest] = useState<PairStat | null>(null);
  const [weakest, setWeakest] = useState<PairStat | null>(null);
  const [allPairs, setAllPairs] = useState<PairStat[]>([]);
  const [minGames, setMinGames] = useState(3);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [selectedDetail, setSelectedDetail] = useState<FullTournamentPayload | null>(null);
  const [sendingTgId, setSendingTgId] = useState<number | null>(null);

  const loadData = () => {
    apiFetch<{
      minGames: number;
      strongestPair: PairStat | null;
      weakestPair: PairStat | null;
      allPairs: PairStat[];
    }>('/api/stats?season=all')
      .then((d) => {
        setMinGames(d.minGames);
        setStrongest(d.strongestPair);
        setWeakest(d.weakestPair);
        setAllPairs(d.allPairs);
      })
      .catch(console.error);

    apiFetch<{ history: HistoryItem[] }>('/api/tournaments/history')
      .then((d) => setHistory(d.history))
      .catch(console.error);
  };

  useEffect(() => {
    loadData();
  }, [syncTick]);

  const openTournamentDetail = async (id: number) => {
    if (selectedDetail?.tournament.id === id) {
      setSelectedDetail(null);
      return;
    }
    const res = await apiFetch<{ tournamentDetail: FullTournamentPayload }>(
      `/api/tournaments/${id}`
    );
    setSelectedDetail(res.tournamentDetail);
  };

  const resendTelegram = async (id: number) => {
    setSendingTgId(id);
    try {
      await apiFetch(`/api/tournaments/${id}/resend-telegram`, { method: 'POST' });
      alert('Отчёт и свежий комментарий отправлены в Telegram!');
      loadData();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Ошибка отправки');
    } finally {
      setSendingTgId(null);
    }
  };

  const deleteTournament = async (id: number) => {
    if (!window.confirm('Удалить этот турнир из истории и пересчитать статистику?')) return;
    await apiFetch(`/api/tournaments/${id}`, { method: 'DELETE' });
    setSelectedDetail(null);
    loadData();
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-1.5 bg-slate-200/70 p-1 rounded-2xl">
        <button
          type="button"
          onClick={() => setSubTab('pairs')}
          className={`py-2.5 rounded-xl text-sm font-bold transition ${
            subTab === 'pairs'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Сильные / слабые пары
        </button>
        <button
          type="button"
          onClick={() => setSubTab('history')}
          className={`py-2.5 rounded-xl text-sm font-bold transition ${
            subTab === 'history'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          История ({history.length})
        </button>
      </div>

      {subTab === 'pairs' ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3">
            <div className="rounded-3xl bg-gradient-to-br from-emerald-50 via-white to-white border border-emerald-200 shadow-sm p-5">
              <div className="flex items-center gap-2 text-emerald-700 text-xs font-bold uppercase tracking-wider mb-2">
                <Flame className="w-4 h-4" />
                Сильнейшая связка (от {minGames} игр вместе)
              </div>
              {strongest ? (
                <div>
                  <div className="text-xl font-extrabold text-slate-900 mb-1">
                    {strongest.player1Name} & {strongest.player2Name}
                  </div>
                  <div className="text-sm text-slate-600">
                    Побед: <b className="text-emerald-700">{strongest.winRate}%</b> (
                    {strongest.wins}В / {strongest.draws}Н / {strongest.losses}П из{' '}
                    {strongest.games} игр) · Ср. счёт:{' '}
                    <b>{strongest.avgPoints.toFixed(1)}</b>
                  </div>
                </div>
              ) : (
                <div className="text-sm text-slate-500">
                  Нужно минимум {minGames} совместных игр у одной пары для расчёта.
                </div>
              )}
            </div>

            <div className="rounded-3xl bg-gradient-to-br from-amber-50 via-white to-white border border-amber-200 shadow-sm p-5">
              <div className="flex items-center gap-2 text-amber-700 text-xs font-bold uppercase tracking-wider mb-2">
                <HeartCrack className="w-4 h-4" />
                Не лучший дуэт (от {minGames} игр)
              </div>
              {weakest ? (
                <div>
                  <div className="text-xl font-extrabold text-slate-900 mb-1">
                    {weakest.player1Name} & {weakest.player2Name}
                  </div>
                  <div className="text-sm text-slate-600">
                    Побед: <b className="text-amber-700">{weakest.winRate}%</b> (
                    {weakest.wins}В / {weakest.draws}Н / {weakest.losses}П из{' '}
                    {weakest.games} игр) · Ср. счёт:{' '}
                    <b>{weakest.avgPoints.toFixed(1)}</b>
                  </div>
                </div>
              ) : (
                <div className="text-sm text-slate-500">
                  Появится, когда хотя бы 2 разные пары наиграют по {minGames}+ матчей.
                </div>
              )}
            </div>
          </div>

          <div className="rounded-3xl bg-white border border-slate-200 shadow-sm p-4">
            <h3 className="text-sm font-bold text-slate-700 mb-3">
              Все сыгранные сочетания за всё время
            </h3>
            {allPairs.length === 0 ? (
              <div className="text-sm text-slate-500 text-center py-4">
                Пока нет завершённых матчей.
              </div>
            ) : (
              <div className="space-y-2">
                {allPairs.map((p) => (
                  <div
                    key={p.pairKey}
                    className="flex items-center justify-between rounded-2xl bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-sm"
                  >
                    <div>
                      <div className="font-semibold text-slate-900">
                        {p.player1Name} + {p.player2Name}
                      </div>
                      <div className="text-xs text-slate-500">
                        Игр: {p.games} ({p.wins}В/{p.draws}Н/{p.losses}П)
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="font-bold text-emerald-600 tabular-nums">
                        {p.winRate}% побед
                      </div>
                      <div className="text-xs text-slate-400 tabular-nums">
                        ср. {p.avgPoints.toFixed(1)} очк.
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {history.length === 0 ? (
            <div className="rounded-3xl bg-white border border-slate-200 shadow-sm p-6 text-center text-sm text-slate-500">
              Архив турниров пока пуст.
            </div>
          ) : (
            history.map((h) => {
              const isOpen = selectedDetail?.tournament.id === h.id;
              const nameById = new Map<number, string>();
              const completedMatches =
                isOpen && selectedDetail
                  ? selectedDetail.matches.filter((m) => m.completed === 1)
                  : [];
              if (isOpen && selectedDetail) {
                selectedDetail.participants.forEach((p) =>
                  nameById.set(p.id, p.display_name)
                );
              }
              return (
                <div
                  key={h.id}
                  className="rounded-3xl bg-white border border-slate-200 shadow-sm overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={() => openTournamentDetail(h.id)}
                    className="w-full p-4 text-left flex items-center justify-between"
                  >
                    <div>
                      <div className="text-xs text-slate-500 mb-1">
                        {new Date(h.finished_at).toLocaleDateString('ru-RU', {
                          day: 'numeric',
                          month: 'long',
                          year: 'numeric',
                        })}{' '}
                        · {h.mode === 'mexicano' ? 'Mexicano' : 'Americano'} ·{' '}
                        {h.games_count} игр
                      </div>
                      <div className="flex flex-wrap gap-2 text-sm font-semibold text-slate-900">
                        {h.podium.map((p, idx) => (
                          <span key={idx}>
                            {p.final_place === 1
                              ? '🥇'
                              : p.final_place === 2
                              ? '🥈'
                              : '🥉'}{' '}
                            {p.display_name}
                          </span>
                        ))}
                      </div>
                    </div>
                    {isOpen ? (
                      <ChevronUp className="w-5 h-5 text-slate-400" />
                    ) : (
                      <ChevronDown className="w-5 h-5 text-slate-400" />
                    )}
                  </button>

                  {isOpen && selectedDetail && (
                    <div className="px-4 pb-4 pt-2 border-t border-slate-200 bg-slate-50 space-y-3">
                      <div className="space-y-1.5">
                        {selectedDetail.standings.map((s) => (
                          <div
                            key={s.participantId}
                            className="flex items-center justify-between text-xs py-1 border-b border-slate-200/70"
                          >
                            <span className="font-semibold text-slate-900">
                              {s.place}. {s.displayName}{' '}
                              <span className="text-slate-500 font-normal">
                                ({s.wins}В/{s.draws}Н/{s.losses}П, мячи {s.pointsFor}:
                                {s.pointsAgainst})
                              </span>
                            </span>
                            <span className="font-bold text-emerald-600">
                              {s.avgPoints.toFixed(2)} ср.
                            </span>
                          </div>
                        ))}
                      </div>

                      <div className="space-y-2">
                        <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                          Сыгранные матчи ({completedMatches.length})
                        </h3>
                        {completedMatches.length === 0 ? (
                          <div className="text-xs text-slate-500">
                            В этом турнире нет завершённых игр.
                          </div>
                        ) : (
                          completedMatches.map((m, idx) => {
                            const gameNum = completedMatches.length - idx;
                            const s1 = m.score1 ?? 0;
                            const s2 = m.score2 ?? 0;
                            return (
                              <div
                                key={m.id}
                                className="rounded-2xl bg-white border border-slate-200 p-3"
                              >
                                <div className="text-[11px] text-slate-400 mb-1.5">
                                  Игра {gameNum} · Раунд {m.round_number}
                                  {selectedDetail.tournament.courts === 2
                                    ? ` · Корт ${m.court_number}`
                                    : ''}
                                </div>
                                <div className="flex items-center justify-between gap-2 text-sm">
                                  <span
                                    className={`font-semibold flex-1 ${
                                      s1 > s2 ? 'text-slate-900' : 'text-slate-500'
                                    }`}
                                  >
                                    {nameById.get(m.team1_p1)} / {nameById.get(m.team1_p2)}
                                  </span>
                                  <span className="px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200 font-extrabold tabular-nums text-slate-900 shrink-0">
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
                          })
                        )}
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-1">
                        <button
                          type="button"
                          disabled={sendingTgId === h.id}
                          onClick={() => resendTelegram(h.id)}
                          className="px-3 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-100 text-xs font-semibold text-sky-700 flex items-center gap-1.5"
                        >
                          <Send className="w-3.5 h-3.5" />
                          {sendingTgId === h.id
                            ? 'Отправка...'
                            : 'Отправить в Telegram ещё раз'}
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteTournament(h.id)}
                          className="p-2 rounded-xl bg-white border border-slate-200 hover:bg-rose-50 text-rose-600"
                          title="Удалить турнир"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
};

export const PlayersView: React.FC<{
  players: Player[];
  onRefresh: () => Promise<void>;
}> = ({ players, onRefresh }) => {
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [inviteUrl, setInviteUrl] = useState('');
  const [copied, setCopied] = useState(false);
  const [testingTg, setTestingTg] = useState(false);
  const [tgResult, setTgResult] = useState('');
  const [resetOpen, setResetOpen] = useState(false);
  const [resetConfirm, setResetConfirm] = useState('');
  const [resetting, setResetting] = useState(false);
  const [resetError, setResetError] = useState('');
  const [resetMessage, setResetMessage] = useState('');

  useEffect(() => {
    apiFetch<{ protectionEnabled: boolean; inviteToken: string }>('/api/invite-info')
      .then((info) => {
        const origin = window.location.origin;
        setInviteUrl(
          info.protectionEnabled && info.inviteToken
            ? `${origin}/?invite=${encodeURIComponent(info.inviteToken)}`
            : origin
        );
      })
      .catch(() => {});
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (name.trim().length < 2) return;
    try {
      await apiFetch('/api/players', {
        method: 'POST',
        body: JSON.stringify({ name: name.trim() }),
      });
      setName('');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка');
    }
  };

  const copyInvite = async () => {
    if (!inviteUrl) return;
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt('Скопируйте ссылку:', inviteUrl);
    }
  };

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setResetError('');
    setResetMessage('');
    if (resetConfirm.trim().toLocaleUpperCase('ru-RU') !== 'СБРОС') {
      setResetError('Введите слово СБРОС, чтобы подтвердить');
      return;
    }
    setResetting(true);
    try {
      const res = await apiFetch<{
        deleted: { players: number; tournaments: number };
      }>('/api/reset', {
        method: 'POST',
        body: JSON.stringify({ confirm: resetConfirm.trim() }),
      });
      setResetConfirm('');
      setResetOpen(false);
      setResetMessage(
        `Готово. Удалено игроков: ${res.deleted.players}, турниров: ${res.deleted.tournaments}. Копия сохранена в data/backups.`
      );
      await onRefresh();
    } catch (err) {
      setResetError(err instanceof Error ? err.message : 'Не удалось очистить базу');
    } finally {
      setResetting(false);
    }
  };

  const testTelegram = async () => {
    setTestingTg(true);
    setTgResult('');
    try {
      await apiFetch('/api/telegram/test', { method: 'POST' });
      setTgResult('✅ Тестовое сообщение успешно отправлено в ваш Telegram-чат!');
    } catch (err) {
      setTgResult(`❌ ${err instanceof Error ? err.message : 'Ошибка Telegram'}`);
    } finally {
      setTestingTg(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-3xl bg-white border border-slate-200 shadow-sm p-5">
        <h1 className="text-xl font-extrabold text-slate-900 mb-1">Игроки</h1>
        <p className="text-sm text-slate-500 mb-4">
          У игроков нет своих аккаунтов — достаточно имени
        </p>

        {error && (
          <div className="mb-3 rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2 text-xs text-rose-700">
            {error}
          </div>
        )}

        <form onSubmit={handleCreate} className="flex gap-2 mb-5">
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Ваше имя"
            className="flex-1 rounded-2xl bg-slate-50 border border-slate-200 px-4 py-3 text-base text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-emerald-500"
          />
          <button
            type="submit"
            className="px-4 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm flex items-center gap-1.5 shrink-0 shadow-xs"
          >
            <UserPlus className="w-4 h-4" />
            Добавить
          </button>
        </form>

        <div className="grid grid-cols-2 gap-2">
          {players.map((p) => (
            <div
              key={p.id}
              className="rounded-2xl bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-sm font-semibold text-slate-800 truncate"
            >
              {p.name}
            </div>
          ))}
        </div>
      </div>

      <div className="rounded-3xl bg-white border border-slate-200 shadow-sm p-5 space-y-3">
        <h2 className="text-sm font-bold text-slate-700">
          Ссылка для коллег
        </h2>

        {inviteUrl && (
          <button
            type="button"
            onClick={copyInvite}
            className="w-full py-3 px-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-sm font-semibold text-emerald-800 flex items-center justify-between"
          >
            <span className="truncate mr-2">
              {copied ? 'Ссылка скопирована!' : 'Скопировать ссылку-приглашение в чат'}
            </span>
            {copied ? (
              <Check className="w-4 h-4 shrink-0" />
            ) : (
              <Copy className="w-4 h-4 shrink-0" />
            )}
          </button>
        )}

        <button
          type="button"
          disabled={testingTg}
          onClick={testTelegram}
          className="w-full py-3 px-4 rounded-2xl bg-slate-100 hover:bg-slate-200 text-sm font-semibold text-sky-700 flex items-center justify-center gap-2"
        >
          <Send className="w-4 h-4" />
          {testingTg ? 'Проверяем Telegram + ИИ...' : 'Отправить тест в Telegram-чат'}
        </button>

        {tgResult && (
          <div className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-xl p-3">
            {tgResult}
          </div>
        )}
      </div>

      {/*<div className="rounded-3xl bg-white border border-rose-200 shadow-sm p-5 space-y-3">*/}
      {/*  /!*<h2 className="text-sm font-bold text-rose-700">Начать заново</h2>*!/*/}
      {/*  /!*<p className="text-xs text-slate-500 leading-relaxed">*!/*/}
      {/*  /!*  Стирает игроков, турниры, счёт и рейтинг. Перед этим сохраняется копия*!/*/}
      {/*  /!*  базы в data/backups. Ссылку-приглашение это не меняет.*!/*/}
      {/*  /!*</p>*!/*/}

      {/*  /!*{resetMessage && (*!/*/}
      {/*  /!*  <div className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl p-3">*!/*/}
      {/*  /!*    {resetMessage}*!/*/}
      {/*  /!*  </div>*!/*/}
      {/*  /!*)}*!/*/}

      {/*  {!resetOpen ? (*/}
      {/*    <button*/}
      {/*      type="button"*/}
      {/*      onClick={() => {*/}
      {/*        setResetOpen(true);*/}
      {/*        setResetError('');*/}
      {/*        setResetMessage('');*/}
      {/*      }}*/}
      {/*      className="w-full py-3 px-4 rounded-2xl bg-rose-50 border border-rose-200 text-sm font-semibold text-rose-700 flex items-center justify-center gap-2"*/}
      {/*    >*/}
      {/*      <Trash2 className="w-4 h-4" />*/}
      {/*      Стереть все данные*/}
      {/*    </button>*/}
      {/*  ) : (*/}
      {/*    <form onSubmit={handleReset} className="space-y-2">*/}
      {/*      <input*/}
      {/*        type="text"*/}
      {/*        value={resetConfirm}*/}
      {/*        onChange={(e) => setResetConfirm(e.target.value)}*/}
      {/*        placeholder="Введите СБРОС"*/}
      {/*        autoComplete="off"*/}
      {/*        className="w-full rounded-2xl bg-slate-50 border border-slate-200 px-4 py-3 text-base text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-rose-400"*/}
      {/*      />*/}
      {/*      {resetError && (*/}
      {/*        <div className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2 text-xs text-rose-700">*/}
      {/*          {resetError}*/}
      {/*        </div>*/}
      {/*      )}*/}
      {/*      <div className="flex gap-2">*/}
      {/*        <button*/}
      {/*          type="button"*/}
      {/*          onClick={() => {*/}
      {/*            setResetOpen(false);*/}
      {/*            setResetConfirm('');*/}
      {/*            setResetError('');*/}
      {/*          }}*/}
      {/*          className="flex-1 py-3 rounded-2xl bg-slate-100 text-sm font-semibold text-slate-700"*/}
      {/*        >*/}
      {/*          Отмена*/}
      {/*        </button>*/}
      {/*        <button*/}
      {/*          type="submit"*/}
      {/*          disabled={resetting}*/}
      {/*          className="flex-1 py-3 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-bold disabled:opacity-60"*/}
      {/*        >*/}
      {/*          {resetting ? 'Стираем...' : 'Удалить всё'}*/}
      {/*        </button>*/}
      {/*      </div>*/}
      {/*    </form>*/}
      {/*  )}*/}
      {/*</div>*/}
    </div>
  );
};
