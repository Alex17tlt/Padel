import React, { useCallback, useEffect, useState } from 'react';
import { Trophy, BarChart3, Users, Disc, Lock } from 'lucide-react';
import { apiFetch, getSavedInviteToken, saveInviteToken } from './api';
import { FullTournamentPayload, Player } from './types';
import { TournamentView } from './components/TournamentView';
import {
  LeaderboardView,
  PlayersView,
  StatsAndHistoryView,
} from './components/ClubViews';

type TabKey = 'tournament' | 'leaderboard' | 'stats' | 'players';

export const App: React.FC = () => {
  const [authChecked, setAuthChecked] = useState(false);
  const [authorized, setAuthorized] = useState(false);
  const [codeInput, setCodeInput] = useState('');
  const [authError, setAuthError] = useState('');

  const [tab, setTab] = useState<TabKey>('tournament');
  const [players, setPlayers] = useState<Player[]>([]);
  const [lastPlayerIds, setLastPlayerIds] = useState<number[]>([]);
  const [activeTournament, setActiveTournament] =
    useState<FullTournamentPayload | null>(null);
  const [syncTick, setSyncTick] = useState(0);
  const [liveConnected, setLiveConnected] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const urlInvite = params.get('invite');
    if (urlInvite) {
      saveInviteToken(urlInvite);
      window.history.replaceState({}, '', window.location.pathname);
    }

    const token = getSavedInviteToken();
    const query = token ? `?invite=${encodeURIComponent(token)}` : '';
    apiFetch<{ authorized: boolean }>(`/api/auth/status${query}`)
      .then((res) => {
        setAuthorized(res.authorized);
        setAuthChecked(true);
      })
      .catch(() => {
        setAuthorized(false);
        setAuthChecked(true);
      });
  }, []);

  const refreshCoreData = useCallback(async () => {
    try {
      const [pRes, tRes] = await Promise.all([
        apiFetch<{ players: Player[]; lastTournamentPlayerIds?: number[] }>(
          '/api/players'
        ),
        apiFetch<{ activeTournament: FullTournamentPayload | null }>(
          '/api/tournaments/active'
        ),
      ]);
      setPlayers(pRes.players);
      setLastPlayerIds(pRes.lastTournamentPlayerIds || []);
      setActiveTournament(tRes.activeTournament);
      setSyncTick((n) => n + 1);
    } catch (err) {
      console.error(err);
    }
  }, []);

  useEffect(() => {
    if (!authorized) return;
    refreshCoreData();

    const token = getSavedInviteToken();
    const sseUrl = token
      ? `/api/events?invite=${encodeURIComponent(token)}`
      : '/api/events';
    const es = new EventSource(sseUrl);

    es.addEventListener('connected', () => setLiveConnected(true));
    es.addEventListener('sync', () => {
      refreshCoreData();
    });
    es.onerror = () => setLiveConnected(false);

    return () => {
      es.close();
    };
  }, [authorized, refreshCoreData]);

  const submitInviteCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    try {
      await apiFetch('/api/auth/verify', {
        method: 'POST',
        body: JSON.stringify({ token: codeInput.trim() }),
      });
      saveInviteToken(codeInput.trim());
      setAuthorized(true);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Неверный код');
    }
  };

  if (!authChecked) {
    return (
      <div className="min-h-screen flex items-center justify-center text-slate-500 text-sm">
        Загрузка...
      </div>
    );
  }

  if (!authorized) {
    return (
      <div className="min-h-screen flex items-center justify-center p-5 bg-slate-50">
        <div className="w-full max-w-sm rounded-3xl bg-white border border-slate-200 shadow-sm p-6 text-center">
          <div className="inline-flex p-3 rounded-2xl bg-emerald-50 text-emerald-600 mb-3">
            <Lock className="w-7 h-7" />
          </div>
          <h1 className="text-xl font-extrabold text-slate-900 mb-1">
            Закрытый падел-клуб 🎾
          </h1>
          <p className="text-sm text-slate-500 mb-5">
            Откройте приложение по ссылке-приглашению из вашего Telegram-чата или введите секретное слово один раз:
          </p>
          {authError && (
            <div className="mb-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs py-2 px-3">
              {authError}
            </div>
          )}
          <form onSubmit={submitInviteCode} className="space-y-3">
            <input
              type="text"
              value={codeInput}
              onChange={(e) => setCodeInput(e.target.value)}
              placeholder="Код приглашения..."
              className="w-full rounded-2xl bg-slate-50 border border-slate-200 px-4 py-3 text-base text-center text-slate-900 focus:outline-none focus:border-emerald-500"
            />
            <button
              type="submit"
              className="w-full py-3.5 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm shadow-sm"
            >
              Войти
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen pb-24 bg-slate-50 text-slate-900">
      {/* Sticky Top Header */}
      <header className="sticky top-0 z-30 backdrop-blur-md bg-white/90 border-b border-slate-200/80">
        <div className="max-w-lg mx-auto px-4 h-13 flex items-center justify-between">
          <div className="flex items-center gap-2 font-extrabold tracking-tight text-slate-900">
            <span className="text-lg">🎾</span>
            <span>Seven Group</span>
            {activeTournament && (
              <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-[11px] font-bold">
                Идёт игра
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5 text-xs text-slate-500">
            <span
              className={`w-2 h-2 rounded-full ${
                liveConnected ? 'bg-emerald-500' : 'bg-slate-300'
              }`}
            />
            <span>{liveConnected ? 'Онлайн' : 'Офлайн'}</span>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-lg mx-auto px-4 pt-4">
        {tab === 'tournament' && (
          <TournamentView
            activeTournament={activeTournament}
            players={players}
            lastPlayerIds={lastPlayerIds}
            onRefresh={refreshCoreData}
          />
        )}
        {tab === 'leaderboard' && <LeaderboardView syncTick={syncTick} />}
        {tab === 'stats' && <StatsAndHistoryView syncTick={syncTick} />}
        {tab === 'players' && (
          <PlayersView players={players} onRefresh={refreshCoreData} />
        )}
      </main>

      {/* Bottom Mobile Tab Navigation */}
      <nav className="fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 pb-safe">
        <div className="max-w-lg mx-auto grid grid-cols-4 px-2 pt-1.5">
          {[
            { key: 'tournament', label: 'Турнир', icon: Disc },
            { key: 'leaderboard', label: 'Рейтинг', icon: Trophy },
            { key: 'stats', label: 'Статистика', icon: BarChart3 },
            { key: 'players', label: 'Игроки', icon: Users },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setTab(item.key as TabKey)}
                className={`flex flex-col items-center justify-center py-2 rounded-xl transition ${
                  active
                    ? 'text-emerald-600'
                    : 'text-slate-400 hover:text-slate-700'
                }`}
              >
                <Icon className="w-5 h-5 mb-0.5" />
                <span className="text-[11px] font-semibold">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
};
