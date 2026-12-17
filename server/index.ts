import 'dotenv/config';
import dns from 'node:dns';
import express, { Request, Response, NextFunction } from 'express';
import cookieParser from 'cookie-parser';
import path from 'node:path';
import fs from 'node:fs';

dns.setDefaultResultOrder('ipv4first');
import { db, createDatabaseBackup, getSeasonLabel, resetClubData } from './db.js';
import {
  ParticipantRow,
  MatchRow,
  computeTournamentStandings,
  generateNextRound,
  computePairAnalytics,
} from './engine.js';
import {
  sendTournamentToTelegram,
  sendTestIntegrationPing,
  startTelegramChatListener,
  clearTelegramDiscussionMemory,
} from './telegram.js';

const app = express();
const PORT = Number(process.env.PORT || 3000);
const INVITE_TOKEN = (process.env.INVITE_TOKEN || '').trim();
const COOKIE_NAME = 'padel_invite_token';

app.use(express.json());
app.use(cookieParser());

// --- Server-Sent Events (Live Sync across everyone's phones) ---
const sseClients = new Set<Response>();

function broadcastSync(reason: string): void {
  const payload = JSON.stringify({ reason, ts: Date.now() });
  for (const client of sseClients) {
    try {
      client.write(`event: sync\ndata: ${payload}\n\n`);
    } catch {
      sseClients.delete(client);
    }
  }
}

setInterval(() => {
  for (const client of sseClients) {
    try {
      client.write(': keepalive\n\n');
    } catch {
      sseClients.delete(client);
    }
  }
}, 25_000);

// --- Magic Invite Link Auth Helpers ---
function extractToken(req: Request): string {
  const headerToken = req.header('x-invite-token');
  if (headerToken) return headerToken.trim();
  if (typeof req.query.invite === 'string' && req.query.invite.trim()) {
    return req.query.invite.trim();
  }
  if (req.cookies?.[COOKIE_NAME]) {
    return String(req.cookies[COOKIE_NAME]).trim();
  }
  return '';
}

function isAuthorized(req: Request): boolean {
  if (!INVITE_TOKEN) return true; // Open if INVITE_TOKEN left empty
  return extractToken(req) === INVITE_TOKEN;
}

function setInviteCookie(res: Response, token: string): void {
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    maxAge: 365 * 24 * 60 * 60 * 1000, // 1 year
    secure: process.env.NODE_ENV === 'production',
  });
}

// Public auth check & verification endpoints
app.get('/api/auth/status', (req, res) => {
  const provided = extractToken(req);
  const authorized = isAuthorized(req);
  if (authorized && INVITE_TOKEN && provided === INVITE_TOKEN) {
    setInviteCookie(res, INVITE_TOKEN);
  }
  res.json({
    authorized,
    protectionEnabled: Boolean(INVITE_TOKEN),
  });
});

app.post('/api/auth/verify', (req, res) => {
  const token = String(req.body?.token || '').trim();
  if (!INVITE_TOKEN || token === INVITE_TOKEN) {
    if (INVITE_TOKEN) setInviteCookie(res, INVITE_TOKEN);
    res.json({ ok: true });
    return;
  }
  res.status(401).json({ error: 'Неверный код приглашения' });
});

// Protect all subsequent /api routes
app.use('/api', (req: Request, res: Response, next: NextFunction) => {
  if (!isAuthorized(req)) {
    res.status(401).json({ error: 'Доступ только по ссылке-приглашению' });
    return;
  }
  next();
});

// SSE endpoint
app.get('/api/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no'); // Disable Nginx buffering for instant SSE
  res.flushHeaders();

  res.write(`event: connected\ndata: {"ok":true}\n\n`);
  sseClients.add(res);

  req.on('close', () => {
    sseClients.delete(res);
  });
});

// Let existing authorized players copy the invite link for a new colleague
app.get('/api/invite-info', (_req, res) => {
  res.json({
    protectionEnabled: Boolean(INVITE_TOKEN),
    inviteToken: INVITE_TOKEN,
  });
});

// --- Players Endpoints ---
app.get('/api/players', (_req, res) => {
  const players = db
    .prepare('SELECT id, name, created_at FROM players ORDER BY name COLLATE NOCASE ASC')
    .all();

  const lastFinished = db
    .prepare("SELECT id FROM tournaments WHERE status = 'finished' ORDER BY id DESC LIMIT 1")
    .get() as { id: number } | undefined;

  let lastTournamentPlayerIds: number[] = [];
  if (lastFinished) {
    const rows = db
      .prepare(
        `SELECT player_id FROM tournament_participants
         WHERE tournament_id = ? AND player_id IS NOT NULL AND status != 'removed'`
      )
      .all(lastFinished.id) as Array<{ player_id: number }>;
    lastTournamentPlayerIds = rows.map((r) => r.player_id);
  }

  res.json({ players, lastTournamentPlayerIds });
});

app.post('/api/players', (req, res) => {
  const name = String(req.body?.name || '').trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 40) {
    res.status(400).json({ error: 'Имя должно быть от 2 до 40 символов' });
    return;
  }
  try {
    const info = db.prepare('INSERT INTO players (name) VALUES (?)').run(name);
    const player = db
      .prepare('SELECT id, name, created_at FROM players WHERE id = ?')
      .get(info.lastInsertRowid);
    broadcastSync('player_created');
    res.json({ player });
  } catch (err: unknown) {
    if (String(err).includes('UNIQUE')) {
      res.status(409).json({ error: 'Игрок с таким именем уже есть в списке' });
      return;
    }
    res.status(500).json({ error: 'Не удалось создать профиль' });
  }
});

// --- Helper: Refresh unplayed round or generate next round ---
function syncPendingRound(tournamentId: number, forceRegenerate = false): void {
  const tournament = db
    .prepare('SELECT * FROM tournaments WHERE id = ?')
    .get(tournamentId) as
    | { id: number; mode: 'americano' | 'mexicano'; courts: number; status: string }
    | undefined;
  if (!tournament || tournament.status !== 'active') return;

  const pendingMatches = db
    .prepare('SELECT * FROM matches WHERE tournament_id = ? AND completed = 0')
    .all(tournamentId) as MatchRow[];

  // Never wipe a round where one of two courts already recorded a score
  if (pendingMatches.length > 0) {
    const pendingRound = pendingMatches[0].round_number;
    const completedInSameRound = db
      .prepare(
        'SELECT COUNT(*) as cnt FROM matches WHERE tournament_id = ? AND round_number = ? AND completed = 1'
      )
      .get(tournamentId, pendingRound) as { cnt: number };

    if (completedInSameRound.cnt > 0) {
      return; // Wait for the other court in this round to finish first
    }

    if (!forceRegenerate) {
      return; // Pending round already exists and doesn't need regeneration
    }

    db.prepare('DELETE FROM matches WHERE tournament_id = ? AND completed = 0').run(
      tournamentId
    );
  }

  const participants = db
    .prepare('SELECT * FROM tournament_participants WHERE tournament_id = ?')
    .all(tournamentId) as ParticipantRow[];

  const completedMatches = db
    .prepare('SELECT * FROM matches WHERE tournament_id = ? AND completed = 1 ORDER BY round_number ASC, court_number ASC')
    .all(tournamentId) as MatchRow[];

  const maxRoundRow = db
    .prepare('SELECT COALESCE(MAX(round_number), 0) as maxRound FROM matches WHERE tournament_id = ?')
    .get(tournamentId) as { maxRound: number };

  const nextRoundNumber = maxRoundRow.maxRound + 1;
  const generated = generateNextRound(
    participants,
    completedMatches,
    tournament.mode,
    tournament.courts
  );

  const insertMatch = db.prepare(`
    INSERT INTO matches (tournament_id, round_number, court_number, team1_p1, team1_p2, team2_p1, team2_p2)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  for (const gm of generated) {
    insertMatch.run(
      tournamentId,
      nextRoundNumber,
      gm.courtNumber,
      gm.team1[0],
      gm.team1[1],
      gm.team2[0],
      gm.team2[1]
    );
  }
}

function getFullTournamentPayload(tournamentId: number) {
  const tournament = db.prepare('SELECT * FROM tournaments WHERE id = ?').get(tournamentId);
  if (!tournament) return null;

  const participants = db
    .prepare('SELECT * FROM tournament_participants WHERE tournament_id = ? ORDER BY id ASC')
    .all(tournamentId) as ParticipantRow[];

  const matches = db
    .prepare(
      'SELECT * FROM matches WHERE tournament_id = ? ORDER BY round_number DESC, court_number ASC'
    )
    .all(tournamentId) as MatchRow[];

  const standings = computeTournamentStandings(participants, matches);

  return { tournament, participants, matches, standings };
}

export async function attemptSendTournamentTelegram(tournamentId: number): Promise<boolean> {
  const payload = getFullTournamentPayload(tournamentId);
  if (!payload) return false;
  const t = payload.tournament as {
    id: number;
    mode: 'americano' | 'mexicano';
    telegram_sent?: number;
    status: string;
  };
  if (t.status !== 'finished') return false;
  if (t.telegram_sent === 1) return true;

  try {
    const result = await sendTournamentToTelegram({
      tournamentId,
      mode: t.mode,
      standings: payload.standings,
      participants: payload.participants,
      matches: payload.matches,
    });
    if (result.resultsSent) {
      db.prepare('UPDATE tournaments SET telegram_sent = 1 WHERE id = ?').run(tournamentId);
      broadcastSync('telegram_sent');
      return true;
    }
  } catch (err) {
    console.error(`[Tournament ${tournamentId} TG] Error:`, err);
  }
  return false;
}

function checkUnsentFinishedTournaments(): void {
  try {
    const unsent = db
      .prepare(
        `SELECT id FROM tournaments
         WHERE status = 'finished' AND telegram_sent = 0
           AND finished_at >= datetime('now', '-24 hours')
         ORDER BY id DESC LIMIT 1`
      )
      .get() as { id: number } | undefined;

    if (unsent) {
      console.log(`[Telegram Auto-Sync] Found unsent finished tournament #${unsent.id}. Retrying...`);
      attemptSendTournamentTelegram(unsent.id).catch((err) =>
        console.error(`[Telegram Auto-Sync] Failed for #${unsent.id}:`, err)
      );
    }
  } catch (err) {
    console.error('[Telegram Auto-Sync] Check error:', err);
  }
}

// --- Active Tournament Endpoints ---
app.get('/api/tournaments/active', (_req, res) => {
  const active = db
    .prepare("SELECT id FROM tournaments WHERE status = 'active' ORDER BY id DESC LIMIT 1")
    .get() as { id: number } | undefined;

  if (!active) {
    res.json({ activeTournament: null });
    return;
  }

  res.json({ activeTournament: getFullTournamentPayload(active.id) });
});

app.post('/api/tournaments', (req, res) => {
  const existing = db
    .prepare("SELECT id FROM tournaments WHERE status = 'active' LIMIT 1")
    .get();
  if (existing) {
    res.status(409).json({ error: 'Уже есть активный незавершённый турнир' });
    return;
  }

  const mode = req.body?.mode === 'mexicano' ? 'mexicano' : 'americano';
  const courts = Number(req.body?.courts) === 2 ? 2 : 1;
  const pointsPerGame = Number(req.body?.pointsPerGame) || 24;
  const playerIds: number[] = Array.isArray(req.body?.playerIds) ? req.body.playerIds : [];
  const guestNames: string[] = Array.isArray(req.body?.guestNames)
    ? req.body.guestNames
        .map((g: unknown) => String(g || '').trim())
        .filter((g: string) => g.length > 0)
    : [];

  const totalCount = playerIds.length + guestNames.length;
  if (totalCount < 4) {
    res.status(400).json({ error: 'Выберите минимум 4 участников для старта турнира' });
    return;
  }

  const createTx = db.transaction(() => {
    const season = getSeasonLabel(new Date());
    const tInfo = db
      .prepare(
        'INSERT INTO tournaments (mode, points_per_game, courts, status, season) VALUES (?, ?, ?, ?, ?)'
      )
      .run(mode, pointsPerGame, courts, 'active', season);
    const tournamentId = Number(tInfo.lastInsertRowid);

    const insertParticipant = db.prepare(`
      INSERT INTO tournament_participants (tournament_id, player_id, display_name, is_guest, status, joined_round)
      VALUES (?, ?, ?, ?, 'active', 1)
    `);

    const getPlayer = db.prepare('SELECT id, name FROM players WHERE id = ?');
    for (const pid of playerIds) {
      const p = getPlayer.get(pid) as { id: number; name: string } | undefined;
      if (p) {
        insertParticipant.run(tournamentId, p.id, p.name, 0);
      }
    }

    for (const gName of guestNames) {
      insertParticipant.run(tournamentId, null, gName, 1);
    }

    syncPendingRound(tournamentId, true);
    return tournamentId;
  });

  const newId = createTx();
  broadcastSync('tournament_started');
  res.json({ activeTournament: getFullTournamentPayload(newId) });
});

// Update court count or mode mid-tournament
app.patch('/api/tournaments/:id/settings', (req, res) => {
  const tournamentId = Number(req.params.id);
  const courts = req.body?.courts !== undefined ? (Number(req.body.courts) === 2 ? 2 : 1) : undefined;
  const mode =
    req.body?.mode === 'americano' || req.body?.mode === 'mexicano'
      ? req.body.mode
      : undefined;

  if (courts !== undefined) {
    db.prepare('UPDATE tournaments SET courts = ? WHERE id = ? AND status = ?').run(
      courts,
      tournamentId,
      'active'
    );
  }
  if (mode !== undefined) {
    db.prepare('UPDATE tournaments SET mode = ? WHERE id = ? AND status = ?').run(
      mode,
      tournamentId,
      'active'
    );
  }

  syncPendingRound(tournamentId, true);
  broadcastSync('settings_updated');
  res.json({ activeTournament: getFullTournamentPayload(tournamentId) });
});

// Add latecomer (registered player OR tournament-only guest) mid-tournament
app.post('/api/tournaments/:id/participants', (req, res) => {
  const tournamentId = Number(req.params.id);
  const playerId = req.body?.playerId ? Number(req.body.playerId) : null;
  const guestName = String(req.body?.guestName || '').trim();

  const maxCompleted = db
    .prepare(
      'SELECT COALESCE(MAX(round_number), 0) as r FROM matches WHERE tournament_id = ? AND completed = 1'
    )
    .get(tournamentId) as { r: number };
  const joinedRound = maxCompleted.r + 1;

  if (playerId) {
    const already = db
      .prepare(
        'SELECT id, status FROM tournament_participants WHERE tournament_id = ? AND player_id = ?'
      )
      .get(tournamentId, playerId) as { id: number; status: string } | undefined;

    if (already) {
      if (already.status !== 'active') {
        db.prepare("UPDATE tournament_participants SET status = 'active' WHERE id = ?").run(
          already.id
        );
        syncPendingRound(tournamentId, true);
        broadcastSync('participant_resumed');
        res.json({ activeTournament: getFullTournamentPayload(tournamentId) });
        return;
      }
      res.status(409).json({ error: 'Этот игрок уже участвует в турнире' });
      return;
    }

    const p = db.prepare('SELECT id, name FROM players WHERE id = ?').get(playerId) as
      | { id: number; name: string }
      | undefined;
    if (!p) {
      res.status(404).json({ error: 'Игрок не найден' });
      return;
    }

    db.prepare(
      `INSERT INTO tournament_participants (tournament_id, player_id, display_name, is_guest, status, joined_round)
       VALUES (?, ?, ?, 0, 'active', ?)`
    ).run(tournamentId, p.id, p.name, joinedRound);
  } else if (guestName.length >= 2) {
    db.prepare(
      `INSERT INTO tournament_participants (tournament_id, player_id, display_name, is_guest, status, joined_round)
       VALUES (?, NULL, ?, 1, 'active', ?)`
    ).run(tournamentId, guestName, joinedRound);
  } else {
    res.status(400).json({ error: 'Укажите игрока или имя гостя (от 2 символов)' });
    return;
  }

  syncPendingRound(tournamentId, true);
  broadcastSync('participant_added');
  res.json({ activeTournament: getFullTournamentPayload(tournamentId) });
});

// Pause, resume, or remove a participant mid-tournament
app.patch('/api/tournaments/:id/participants/:participantId', (req, res) => {
  const tournamentId = Number(req.params.id);
  const participantId = Number(req.params.participantId);
  const status = req.body?.status as 'active' | 'paused' | 'removed';

  if (!['active', 'paused', 'removed'].includes(status)) {
    res.status(400).json({ error: 'Некорректный статус участника' });
    return;
  }

  const updateTx = db.transaction(() => {
    // Remove unplayed pending matches first in case this participant was assigned to one
    const pendingMatches = db
      .prepare('SELECT * FROM matches WHERE tournament_id = ? AND completed = 0')
      .all(tournamentId) as MatchRow[];

    if (pendingMatches.length > 0) {
      const pendingRound = pendingMatches[0].round_number;
      const completedInSameRound = db
        .prepare(
          'SELECT COUNT(*) as cnt FROM matches WHERE tournament_id = ? AND round_number = ? AND completed = 1'
        )
        .get(tournamentId, pendingRound) as { cnt: number };

      if (completedInSameRound.cnt === 0) {
        db.prepare('DELETE FROM matches WHERE tournament_id = ? AND completed = 0').run(
          tournamentId
        );
      }
    }

    if (status === 'removed') {
      const playedCount = db
        .prepare(
          `SELECT COUNT(*) as cnt FROM matches
           WHERE tournament_id = ? AND (team1_p1 = ? OR team1_p2 = ? OR team2_p1 = ? OR team2_p2 = ?)`
        )
        .get(
          tournamentId,
          participantId,
          participantId,
          participantId,
          participantId
        ) as { cnt: number };

      if (playedCount.cnt === 0) {
        db.prepare('DELETE FROM tournament_participants WHERE id = ? AND tournament_id = ?').run(
          participantId,
          tournamentId
        );
      } else {
        db.prepare(
          "UPDATE tournament_participants SET status = 'removed' WHERE id = ? AND tournament_id = ?"
        ).run(participantId, tournamentId);
      }
    } else {
      db.prepare(
        'UPDATE tournament_participants SET status = ? WHERE id = ? AND tournament_id = ?'
      ).run(status, participantId, tournamentId);
    }

    syncPendingRound(tournamentId, true);
  });

  updateTx();
  broadcastSync('participant_status_changed');
  res.json({ activeTournament: getFullTournamentPayload(tournamentId) });
});

// Record or edit a match score
app.post('/api/tournaments/:id/matches/:matchId/score', (req, res) => {
  const tournamentId = Number(req.params.id);
  const matchId = Number(req.params.matchId);
  const score1 = Number(req.body?.score1);
  const score2 = Number(req.body?.score2);

  if (
    !Number.isInteger(score1) ||
    !Number.isInteger(score2) ||
    score1 < 0 ||
    score2 < 0 ||
    score1 > 99 ||
    score2 > 99
  ) {
    res.status(400).json({ error: 'Введите корректный счёт' });
    return;
  }

  const match = db
    .prepare('SELECT * FROM matches WHERE id = ? AND tournament_id = ?')
    .get(matchId, tournamentId) as MatchRow | undefined;

  if (!match) {
    res.status(404).json({ error: 'Матч не найден' });
    return;
  }

  const wasAlreadyCompleted = match.completed === 1;

  const scoreTx = db.transaction(() => {
    db.prepare('UPDATE matches SET score1 = ?, score2 = ?, completed = 1 WHERE id = ?').run(
      score1,
      score2,
      matchId
    );

    // If a past match was edited, refresh any unplayed round (important for Mexicano rankings!)
    // If a new match was just completed, generate the next round once all courts in this round are done
    syncPendingRound(tournamentId, wasAlreadyCompleted);
  });

  scoreTx();
  broadcastSync('score_saved');
  res.json({ activeTournament: getFullTournamentPayload(tournamentId) });
});

// Manually reshuffle current unplayed round
app.post('/api/tournaments/:id/reshuffle', (req, res) => {
  const tournamentId = Number(req.params.id);
  syncPendingRound(tournamentId, true);
  broadcastSync('round_reshuffled');
  res.json({ activeTournament: getFullTournamentPayload(tournamentId) });
});

// Cancel an active tournament without saving stats
app.post('/api/tournaments/:id/cancel', (req, res) => {
  const tournamentId = Number(req.params.id);
  db.prepare("DELETE FROM tournaments WHERE id = ? AND status = 'active'").run(tournamentId);
  broadcastSync('tournament_cancelled');
  res.json({ ok: true });
});

// Finish tournament -> award average score (Ср. балл) -> send to Telegram + AI Humor
app.post('/api/tournaments/:id/finish', (req, res) => {
  const tournamentId = Number(req.params.id);
  const tournament = db
    .prepare("SELECT * FROM tournaments WHERE id = ? AND status = 'active'")
    .get(tournamentId) as
    | { id: number; mode: 'americano' | 'mexicano' }
    | undefined;

  if (!tournament) {
    res.status(404).json({ error: 'Активный турнир не найден' });
    return;
  }

  const completedCount = db
    .prepare('SELECT COUNT(*) as cnt FROM matches WHERE tournament_id = ? AND completed = 1')
    .get(tournamentId) as { cnt: number };

  if (completedCount.cnt === 0) {
    res.status(400).json({
      error: 'Сыграйте хотя бы 1 матч перед завершением (или нажмите «Отменить турнир»)',
    });
    return;
  }

  const finishTx = db.transaction(() => {
    // Discard any unplayed pending matches
    db.prepare('DELETE FROM matches WHERE tournament_id = ? AND completed = 0').run(
      tournamentId
    );

    const participants = db
      .prepare('SELECT * FROM tournament_participants WHERE tournament_id = ?')
      .all(tournamentId) as ParticipantRow[];

    const matches = db
      .prepare('SELECT * FROM matches WHERE tournament_id = ? AND completed = 1 ORDER BY round_number ASC, court_number ASC')
      .all(tournamentId) as MatchRow[];

    const standings = computeTournamentStandings(participants, matches);
    const updateParticipant = db.prepare(
      'UPDATE tournament_participants SET final_place = ?, points_awarded = ? WHERE id = ?'
    );

    for (const st of standings) {
      const pts =
        !st.isGuest && st.gamesPlayed > 0 ? Number(st.avgPoints.toFixed(2)) : 0;
      updateParticipant.run(st.place, pts, st.participantId);
    }

    const now = new Date();
    const season = getSeasonLabel(now);
    db.prepare(
      "UPDATE tournaments SET status = 'finished', season = ?, finished_at = ? WHERE id = ?"
    ).run(season, now.toISOString(), tournamentId);

    return { participants, matches, standings };
  });

  const { participants, matches, standings } = finishTx();
  createDatabaseBackup(`finish-t${tournamentId}`);
  broadcastSync('tournament_finished');

  // Send Telegram report + OpenRouter sarcastic commentary in background with automatic retries
  (async () => {
    // Attempt 1: immediate
    const ok1 = await attemptSendTournamentTelegram(tournamentId);
    if (ok1) return;

    // Attempt 2: after 8s
    await new Promise((r) => setTimeout(r, 8_000));
    const ok2 = await attemptSendTournamentTelegram(tournamentId);
    if (ok2) return;

    // Attempt 3: after 25s
    await new Promise((r) => setTimeout(r, 25_000));
    await attemptSendTournamentTelegram(tournamentId);
  })().catch((err) => console.error('[Finish TG Background]', err));

  res.json({ finishedTournament: getFullTournamentPayload(tournamentId) });
});

// --- Leaderboard (Seasonal + All-Time, Mild Positive Points) ---
app.get('/api/leaderboard', (req, res) => {
  const currentSeason = getSeasonLabel(new Date());
  const dbSeasons = db
    .prepare(
      "SELECT DISTINCT season FROM tournaments WHERE status = 'finished' ORDER BY finished_at DESC"
    )
    .all() as Array<{ season: string }>;

  const seasonSet = new Set<string>([currentSeason, ...dbSeasons.map((s) => s.season)]);
  const availableSeasons = Array.from(seasonSet);

  const requestedSeason = String(req.query.season || currentSeason);
  const selectedSeason =
    requestedSeason === 'all' || seasonSet.has(requestedSeason)
      ? requestedSeason
      : currentSeason;

  const tournamentFilterSql =
    selectedSeason === 'all'
      ? "t.status = 'finished'"
      : "t.status = 'finished' AND t.season = ?";
  const params = selectedSeason === 'all' ? [] : [selectedSeason];

  const tCountRow = db
    .prepare(`SELECT COUNT(*) as cnt FROM tournaments t WHERE ${tournamentFilterSql}`)
    .get(...params) as { cnt: number };

  const allPlayers = db
    .prepare('SELECT id, name FROM players ORDER BY name COLLATE NOCASE ASC')
    .all() as Array<{ id: number; name: string }>;

  // Fetch tournament finishes for registered players
  const participations = db
    .prepare(
      `SELECT tp.player_id, tp.tournament_id, tp.final_place, tp.points_awarded,
              t.mode, t.finished_at, t.season, tp.id as participant_id
       FROM tournament_participants tp
       JOIN tournaments t ON t.id = tp.tournament_id
       WHERE tp.player_id IS NOT NULL AND tp.final_place IS NOT NULL AND ${tournamentFilterSql}
       ORDER BY t.finished_at DESC`
    )
    .all(...params) as Array<{
    player_id: number;
    tournament_id: number;
    final_place: number;
    points_awarded: number;
    mode: string;
    finished_at: string;
    season: string;
    participant_id: number;
  }>;

  // Fetch completed matches in those tournaments for game count & win rate
  const matchesInPeriod = db
    .prepare(
      `SELECT m.*, tp1.player_id as p11, tp2.player_id as p12, tp3.player_id as p21, tp4.player_id as p22
       FROM matches m
       JOIN tournaments t ON t.id = m.tournament_id
       JOIN tournament_participants tp1 ON tp1.id = m.team1_p1
       JOIN tournament_participants tp2 ON tp2.id = m.team1_p2
       JOIN tournament_participants tp3 ON tp3.id = m.team2_p1
       JOIN tournament_participants tp4 ON tp4.id = m.team2_p2
       WHERE m.completed = 1 AND ${tournamentFilterSql}`
    )
    .all(...params) as Array<{
    score1: number;
    score2: number;
    p11: number | null;
    p12: number | null;
    p21: number | null;
    p22: number | null;
  }>;

  const statsByPlayer = new Map<
    number,
    {
      playerId: number;
      name: string;
      points: number;
      tournamentsPlayed: number;
      winsFirstPlace: number;
      gamesPlayed: number;
      gameWins: number;
      pointsFor: number;
      breakdown: Array<{
        tournamentId: number;
        finishedAt: string;
        mode: string;
        place: number;
        pointsAwarded: number;
      }>;
    }
  >();

  for (const p of allPlayers) {
    statsByPlayer.set(p.id, {
      playerId: p.id,
      name: p.name,
      points: 0,
      tournamentsPlayed: 0,
      winsFirstPlace: 0,
      gamesPlayed: 0,
      gameWins: 0,
      pointsFor: 0,
      breakdown: [],
    });
  }

  for (const part of participations) {
    const st = statsByPlayer.get(part.player_id);
    if (!st) continue;
    st.points += part.points_awarded || 0;
    st.tournamentsPlayed += 1;
    if (part.final_place === 1) st.winsFirstPlace += 1;
    st.breakdown.push({
      tournamentId: part.tournament_id,
      finishedAt: part.finished_at,
      mode: part.mode,
      place: part.final_place,
      pointsAwarded: part.points_awarded || 0,
    });
  }

  for (const m of matchesInPeriod) {
    for (const pid of [m.p11, m.p12]) {
      if (!pid || !statsByPlayer.has(pid)) continue;
      const st = statsByPlayer.get(pid)!;
      st.gamesPlayed += 1;
      st.pointsFor += m.score1;
      if (m.score1 > m.score2) st.gameWins += 1;
    }
    for (const pid of [m.p21, m.p22]) {
      if (!pid || !statsByPlayer.has(pid)) continue;
      const st = statsByPlayer.get(pid)!;
      st.gamesPlayed += 1;
      st.pointsFor += m.score2;
      if (m.score2 > m.score1) st.gameWins += 1;
    }
  }

  const allEntries = Array.from(statsByPlayer.values()).map((s) => {
    const cleanPoints = Number(s.points.toFixed(2));
    return {
      ...s,
      points: cleanPoints,
      avgTournamentPoints:
        s.tournamentsPlayed > 0
          ? Number((cleanPoints / s.tournamentsPlayed).toFixed(2))
          : 0,
      winRate: s.gamesPlayed > 0 ? Math.round((s.gameWins / s.gamesPlayed) * 100) : 0,
      avgGameScore:
        s.gamesPlayed > 0 ? Number((s.pointsFor / s.gamesPlayed).toFixed(2)) : 0,
    };
  });

  const activeLeaderboard = allEntries
    .filter((e) => e.tournamentsPlayed > 0)
    .sort((a, b) => {
      if (b.points !== a.points) return b.points - a.points;
      if (b.avgTournamentPoints !== a.avgTournamentPoints) {
        return b.avgTournamentPoints - a.avgTournamentPoints;
      }
      if (b.winsFirstPlace !== a.winsFirstPlace) {
        return b.winsFirstPlace - a.winsFirstPlace;
      }
      return b.avgGameScore - a.avgGameScore;
    });

  const inactivePlayers = allEntries.filter((e) => e.tournamentsPlayed === 0);

  res.json({
    currentSeason,
    availableSeasons,
    selectedSeason,
    tournamentCount: tCountRow.cnt,
    leaderboard: activeLeaderboard,
    inactivePlayers,
  });
});

// --- Pair Stats & History Endpoints ---
app.get('/api/stats', (req, res) => {
  const season = String(req.query.season || 'all');
  const filterSql =
    season === 'all' ? "t.status = 'finished'" : "t.status = 'finished' AND t.season = ?";
  const params = season === 'all' ? [] : [season];

  const rows = db
    .prepare(
      `SELECT m.score1, m.score2,
              p1.id as t1p1_id, p1.name as t1p1_name,
              p2.id as t1p2_id, p2.name as t1p2_name,
              p3.id as t2p1_id, p3.name as t2p1_name,
              p4.id as t2p2_id, p4.name as t2p2_name
       FROM matches m
       JOIN tournaments t ON t.id = m.tournament_id
       JOIN tournament_participants tp1 ON tp1.id = m.team1_p1
       JOIN tournament_participants tp2 ON tp2.id = m.team1_p2
       JOIN tournament_participants tp3 ON tp3.id = m.team2_p1
       JOIN tournament_participants tp4 ON tp4.id = m.team2_p2
       LEFT JOIN players p1 ON p1.id = tp1.player_id
       LEFT JOIN players p2 ON p2.id = tp2.player_id
       LEFT JOIN players p3 ON p3.id = tp3.player_id
       LEFT JOIN players p4 ON p4.id = tp4.player_id
       WHERE m.completed = 1 AND ${filterSql}`
    )
    .all(...params) as Array<{
    score1: number;
    score2: number;
    t1p1_id: number | null;
    t1p1_name: string | null;
    t1p2_id: number | null;
    t1p2_name: string | null;
    t2p1_id: number | null;
    t2p1_name: string | null;
    t2p2_id: number | null;
    t2p2_name: string | null;
  }>;

  const teamGames: Array<{
    p1Id: number;
    p1Name: string;
    p2Id: number;
    p2Name: string;
    myScore: number;
    oppScore: number;
  }> = [];

  for (const r of rows) {
    if (r.t1p1_id && r.t1p2_id && r.t1p1_id !== r.t1p2_id) {
      teamGames.push({
        p1Id: r.t1p1_id,
        p1Name: r.t1p1_name!,
        p2Id: r.t1p2_id,
        p2Name: r.t1p2_name!,
        myScore: r.score1,
        oppScore: r.score2,
      });
    }
    if (r.t2p1_id && r.t2p2_id && r.t2p1_id !== r.t2p2_id) {
      teamGames.push({
        p1Id: r.t2p1_id,
        p1Name: r.t2p1_name!,
        p2Id: r.t2p2_id,
        p2Name: r.t2p2_name!,
        myScore: r.score2,
        oppScore: r.score1,
      });
    }
  }

  const analytics = computePairAnalytics(teamGames, 3);
  res.json({
    minGames: 3,
    totalMatches: rows.length,
    ...analytics,
  });
});

app.get('/api/tournaments/history', (_req, res) => {
  const tournaments = db
    .prepare(
      `SELECT t.*,
              (SELECT COUNT(*) FROM matches m WHERE m.tournament_id = t.id AND m.completed = 1) as games_count
       FROM tournaments t
       WHERE t.status = 'finished'
       ORDER BY t.finished_at DESC`
    )
    .all() as Array<{ id: number; [k: string]: unknown }>;

  const getPodium = db.prepare(
    `SELECT display_name, final_place, is_guest, points_awarded
     FROM tournament_participants
     WHERE tournament_id = ? AND final_place IS NOT NULL
     ORDER BY final_place ASC
     LIMIT 3`
  );

  const history = tournaments.map((t) => ({
    ...t,
    podium: getPodium.all(t.id),
  }));

  res.json({ history });
});

app.get('/api/tournaments/:id', (req, res) => {
  const payload = getFullTournamentPayload(Number(req.params.id));
  if (!payload) {
    res.status(404).json({ error: 'Турнир не найден' });
    return;
  }
  res.json({ tournamentDetail: payload });
});

app.post('/api/tournaments/:id/resend-telegram', async (req, res) => {
  const tournamentId = Number(req.params.id);
  const payload = getFullTournamentPayload(tournamentId);
  if (!payload) {
    res.status(404).json({ error: 'Турнир не найден' });
    return;
  }
  const t = payload.tournament as { mode: 'americano' | 'mexicano' };
  const result = await sendTournamentToTelegram({
    tournamentId,
    mode: t.mode,
    standings: payload.standings,
    participants: payload.participants,
    matches: payload.matches,
  });

  if (result.resultsSent) {
    db.prepare('UPDATE tournaments SET telegram_sent = 1 WHERE id = ?').run(tournamentId);
    broadcastSync('telegram_sent');
    res.json({ ok: true, humorCount: result.humorCount });
    return;
  }
  res.status(500).json({ error: result.error || 'Ошибка отправки в Telegram' });
});

app.delete('/api/tournaments/:id', (req, res) => {
  const tournamentId = Number(req.params.id);
  createDatabaseBackup(`before-delete-t${tournamentId}`);
  db.prepare('DELETE FROM tournaments WHERE id = ?').run(tournamentId);
  broadcastSync('tournament_deleted');
  res.json({ ok: true });
});

app.post('/api/reset', (req, res) => {
  const confirm = String(req.body?.confirm || '').trim().toLocaleUpperCase('ru-RU');
  if (confirm !== 'СБРОС') {
    res.status(400).json({ error: 'Введите слово СБРОС, чтобы стереть клуб' });
    return;
  }
  try {
    const result = resetClubData();
    clearTelegramDiscussionMemory();
    broadcastSync('club_reset');
    res.json({
      ok: true,
      backupFile: path.basename(result.backupFile),
      deleted: result.deleted,
    });
  } catch (err) {
    console.error('[Reset] Failed:', err);
    const message =
      err instanceof Error && err.message.startsWith('Не удалось')
        ? err.message
        : 'Не удалось очистить базу';
    res.status(500).json({ error: message });
  }
});

app.post('/api/telegram/test', async (_req, res) => {
  const result = await sendTestIntegrationPing();
  if (result.telegramOk) {
    res.json(result);
    return;
  }
  res.status(500).json({ error: result.error || 'Не удалось отправить тестовое сообщение' });
});

// --- Serve Production React Build ---
const clientDist = path.resolve(process.cwd(), 'dist', 'client');
if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) {
      next();
      return;
    }
    res.sendFile(path.join(clientDist, 'index.html'));
  });
}

app.listen(PORT, '0.0.0.0', () => {
  console.log(`🎾 Padel Club server running on http://0.0.0.0:${PORT}`);
  startTelegramChatListener();
  checkUnsentFinishedTournaments();
  setInterval(checkUnsentFinishedTournaments, 2 * 60 * 1000);
});
