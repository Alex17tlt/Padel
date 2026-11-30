import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tempDb = path.join(os.tmpdir(), `padel-reset-check-${process.pid}.db`);
for (const suffix of ['', '-wal', '-shm']) {
  fs.rmSync(tempDb + suffix, { force: true });
}

process.env.PADEL_DB_PATH = tempDb;

const backupDir = path.resolve('data', 'backups');
const before = new Set(fs.existsSync(backupDir) ? fs.readdirSync(backupDir) : []);

const { db, resetClubData } = await import('../server/db.js');

db.prepare('INSERT INTO players (name) VALUES (?)').run('Тест');
const tournament = db
  .prepare(
    `INSERT INTO tournaments (mode, points_per_game, courts, status, season)
     VALUES ('americano', 24, 1, 'finished', 'I/2026')`
  )
  .run();
db.prepare(
  `INSERT INTO tournament_participants (tournament_id, player_id, display_name)
   VALUES (?, ?, ?)`
).run(tournament.lastInsertRowid, 1, 'Тест');
db.prepare(
  `INSERT INTO joke_usage (fact_key, fact_text, times_used) VALUES ('k', 'шутка', 2)`
).run();
db.prepare(
  `INSERT INTO commentary_history (messages_json, used_keys_json) VALUES ('[]', '[]')`
).run();
db.prepare(
  `INSERT INTO telegram_discussion_window (id, tournament_id, results_sent_at)
   VALUES (1, ?, datetime('now'))`
).run(tournament.lastInsertRowid);

const result = resetClubData();
const counts = db
  .prepare(
    `SELECT
       (SELECT COUNT(*) FROM players) AS players,
       (SELECT COUNT(*) FROM tournaments) AS tournaments,
       (SELECT COUNT(*) FROM tournament_participants) AS participants,
       (SELECT COUNT(*) FROM matches) AS matches,
       (SELECT COUNT(*) FROM joke_usage) AS jokes,
       (SELECT COUNT(*) FROM commentary_history) AS commentary,
       (SELECT COUNT(*) FROM telegram_discussion_window) AS windows`
  )
  .get() as Record<string, number>;

const nextPlayer = db.prepare('INSERT INTO players (name) VALUES (?)').run('Снова');

if (!fs.existsSync(result.backupFile)) {
  throw new Error('backup file missing');
}
if (result.deleted.players !== 1 || result.deleted.tournaments !== 1) {
  throw new Error(`unexpected deleted counts: ${JSON.stringify(result.deleted)}`);
}
for (const [table, count] of Object.entries(counts)) {
  if (count !== 0) throw new Error(`${table} still has ${count} rows`);
}
if (Number(nextPlayer.lastInsertRowid) !== 1) {
  throw new Error(`expected fresh player id 1, got ${nextPlayer.lastInsertRowid}`);
}

db.close();
for (const suffix of ['', '-wal', '-shm']) {
  fs.rmSync(tempDb + suffix, { force: true });
}

const created = fs.readdirSync(backupDir).filter((name) => !before.has(name));
for (const name of created) {
  fs.rmSync(path.join(backupDir, name), { force: true });
}

console.log('reset check ok', counts, 'removed backups', created);
