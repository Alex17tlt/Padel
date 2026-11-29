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
  const [activeTournament, setActiveTournament] =
    useState<FullTournamentPayload | null>(null);
  const [syncTick, setSyncTick] = useState(0);
  const [liveConnected, setLiveConnected] = useState(false);

  // 1. Capture ?invite=... magic link once & verify authorization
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
        apiFetch<{ players: Player[] }>('/api/players'),
        apiFetch<{ activeTournament: FullTournamentPayload | null }>(
          '/api/tournaments/active'
        ),
      ]);
      setPlayers(pRes.players);
      setActiveTournament(tRes.activeTournament);
      setSyncTick((n) => n + 1);
    } catch (err) {
      console.error(err);
    }
  }, []);

  // 2. Load data + connect Server-Sent Events for real-time multi-phone sync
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
      <div className="min-h-screen flex items-center justify-center text-slate-400 text-sm">
        Загрузка...
      </div>
    );
  }

  // Magic-Link Lock Screen for random bots / strangers
  if (!authorized) {
    return (
      <div className="min-h-screen flex items-center justify-center p-5">
        <div className="w-full max-w-sm rounded-3xl bg-slate-900 border border-slate-800 p-6 text-center">
          <div className="inline-flex p-3 rounded-2xl bg-emerald-500/15 text-emerald-400 mb-3">
            <Lock className="w-7 h-7" />
          </div>
          <h1 className="text-xl font-extrabold text-white mb-1">
            Закрытый падел-клуб 🎾
          </h1>
          <p className="text-sm text-slate-400 mb-5">
            Откройте приложение по ссылке-приглашению из вашего Telegram-чата или введите секретное слово один раз:
          </p>
          {authError && (
            <div className="mb-3 rounded-xl bg-rose-500/15 text-rose-300 text-xs py-2 px-3">
              {authError}
            </div>
          )}
          <form onSubmit={submitInviteCode} className="space-y-3">
            <input
              type="text"
              value={codeInput}
              onChange={(e) => setCodeInput(e.target.value)}
              placeholder="Код приглашения..."
              className="w-full rounded-2xl bg-slate-950 border border-slate-800 px-4 py-3 text-base text-center text-white focus:outline-none focus:border-emerald-500"
            />
            <button
              type="submit"
              className="w-full py-3.5 rounded-2xl bg-emerald-500 text-slate-950 font-bold text-sm"
            >
              Войти
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen pb-24">
      {/* Subtle Top Status Bar */}
      <header className="sticky top-0 z-30 backdrop-blur-md bg-slate-950/85 border-b border-slate-900">
        <div className="max-w-lg mx-auto px-4 h-13 flex items-center justify-between">
          <div className="flex items-center gap-2 font-extrabold tracking-tight text-white">
            <span className="text-lg">🎾</span>
            <span>Padel Club</span>
            {activeTournament && (
              <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400 text-[11px] font-bold">
                Идёт игра
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5 text-xs text-slate-400">
            <span
              className={`w-2 h-2 rounded-full ${
                liveConnected ? 'bg-emerald-400' : 'bg-slate-600'
              }`}
            />
            <span>{liveConnected ? 'Онлайн' : 'Офлайн'}</span>
          </div>
        </div>
      </header>

      {/* Main Content Container */}
      <main className="max-w-lg mx-auto px-4 pt-4">
        {tab === 'tournament' && (
          <TournamentView
            activeTournament={activeTournament}
            players={players}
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
      <nav className="fixed bottom-0 inset-x-0 z-40 bg-slate-950/95 backdrop-blur-md border-t border-slate-800/90 pb-safe">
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
                  active ? 'text-emerald-400' : 'text-slate-500 hover:text-slate-300'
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
