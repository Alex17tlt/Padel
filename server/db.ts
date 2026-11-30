import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import {
  computeTournamentStandings,
  type MatchRow,
  type ParticipantRow,
} from './engine.js';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(BACKUP_DIR, { recursive: true });

const DB_PATH = process.env.PADEL_DB_PATH
  ? path.resolve(process.env.PADEL_DB_PATH)
  : path.join(DATA_DIR, 'padel.db');

export const db = new Database(DB_PATH);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

db.exec(`
  CREATE TABLE IF NOT EXISTS players (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS tournaments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    mode TEXT NOT NULL CHECK (mode IN ('americano', 'mexicano')),
    points_per_game INTEGER NOT NULL DEFAULT 24,
    courts INTEGER NOT NULL DEFAULT 1 CHECK (courts IN (1, 2)),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'finished')),
    season TEXT NOT NULL,
    telegram_sent INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    finished_at TEXT
  );

  CREATE TABLE IF NOT EXISTS tournament_participants (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
    player_id INTEGER REFERENCES players(id) ON DELETE SET NULL,
    display_name TEXT NOT NULL,
    is_guest INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'removed', 'paused')),
    joined_round INTEGER NOT NULL DEFAULT 1,
    final_place INTEGER,
    points_awarded REAL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS matches (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
    round_number INTEGER NOT NULL,
    court_number INTEGER NOT NULL DEFAULT 1,
    team1_p1 INTEGER NOT NULL REFERENCES tournament_participants(id) ON DELETE CASCADE,
    team1_p2 INTEGER NOT NULL REFERENCES tournament_participants(id) ON DELETE CASCADE,
    team2_p1 INTEGER NOT NULL REFERENCES tournament_participants(id) ON DELETE CASCADE,
    team2_p2 INTEGER NOT NULL REFERENCES tournament_participants(id) ON DELETE CASCADE,
    score1 INTEGER,
    score2 INTEGER,
    completed INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS joke_usage (
    fact_key TEXT PRIMARY KEY,
    fact_text TEXT NOT NULL,
    times_used INTEGER NOT NULL DEFAULT 0,
    last_used_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS commentary_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    messages_json TEXT NOT NULL,
    used_keys_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS telegram_discussion_window (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    tournament_id INTEGER NOT NULL,
    results_sent_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS telegram_recent_chat (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    author TEXT NOT NULL,
    text TEXT NOT NULL,
    message_id INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_tournaments_status ON tournaments(status);
  CREATE INDEX IF NOT EXISTS idx_tournaments_season ON tournaments(season);
  CREATE INDEX IF NOT EXISTS idx_participants_tournament ON tournament_participants(tournament_id);
  CREATE INDEX IF NOT EXISTS idx_matches_tournament ON matches(tournament_id);
`);

// Existing finished tournaments may still store place bonuses (+10/+8).
// Rewrite them to the tournament average score. Safe to run on every startup.
function recalculateAwardedPoints(): void {
  const tournaments = db
    .prepare("SELECT id FROM tournaments WHERE status = 'finished'")
    .all() as Array<{ id: number }>;
  if (tournaments.length === 0) return;

  const getParticipants = db.prepare(
    'SELECT * FROM tournament_participants WHERE tournament_id = ?'
  );
  const getMatches = db.prepare(
    'SELECT * FROM matches WHERE tournament_id = ? AND completed = 1'
  );
  const updatePoints = db.prepare(
    'UPDATE tournament_participants SET points_awarded = ? WHERE id = ?'
  );

  const tx = db.transaction(() => {
    for (const tournament of tournaments) {
      const participants = getParticipants.all(tournament.id) as ParticipantRow[];
      const matches = getMatches.all(tournament.id) as MatchRow[];
      const standings = computeTournamentStandings(participants, matches);
      for (const st of standings) {
        const pts =
          !st.isGuest && st.gamesPlayed > 0 ? Number(st.avgPoints.toFixed(2)) : 0;
        updatePoints.run(pts, st.participantId);
      }
    }
  });
  tx();
}

recalculateAwardedPoints();

export function getSeasonLabel(date: Date = new Date()): string {
  const month = date.getMonth();
  const year = date.getFullYear();
  const quarterNumerals = ['I', 'II', 'III', 'IV'];
  const q = quarterNumerals[Math.floor(month / 3)];
  return `${q}/${year}`;
}

export function createDatabaseBackup(reason: string): string | null {
  try {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const safeReason = reason.replace(/[^a-zA-Z0-9_-]/g, '_');
    const targetPath = path.join(BACKUP_DIR, `padel-${stamp}-${safeReason}.db`);
    db.prepare('VACUUM INTO ?').run(targetPath);

    const files = fs
      .readdirSync(BACKUP_DIR)
      .filter((f) => f.endsWith('.db'))
      .map((f) => ({
        name: f,
        fullPath: path.join(BACKUP_DIR, f),
        mtime: fs.statSync(path.join(BACKUP_DIR, f)).mtimeMs,
      }))
      .sort((a, b) => b.mtime - a.mtime);

    for (const old of files.slice(25)) {
      fs.unlinkSync(old.fullPath);
    }
    return targetPath;
  } catch (err) {
    console.error('[Backup] Failed to create DB snapshot:', err);
    return null;
  }
}

export function resetClubData(): {
  backupFile: string;
  deleted: { players: number; tournaments: number; matches: number };
} {
  const deleted = db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM players) AS players,
         (SELECT COUNT(*) FROM tournaments) AS tournaments,
         (SELECT COUNT(*) FROM matches) AS matches`
    )
    .get() as { players: number; tournaments: number; matches: number };

  const backupFile = createDatabaseBackup('before-full-reset');
  if (!backupFile) {
    throw new Error('Не удалось сделать резервную копию. Данные не тронуты.');
  }

  const wipe = db.transaction(() => {
    db.exec(`
      DELETE FROM matches;
      DELETE FROM tournament_participants;
      DELETE FROM tournaments;
      DELETE FROM players;
      DELETE FROM joke_usage;
      DELETE FROM commentary_history;
      DELETE FROM telegram_discussion_window;
      DELETE FROM telegram_recent_chat;
    `);
    const hasSequence = db
      .prepare(
        "SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = 'sqlite_sequence'"
      )
      .get();
    if (hasSequence) {
      db.exec('DELETE FROM sqlite_sequence');
    }
  });
  wipe();

  return { backupFile, deleted };
}
