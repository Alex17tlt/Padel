#!/bin/bash
set -u
docker exec -i padel-club node << 'NODE'
const Database = require('better-sqlite3');
const db = new Database('/app/data/padel.db');
const players = db.prepare('SELECT COUNT(*) AS n FROM players').get();
const tournaments = db.prepare(`
  SELECT id, status, mode, telegram_sent, finished_at
  FROM tournaments
  ORDER BY id DESC
  LIMIT 8
`).all();
const windowRow = db.prepare('SELECT tournament_id, results_sent_at FROM telegram_discussion_window WHERE id = 1').get();
const commentary = db.prepare('SELECT COUNT(*) AS n FROM commentary_history').get();
console.log(JSON.stringify({ players, tournaments, windowRow: windowRow || null, commentary }, null, 2));
NODE
