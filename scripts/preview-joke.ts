import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { db } from '../server/db.js';
import {
  computeTournamentStandings,
  generateNextRound,
  type MatchRow,
  type ParticipantRow,
} from '../server/engine.js';
import {
  buildResultsHtml,
  previewTournamentHumor,
  sendTelegramDirect,
} from '../server/telegram.js';

/**
 * Builds an unsaved 10-game Americano, asks the usual commentator for a joke,
 * and sends both only to a private Telegram chat.
 *
 *   npm run joke:preview
 *
 * Nothing is written: no tournament, no matches, no joke usage, no chat history.
 */

const PREVIEW_CHAT_ID = '995863310';
const GAME_COUNT = 10;
const POINTS_PER_GAME = 24;
const MODE = 'americano' as const;

function rosterFromDatabase(): string[] {
  const rows = db.prepare('SELECT name FROM players ORDER BY name COLLATE NOCASE ASC').all() as Array<{
    name: string;
  }>;
  return rows.map((row) => row.name.trim()).filter((name) => name.length > 0);
}

function rosterFromInsideJokes(): string[] {
  const filePath = path.resolve(process.cwd(), 'config', 'inside-jokes.md');
  const text = fs.readFileSync(filePath, 'utf8');
  const names: string[] = [];

  for (const rawLine of text.split(/\r?\n/)) {
    const heading = rawLine.trim().match(/^##\s+(.+)$/);
    if (!heading) continue;
    const title = heading[1].replace(/:$/, '').trim();
    const norm = title.toLowerCase().replace(/ё/g, 'е');
    if (norm.includes('общ') || norm.includes('атмосфер') || norm.includes('клуб')) continue;
    const display = title.split('(')[0].trim();
    if (display.length >= 2) names.push(display);
  }

  return names;
}

function loadRoster(): { names: string[]; source: string } {
  const registered = rosterFromDatabase();
  if (registered.length >= 4) {
    return { names: registered, source: 'игроки клуба' };
  }
  const fromJokes = rosterFromInsideJokes();
  if (fromJokes.length < 4) {
    throw new Error('Нужно минимум 4 игрока: в базе их меньше, и в config/inside-jokes.md тоже.');
  }
  return { names: fromJokes, source: 'имена из config/inside-jokes.md' };
}

function toParticipants(names: string[]): ParticipantRow[] {
  return names.map((name, index) => ({
    id: index + 1,
    tournament_id: 0,
    player_id: null,
    display_name: name,
    is_guest: 0,
    status: 'active' as const,
    joined_round: 1,
    final_place: null,
    points_awarded: null,
  }));
}

function randomSplit(): [number, number] {
  const score1 = Math.floor(Math.random() * (POINTS_PER_GAME + 1));
  return [score1, POINTS_PER_GAME - score1];
}

function buildMockMatches(participants: ParticipantRow[]): MatchRow[] {
  const matches: MatchRow[] = [];

  for (let round = 1; round <= GAME_COUNT; round++) {
    const generated = generateNextRound(participants, matches, MODE, 1);
    if (generated.length !== 1) {
      throw new Error(`Раунд ${round}: ожидалась одна игра, собрано ${generated.length}.`);
    }

    const game = generated[0];
    const [score1, score2] = randomSplit();
    matches.push({
      id: round,
      tournament_id: 0,
      round_number: round,
      court_number: game.courtNumber,
      team1_p1: game.team1[0],
      team1_p2: game.team1[1],
      team2_p1: game.team2[0],
      team2_p2: game.team2[1],
      score1,
      score2,
      completed: 1,
    });
  }

  return matches;
}

function assertEveryonePlayed(participants: ParticipantRow[], matches: MatchRow[]): void {
  const played = new Set<number>();
  for (const match of matches) {
    played.add(match.team1_p1);
    played.add(match.team1_p2);
    played.add(match.team2_p1);
    played.add(match.team2_p2);
  }
  const missing = participants.filter((player) => !played.has(player.id));
  if (missing.length > 0) {
    throw new Error(
      `Не все игроки попали в 10 игр: ${missing.map((player) => player.display_name).join(', ')}`
    );
  }
}

const roster = loadRoster();
const participants = toParticipants(roster.names);
const matches = buildMockMatches(participants);
assertEveryonePlayed(participants, matches);
const standings = computeTournamentStandings(participants, matches);

console.log(`Состав (${roster.source}): ${roster.names.join(', ')}`);
console.log('');
for (const row of standings) {
  console.log(
    `${row.place}. ${row.displayName} — ${row.avgPoints.toFixed(2)} ср. (${row.wins}В/${row.draws}Н/${row.losses}П, мячи ${row.pointsFor}:${row.pointsAgainst})`
  );
}

const humor = await previewTournamentHumor({
  mode: MODE,
  standings,
  participants,
  matches,
});

if (humor.messages.length === 0) {
  throw new Error('Комментатор не вернул шутку. Проверьте OPENROUTER_API_KEY в .env.');
}

console.log('');
for (const line of humor.messages) {
  console.log(`🎙 ${line}`);
}

const resultsHtml = [
  '🧪 <i>Тестовая генерация. Турнир и шутка нигде не сохраняются.</i>',
  '',
  buildResultsHtml(MODE, standings, matches.length),
].join('\n');

try {
  await sendTelegramDirect(PREVIEW_CHAT_ID, resultsHtml, 'HTML');
  for (const line of humor.messages) {
    await sendTelegramDirect(PREVIEW_CHAT_ID, `🎙 ${line}`);
  }
} catch (err) {
  const message = err instanceof Error ? err.message : String(err);
  if (/can't initiate conversation|bot was blocked|chat not found/i.test(message)) {
    throw new Error(
      `Не удалось написать в личку ${PREVIEW_CHAT_ID}. Откройте бота в Telegram и нажмите Start, затем запустите скрипт ещё раз.\n${message}`
    );
  }
  throw err;
}

console.log('');
console.log(`Отправлено в личку ${PREVIEW_CHAT_ID}. В базу ничего не записано.`);
