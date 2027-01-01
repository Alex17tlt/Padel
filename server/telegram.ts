import crypto from 'node:crypto';
import dns from 'node:dns';
import fs from 'node:fs';
import path from 'node:path';
import { db } from './db.js';
import {
  computeTournamentStandings,
  MatchRow,
  ParticipantRow,
  StandingEntry,
} from './engine.js';

dns.setDefaultResultOrder('ipv4first');

function formatError(err: unknown): string {
  if (err instanceof Error) {
    const cause = (err as { cause?: unknown }).cause;
    if (cause) {
      const causeStr = cause instanceof Error ? cause.message : String(cause);
      return `${err.message} (cause: ${causeStr})`;
    }
    return err.message;
  }
  return String(err);
}

interface JokeFact {
  key: string;
  scope: 'general' | 'player';
  ownerNames: string[];
  ownerLabel: string;
  text: string;
}

interface TgUser {
  id: number;
  is_bot?: boolean;
  first_name?: string;
  last_name?: string;
  username?: string;
}

interface TgMessage {
  message_id: number;
  date: number;
  chat: { id: number };
  message_thread_id?: number;
  from?: TgUser;
  text?: string;
  caption?: string;
}

interface TgUpdate {
  update_id: number;
  message?: TgMessage;
}

let chatBufferTournamentId: number | null = null;
let recentChatBuffer: Array<{ author: string; text: string; messageId?: number }> = [];
let lastBotReplyAtMs = 0;
let pollingStarted = false;
let evalModelMissingLogged = false;

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeName(s: string): string {
  return s.toLowerCase().replace(/ё/g, 'е').trim();
}

function readConfigFile(filename: string, fallback: string): string {
  try {
    const filePath = path.resolve(process.cwd(), 'config', filename);
    if (fs.existsSync(filePath)) {
      return fs.readFileSync(filePath, 'utf-8').trim();
    }
  } catch (err) {
    console.warn(`[Config] Could not read ${filename}:`, err);
  }
  return fallback;
}

function parseInsideJokeCards(markdown: string): JokeFact[] {
  const withoutComments = markdown.replace(/<!--[\s\S]*?-->/g, '');
  const lines = withoutComments.split(/\r?\n/);

  let currentScope: 'general' | 'player' = 'general';
  let currentOwners: string[] = [];
  let currentLabel = 'Общее про клуб';

  const facts: JokeFact[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || /^#\s+/.test(line)) continue;

    const headingMatch = line.match(/^#{2,3}\s+(.+)$/);
    if (headingMatch) {
      const title = headingMatch[1].replace(/:$/, '').trim();
      const normTitle = normalizeName(title);
      if (
        normTitle.includes('общ') ||
        normTitle.includes('атмосфер') ||
        normTitle.includes('клуб')
      ) {
        currentScope = 'general';
        currentOwners = [];
        currentLabel = 'Общее про клуб';
      } else {
        currentScope = 'player';
        currentLabel = title;
        currentOwners = title
          .split(/[(),/]+/)
          .map((part) => normalizeName(part))
          .filter((part) => part.length >= 2);
      }
      continue;
    }

    const bulletMatch = line.match(/^[-*]\s+(.+)$/);
    if (bulletMatch) {
      const text = bulletMatch[1].trim();
      if (text.length < 4) continue;

      const hash = crypto
        .createHash('sha1')
        .update(normalizeName(text))
        .digest('hex')
        .slice(0, 12);

      facts.push({
        key: hash,
        scope: currentScope,
        ownerNames: [...currentOwners],
        ownerLabel: currentLabel,
        text,
      });
    }
  }

  return facts;
}

function selectFreshFactsForToday(participants: ParticipantRow[]): {
  offeredPromptBlock: string;
  idToFactMap: Map<string, JokeFact>;
  recentCommentariesBlock: string;
} {
  const rawMd = readConfigFile('inside-jokes.md', '');
  const allFacts = parseInsideJokeCards(rawMd);

  const recentLogs = db
    .prepare(
      'SELECT messages_json, used_keys_json FROM commentary_history ORDER BY id DESC LIMIT 3'
    )
    .all() as Array<{ messages_json: string; used_keys_json: string }>;

  const cooldownKeys = new Set<string>();
  const recentTextBlocks: string[] = [];

  recentLogs.forEach((row, idx) => {
    try {
      const keys = JSON.parse(row.used_keys_json) as string[];
      keys.forEach((k) => cooldownKeys.add(k));
    } catch {
      // ignore
    }
    try {
      const msgs = JSON.parse(row.messages_json) as string[];
      if (msgs.length > 0) {
        recentTextBlocks.push(`-${idx + 1}: «${msgs.join(' // ')}»`);
      }
    } catch {
      // ignore
    }
  });

  const recentCommentariesBlock =
    recentTextBlocks.length > 0
      ? recentTextBlocks.join('\n')
      : 'Прошлых комментариев пока нет.';

  if (allFacts.length === 0) {
    return {
      offeredPromptBlock: '',
      idToFactMap: new Map(),
      recentCommentariesBlock,
    };
  }

  const activeNames = participants
    .filter((p) => p.status !== 'removed')
    .map((p) => normalizeName(p.display_name));

  const relevantFacts = allFacts.filter((f) => {
    if (f.scope === 'general') return true;
    return f.ownerNames.some((owner) =>
      activeNames.some(
        (player) =>
          player === owner ||
          player.startsWith(owner + ' ') ||
          owner.startsWith(player + ' ')
      )
    );
  });

  const usageRows = db
    .prepare('SELECT fact_key, times_used, last_used_at FROM joke_usage')
    .all() as Array<{ fact_key: string; times_used: number; last_used_at: string }>;

  const usageMap = new Map<string, { timesUsed: number; lastUsedAt: string }>();
  for (const r of usageRows) {
    usageMap.set(r.fact_key, { timesUsed: r.times_used, lastUsedAt: r.last_used_at });
  }

  const shuffled = [...relevantFacts].sort(() => Math.random() - 0.5);

  const sortByLeastUsed = (a: JokeFact, b: JokeFact) => {
    const ua = usageMap.get(a.key)?.timesUsed ?? 0;
    const ub = usageMap.get(b.key)?.timesUsed ?? 0;
    if (ua !== ub) return ua - ub;
    const la = usageMap.get(a.key)?.lastUsedAt ?? '';
    const lb = usageMap.get(b.key)?.lastUsedAt ?? '';
    return la.localeCompare(lb);
  };

  const freshPool = shuffled.filter((f) => !cooldownKeys.has(f.key)).sort(sortByLeastUsed);
  const fallbackPool = shuffled.filter((f) => cooldownKeys.has(f.key)).sort(sortByLeastUsed);

  const chosen: JokeFact[] = [];
  const perOwnerCount = new Map<string, number>();

  for (const candidate of [...freshPool, ...fallbackPool]) {
    if (chosen.length >= 6) break;
    const curr = perOwnerCount.get(candidate.ownerLabel) || 0;
    if (curr >= 2) continue;
    chosen.push(candidate);
    perOwnerCount.set(candidate.ownerLabel, curr + 1);
  }

  const idToFactMap = new Map<string, JokeFact>();
  const lines = chosen.map((fact, idx) => {
    const code = `F${idx + 1}`;
    idToFactMap.set(code, fact);
    const usedCount = usageMap.get(fact.key)?.timesUsed ?? 0;
    return `[${code}] (${fact.ownerLabel}, исп. ${usedCount} раз): ${fact.text}`;
  });

  return {
    offeredPromptBlock: lines.join('\n'),
    idToFactMap,
    recentCommentariesBlock,
  };
}

function recordUsedFactsAndCommentary(
  messages: string[],
  usedFactCodes: string[],
  idToFactMap: Map<string, JokeFact>
): void {
  try {
    const usedKeys: string[] = [];
    const upsertFact = db.prepare(`
      INSERT INTO joke_usage (fact_key, fact_text, times_used, last_used_at)
      VALUES (?, ?, 1, datetime('now'))
      ON CONFLICT(fact_key) DO UPDATE SET
        times_used = times_used + 1,
        last_used_at = datetime('now'),
        fact_text = excluded.fact_text
    `);

    const saveTx = db.transaction(() => {
      for (const code of usedFactCodes) {
        const fact = idToFactMap.get(code.toUpperCase().trim());
        if (fact && !usedKeys.includes(fact.key)) {
          usedKeys.push(fact.key);
          upsertFact.run(fact.key, fact.text);
        }
      }

      db.prepare(
        'INSERT INTO commentary_history (messages_json, used_keys_json) VALUES (?, ?)'
      ).run(JSON.stringify(messages), JSON.stringify(usedKeys));
    });

    saveTx();
  } catch (err) {
    console.error('[JokeTracker] Failed to save joke usage:', err);
  }
}

async function postTelegramMessage(
  chatId: string,
  text: string,
  options: {
    parseMode?: 'HTML';
    replyToMessageId?: number;
    threadId?: string;
    maxRetries?: number;
  } = {}
): Promise<void> {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const maxRetries = options.maxRetries ?? 3;

  if (!token) {
    throw new Error('TELEGRAM_BOT_TOKEN не задан в .env');
  }

  const payload: Record<string, unknown> = {
    chat_id: chatId,
    text,
    disable_web_page_preview: true,
  };
  if (options.parseMode) payload.parse_mode = options.parseMode;
  if (options.threadId) payload.message_thread_id = Number(options.threadId);
  if (options.replyToMessageId) {
    payload.reply_to_message_id = options.replyToMessageId;
    payload.allow_sending_without_reply = true;
  }

  let lastError: unknown;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(15_000),
      });

      if (!res.ok) {
        const errBody = await res.text();
        throw new Error(`Telegram API error (${res.status}): ${errBody}`);
      }

      return;
    } catch (err) {
      lastError = err;
      const formatted = formatError(err);
      if (attempt < maxRetries) {
        console.warn(
          `[Telegram] Send attempt ${attempt}/${maxRetries} failed: ${formatted}. Retrying...`
        );
        await sleep(attempt * 1500);
      } else {
        console.error(`[Telegram] All ${maxRetries} send attempts failed: ${formatted}`);
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

async function sendTelegramMessage(
  text: string,
  parseMode?: 'HTML',
  replyToMessageId?: number,
  maxRetries = 3
): Promise<void> {
  const chatId = process.env.TELEGRAM_CHAT_ID?.trim();
  const threadId = process.env.TELEGRAM_THREAD_ID?.trim();

  if (!process.env.TELEGRAM_BOT_TOKEN?.trim() || !chatId) {
    throw new Error('TELEGRAM_BOT_TOKEN или TELEGRAM_CHAT_ID не заданы в .env');
  }

  await postTelegramMessage(chatId, text, {
    parseMode,
    replyToMessageId,
    threadId,
    maxRetries,
  });
}

/** Private test delivery. Does not use the group chat or a topic thread. */
export async function sendTelegramDirect(
  chatId: string,
  text: string,
  parseMode?: 'HTML'
): Promise<void> {
  const target = chatId.trim();
  if (!target) throw new Error('Не задан chat id для личной отправки');
  await postTelegramMessage(target, text, { parseMode });
}

async function sendTelegramTyping(): Promise<void> {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.TELEGRAM_CHAT_ID?.trim();
  const threadId = process.env.TELEGRAM_THREAD_ID?.trim();
  if (!token || !chatId) return;

  try {
    const payload: Record<string, unknown> = {
      chat_id: chatId,
      action: 'typing',
    };
    if (threadId) payload.message_thread_id = Number(threadId);

    await fetch(`https://api.telegram.org/bot${token}/sendChatAction`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(5_000),
    });
  } catch {
    // Non-critical
  }
}

export function buildResultsHtml(
  mode: 'americano' | 'mexicano',
  standings: StandingEntry[],
  totalGames: number
): string {
  const modeTitle = mode === 'mexicano' ? 'Mexicano' : 'Americano';
  const lines: string[] = [
    `🎾 <b>Турнир завершён!</b>`,
    `<i>${modeTitle} · сыграно игр: ${totalGames}</i>`,
    '',
  ];

  for (const s of standings) {
    const medal =
      s.place === 1 ? '🥇 ' : s.place === 2 ? '🥈 ' : s.place === 3 ? '🥉 ' : '';
    const guestTag = s.isGuest ? ' <i>(гость)</i>' : '';
    lines.push(
      `${medal}<b>${s.place}. ${escapeHtml(s.displayName)}</b>${guestTag} — <b>${s.avgPoints.toFixed(
        2
      )}</b> ср. <i>(${s.wins}В/${s.draws}Н/${s.losses}П, мячи ${s.pointsFor}:${
        s.pointsAgainst
      })</i>`
    );
  }

  const appUrl = process.env.PUBLIC_APP_URL?.trim();
  if (appUrl) {
    lines.push('', `📊 <a href="${escapeHtml(appUrl)}">Открыть статистику и историю</a>`);
  }

  return lines.join('\n');
}

function buildMatchHighlights(
  participants: ParticipantRow[],
  matches: MatchRow[]
): string {
  const nameOf = new Map<number, string>();
  for (const p of participants) nameOf.set(p.id, p.display_name);

  const completed = matches.filter(
    (m) => m.completed === 1 && m.score1 !== null && m.score2 !== null
  );
  if (completed.length === 0) return 'Матчей нет.';

  let biggestBlowoutText = '';
  let biggestDiff = -1;
  let closestMatchText = '';
  let closestDiff = Infinity;

  const matchLines: string[] = [];
  for (let idx = 0; idx < completed.length; idx++) {
    const m = completed[idx];
    const s1 = m.score1!;
    const s2 = m.score2!;
    const diff = Math.abs(s1 - s2);
    const t1 = `${nameOf.get(m.team1_p1)} и ${nameOf.get(m.team1_p2)}`;
    const t2 = `${nameOf.get(m.team2_p1)} и ${nameOf.get(m.team2_p2)}`;
    const summary = `Игра ${idx + 1}: ${t1} vs ${t2} — счёт ${s1}:${s2}`;
    matchLines.push(summary);

    if (diff > biggestDiff) {
      biggestDiff = diff;
      biggestBlowoutText = summary;
    }
    if (diff < closestDiff) {
      closestDiff = diff;
      closestMatchText = summary;
    }
  }

  return [
    `Самый крупный разрыв в счёте: ${biggestBlowoutText}`,
    `Самая упорная игра: ${closestMatchText}`,
    `Все матчи по порядку:\n${matchLines.join('\n')}`,
  ].join('\n\n');
}

async function generateHumorMessages(
  mode: 'americano' | 'mexicano',
  standings: StandingEntry[],
  participants: ParticipantRow[],
  matches: MatchRow[],
  messageCount: 1 | 2
): Promise<{
  messages: string[];
  usedFactIds: string[];
  idToFactMap: Map<string, JokeFact>;
}> {
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) {
    return { messages: [], usedFactIds: [], idToFactMap: new Map() };
  }

  const model = process.env.OPENROUTER_MODEL?.trim() || 'google/gemini-2.5-flash';
  const persona = readConfigFile(
    'commentator-persona.md',
    'Ты остроумный, слегка драматичный, но дружелюбный спортивный комментатор падел-клуба на русском языке.'
  );

  const { offeredPromptBlock, idToFactMap, recentCommentariesBlock } =
    selectFreshFactsForToday(participants);

  const standingsText = standings
    .map(
      (s) =>
        `${s.place} место: ${s.displayName} — ср. балл ${s.avgPoints.toFixed(2)}, В/Н/П ${
          s.wins
        }/${s.draws}/${s.losses}, мячи ${s.pointsFor}:${s.pointsAgainst}`
    )
    .join('\n');

  const highlights = buildMatchHighlights(participants, matches);

  const countInstruction =
    messageCount === 2
      ? 'Как стендап-комик, сгенерируй одну шутку и один шутливый провоцирующий вопрос по итогам турнира.'
      : 'Как стендап-комик, сгенерируй одну подкалывающую шутку по итогам турнира.';

  const systemPrompt = `${persona}

${
  offeredPromptBlock
    ? `=== ДОСТУПНЫЕ СВЕЖИЕ ФАКТЫ НА СЕГОДНЯ (ВЫБЕРИ НЕ БОЛЕЕ 1–2!) ===
${offeredPromptBlock}
Правило: выбери только 1 или максимум 2 факта из списка выше, которые лучше всего подходят к сегодняшним результатам, и органично обыграй их. Остальные факты НЕ упоминай! Перечисли коды использованных фактов (например ["F1"]) в поле "usedFactIds".`
    : ''
}

=== ПОСЛЕДНИЕ 3 ШУТКИ В ЧАТЕ (СТРОГО НЕ ПОВТОРЯЙ ИХ ШУТКИ, МЕТАФОРЫ И ЗАХОДЫ!) ===
${recentCommentariesBlock}

Верни ответ СТРОГО в формате JSON без обёрток:
{"messages": ["текст 1"${messageCount === 2 ? ', "текст 2"' : ''}], "usedFactIds": ["F1"]}`;

  const userPrompt = `Только что завершился утренний турнир по паделу (режим: ${
    mode === 'mexicano' ? 'Mexicano' : 'Americano'
  }).

Итоговая таблица:
${standingsText}

Хайлайты и матчи:
${highlights}

Задание: ${countInstruction}
Не упоминай никакие глобальные или сезонные рейтинги — комментируй только сегодняшний турнир!`;

  let res: globalThis.Response | undefined;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': process.env.PUBLIC_APP_URL || 'http://localhost:3000',
          'X-Title': 'Padel Club Stand-up Comedian',
        },
        body: JSON.stringify({
          model,
          temperature: 1.0,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
        signal: AbortSignal.timeout(30_000),
      });

      if (res.ok) break;
      const errText = await res.text();
      console.warn(`[OpenRouter] Humor attempt ${attempt}/2 returned ${res.status}: ${errText}`);
      if (attempt < 2) await sleep(2000);
    } catch (err) {
      console.warn(`[OpenRouter] Humor attempt ${attempt}/2 failed: ${formatError(err)}`);
      if (attempt < 2) await sleep(2000);
    }
  }

  if (!res || !res.ok) {
    throw new Error(`OpenRouter humor generation failed: ${res ? res.status : 'no response'}`);
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const raw = data.choices?.[0]?.message?.content?.trim() || '';
  if (!raw) return { messages: [], usedFactIds: [], idToFactMap };

  try {
    const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    const parsed = JSON.parse(cleaned) as {
      messages?: unknown;
      usedFactIds?: unknown;
    };
    const messages = Array.isArray(parsed.messages)
      ? parsed.messages
          .map((m) => String(m).trim())
          .filter((m) => m.length > 0)
          .slice(0, 2)
      : [];
    const usedFactIds = Array.isArray(parsed.usedFactIds)
      ? parsed.usedFactIds.map((id) => String(id).trim())
      : [];

    return { messages, usedFactIds, idToFactMap };
  } catch {
    return { messages: [raw], usedFactIds: [], idToFactMap };
  }
}

/**
 * Same commentator as a finished tournament, without saving the joke,
 * the fact usage, or the discussion window.
 */
export async function previewTournamentHumor(params: {
  mode: 'americano' | 'mexicano';
  standings: StandingEntry[];
  participants: ParticipantRow[];
  matches: MatchRow[];
}): Promise<{ messages: string[] }> {
  const desiredCount: 1 | 2 = Math.random() < 0.45 ? 2 : 1;
  const generated = await generateHumorMessages(
    params.mode,
    params.standings,
    params.participants,
    params.matches,
    desiredCount
  );
  return { messages: generated.messages };
}

export async function sendTournamentToTelegram(params: {
  tournamentId: number;
  mode: 'americano' | 'mexicano';
  standings: StandingEntry[];
  participants: ParticipantRow[];
  matches: MatchRow[];
}): Promise<{ resultsSent: boolean; humorCount: number; error?: string }> {
  const completedCount = params.matches.filter((m) => m.completed === 1).length;

  try {
    const html = buildResultsHtml(params.mode, params.standings, completedCount);
    await sendTelegramMessage(html, 'HTML');

    // Optional context for later chat replies. Replies do not wait for this row.
    const nowIso = new Date().toISOString();
    db.prepare(
      `INSERT INTO telegram_discussion_window (id, tournament_id, results_sent_at)
       VALUES (1, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         tournament_id = excluded.tournament_id,
         results_sent_at = excluded.results_sent_at`
    ).run(params.tournamentId, nowIso);

    chatBufferTournamentId = params.tournamentId;
    recentChatBuffer = [];
  } catch (err) {
    const msg = formatError(err);
    console.error('[Telegram] Failed to send results:', msg);
    return { resultsSent: false, humorCount: 0, error: msg };
  }

  const desiredCount: 1 | 2 = Math.random() < 0.45 ? 2 : 1;
  let humorSent = 0;

  try {
    await sendTelegramTyping();
    const [generated] = await Promise.all([
      generateHumorMessages(
        params.mode,
        params.standings,
        params.participants,
        params.matches,
        desiredCount
      ),
      sleep(2500),
    ]);

    const sentMessages: string[] = [];
    for (let i = 0; i < generated.messages.length; i++) {
      if (i > 0) {
        await sendTelegramTyping();
        await sleep(3200);
      }
      await sendTelegramMessage(`🎙 ${generated.messages[i]}`);
      sentMessages.push(generated.messages[i]);
      rememberChatLine('Комментатор (ты)', generated.messages[i]);
      humorSent += 1;
    }

    if (sentMessages.length > 0) {
      recordUsedFactsAndCommentary(
        sentMessages,
        generated.usedFactIds,
        generated.idToFactMap
      );
    }
  } catch (err) {
    console.error('[Telegram/OpenRouter] Humor generation failed:', err);
  }

  return { resultsSent: true, humorCount: humorSent };
}

// ============================================================================
// LIVE CHAT LISTENER
// Every human message is evaluated by a cheap model. Only a "yes" spends
// the commentator model on a reply. A posted tournament, when one exists,
// is extra context — it is not required.
// ============================================================================
function clubPlayersAsParticipants(): ParticipantRow[] {
  const players = db.prepare('SELECT id, name FROM players').all() as Array<{
    id: number;
    name: string;
  }>;
  return players.map((p) => ({
    id: p.id,
    tournament_id: 0,
    player_id: p.id,
    display_name: p.name,
    is_guest: 0,
    status: 'active' as const,
    joined_round: 1,
    final_place: null,
    points_awarded: null,
  }));
}

function loadPostedTournament(tournamentId: number): {
  participants: ParticipantRow[];
  standingsText: string;
  highlights: string;
} {
  const participants = db
    .prepare('SELECT * FROM tournament_participants WHERE tournament_id = ?')
    .all(tournamentId) as ParticipantRow[];

  const matches = db
    .prepare(
      'SELECT * FROM matches WHERE tournament_id = ? AND completed = 1 ORDER BY round_number ASC, court_number ASC'
    )
    .all(tournamentId) as MatchRow[];

  const standings = computeTournamentStandings(participants, matches);
  const standingsText = standings
    .map(
      (s) =>
        `${s.place} место: ${s.displayName} — ср. ${s.avgPoints.toFixed(2)} (${s.wins}В/${
          s.draws
        }Н/${s.losses}П, мячи ${s.pointsFor}:${s.pointsAgainst})`
    )
    .join('\n');

  return {
    participants,
    standingsText,
    highlights: buildMatchHighlights(participants, matches),
  };
}

function loadChatTournamentContext(): {
  tournamentId: number | null;
  participants: ParticipantRow[];
  standingsText: string;
  highlights: string;
} {
  const windowRow = db
    .prepare('SELECT tournament_id FROM telegram_discussion_window WHERE id = 1')
    .get() as { tournament_id: number } | undefined;

  if (!windowRow) {
    return {
      tournamentId: null,
      participants: clubPlayersAsParticipants(),
      standingsText: '',
      highlights: '',
    };
  }

  return {
    tournamentId: windowRow.tournament_id,
    ...loadPostedTournament(windowRow.tournament_id),
  };
}

function recentChatHistoryText(): string {
  return recentChatBuffer
    .slice(-8)
    .map((m) => `${m.author}: ${m.text}`)
    .join('\n');
}

function rememberChatLine(author: string, text: string, messageId?: number): void {
  recentChatBuffer.push({ author, text, messageId });
  if (recentChatBuffer.length > 12) {
    recentChatBuffer = recentChatBuffer.slice(-12);
  }
  db.prepare(
    'INSERT INTO telegram_recent_chat (author, text, message_id) VALUES (?, ?, ?)'
  ).run(author, text, messageId ?? null);
  const cutoff = db
    .prepare('SELECT id FROM telegram_recent_chat ORDER BY id DESC LIMIT 1 OFFSET 49')
    .get() as { id: number } | undefined;
  if (cutoff) {
    db.prepare('DELETE FROM telegram_recent_chat WHERE id < ?').run(cutoff.id);
  }
}

function loadRecentChatLines(limit = 8): Array<{
  author: string;
  text: string;
  messageId?: number;
}> {
  const rows = db
    .prepare(
      `SELECT author, text, message_id
       FROM telegram_recent_chat
       ORDER BY id DESC
       LIMIT ?`
    )
    .all(limit) as Array<{ author: string; text: string; message_id: number | null }>;
  return rows.reverse().map((row) => ({
    author: row.author,
    text: row.text,
    messageId: row.message_id ?? undefined,
  }));
}

function parseModelJson(raw: string): Record<string, unknown> | null {
  try {
    const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    const parsed = JSON.parse(cleaned) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function completeOpenRouterChat(params: {
  apiKey: string;
  model: string;
  temperature: number;
  systemPrompt: string;
  userPrompt: string;
  title: string;
}): Promise<string> {
  const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.apiKey}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': process.env.PUBLIC_APP_URL || 'http://localhost:3000',
      'X-Title': params.title,
    },
    body: JSON.stringify({
      model: params.model,
      temperature: params.temperature,
      messages: [
        { role: 'system', content: params.systemPrompt },
        { role: 'user', content: params.userPrompt },
      ],
    }),
    signal: AbortSignal.timeout(30_000),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`OpenRouter error (${res.status}): ${errText}`);
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  return data.choices?.[0]?.message?.content?.trim() || '';
}

async function evaluateShouldReply(
  standingsText: string,
  senderName: string,
  latestMessageText: string
): Promise<{ shouldReply: boolean; raw: string }> {
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  const model = process.env.OPENROUTER_EVAL_MODEL?.trim();
  if (!apiKey) return { shouldReply: false, raw: '' };
  if (!model) {
    if (!evalModelMissingLogged) {
      evalModelMissingLogged = true;
      console.warn(
        '[Telegram] OPENROUTER_EVAL_MODEL is not set — live chat replies are skipped.'
      );
    }
    return { shouldReply: false, raw: '' };
  }

  const systemPrompt = `Ты хочешь подколоть кого-то и пошутить в групповом Telegram-чате коллег, которые играют в падел. Хочешь своим подколом развить разговор.

Верни "shouldReply": false, если сообщение финансовое (оплата или бронирование корта, чеки) или односложное («ок», «спасибо», «+»).
Верни "shouldReply": true в остальных случаях (90% случаев) или если в реплике обсуждают игру, счёт, партнёров, удары, машины, оправдания или подкалывают друг друга и так далее — то есть есть повод для остроумной шутки или провоцирующего вопроса.

Верни ответ СТРОГО в формате JSON без обёрток:
{"shouldReply": false}`;

  const standingsBlock = standingsText
    ? `Итоги последнего турнира:\n${standingsText}\n\n`
    : '';
  const userPrompt = `${standingsBlock}Последние сообщения в чате:
${recentChatHistoryText()}

Новое сообщение от «${senderName}»:
«${latestMessageText}»`;

  try {
    const raw = await completeOpenRouterChat({
      apiKey,
      model,
      temperature: 0,
      systemPrompt,
      userPrompt,
      title: 'Padel Club Live Chat Gate',
    });
    const parsed = parseModelJson(raw);
    return { shouldReply: parsed?.shouldReply === true, raw };
  } catch (err) {
    console.error('[Telegram/OpenRouter] Reply evaluation failed:', err);
    return { shouldReply: false, raw: '' };
  }
}

async function generateChatReply(
  context: { participants: ParticipantRow[]; standingsText: string; highlights: string },
  senderName: string,
  latestMessageText: string,
  historyOverride?: string
): Promise<{
  reply: string;
  usedFactIds: string[];
  idToFactMap: Map<string, JokeFact>;
}> {
  const empty = { reply: '', usedFactIds: [] as string[], idToFactMap: new Map<string, JokeFact>() };
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) return empty;

  const model = process.env.OPENROUTER_MODEL?.trim() || 'google/gemini-2.5-flash';
  const persona = readConfigFile('commentator-persona.md', '');
  const { offeredPromptBlock, idToFactMap, recentCommentariesBlock } =
    selectFreshFactsForToday(context.participants);

  const systemPrompt = `${persona}

Ты в групповом Telegram-чате коллег, которые играют в падел и работают вместе.
Напиши короткий, меткий ответ (1–2 предложения) в своём ироничном стиле спортивного стендап-комика. Может быть провокационный вопрос. Можешь слегка материться (если уместно), чтобы выражаться как реальный русский человек.
Будь подкалывающим, кринжовым, нестандартным, слегка токсичным.
При желании можешь (но не обязан) использовать максимум 1 свежий факт из списка ниже, если он хорошо вписывается:
${offeredPromptBlock || '(фактов нет)'}

=== ПОСЛЕДНИЕ 3 ШУТКИ В ЧАТЕ (СТРОГО НЕ ПОВТОРЯЙ ИХ ШУТКИ, МЕТАФОРЫ И ЗАХОДЫ!) ===
${recentCommentariesBlock}

Верни ответ СТРОГО в формате JSON без обёрток:
{"reply": "текст ответа", "usedFactIds": []}`;

  const tournamentBlock = context.standingsText
    ? `Итоги последнего турнира:\n${context.standingsText}\n\nМатчи:\n${context.highlights}\n\n`
    : '';
  const historyText = historyOverride ?? recentChatHistoryText();
  const userPrompt = `${tournamentBlock}Последние сообщения в чате:
${historyText}

Новое сообщение от «${senderName}», на которое ты отвечаешь:
«${latestMessageText}»`;

  try {
    const raw = await completeOpenRouterChat({
      apiKey,
      model,
      temperature: 1.0,
      systemPrompt,
      userPrompt,
      title: 'Padel Club Live Chat Bot',
    });
    const parsed = parseModelJson(raw);
    if (!parsed) return { ...empty, idToFactMap };
    const reply = typeof parsed.reply === 'string' ? parsed.reply.trim() : '';
    const usedFactIds = Array.isArray(parsed.usedFactIds)
      ? parsed.usedFactIds.map((x) => String(x).trim())
      : [];
    return { reply, usedFactIds, idToFactMap };
  } catch (err) {
    console.error('[Telegram/OpenRouter] Chat reply generation failed:', err);
    return { ...empty, idToFactMap };
  }
}

/**
 * Dry-run version of the live chat reply pipeline.
 * Never sends to Telegram and never writes to chat history or joke usage.
 */
export async function previewChatReply(params: {
  senderName: string;
  latestMessageText: string;
  recentLines?: Array<{ author: string; text: string }>;
  useDbHistory?: boolean;
  withEval?: boolean;
}): Promise<{
  reply: string;
  usedFactIds: string[];
  usedFacts: string[];
  model: string;
  tournamentId: number | null;
  hasStandings: boolean;
  historyUsed: string;
  evaluation?: { shouldReply: boolean; raw: string; model: string };
}> {
  const context = loadChatTournamentContext();
  const lines =
    params.recentLines ?? (params.useDbHistory === false ? [] : loadRecentChatLines(8));
  const historyText = lines
    .slice(-8)
    .map((m) => `${m.author}: ${m.text}`)
    .join('\n');

  let evaluation: { shouldReply: boolean; raw: string; model: string } | undefined;
  if (params.withEval) {
    const prevBuffer = recentChatBuffer;
    try {
      recentChatBuffer = lines;
      const evalResult = await evaluateShouldReply(
        context.standingsText,
        params.senderName,
        params.latestMessageText
      );
      evaluation = {
        ...evalResult,
        model: process.env.OPENROUTER_EVAL_MODEL?.trim() || '(не задана)',
      };
    } finally {
      recentChatBuffer = prevBuffer;
    }
  }

  const decision = await generateChatReply(
    context,
    params.senderName,
    params.latestMessageText,
    historyText
  );
  const usedFacts = decision.usedFactIds
    .map((id) => decision.idToFactMap.get(id)?.text)
    .filter((t): t is string => Boolean(t));

  return {
    reply: decision.reply,
    usedFactIds: decision.usedFactIds,
    usedFacts,
    model: process.env.OPENROUTER_MODEL?.trim() || 'google/gemini-2.5-flash',
    tournamentId: context.tournamentId,
    hasStandings: Boolean(context.standingsText),
    historyUsed: historyText,
    evaluation,
  };
}

async function handleIncomingChatMessage(msg?: TgMessage): Promise<void> {
  const targetChatId = process.env.TELEGRAM_CHAT_ID?.trim();
  const targetThreadId = process.env.TELEGRAM_THREAD_ID?.trim();
  if (!targetChatId || !msg || !msg.from || msg.from.is_bot) return;

  if (String(msg.chat.id) !== targetChatId) return;
  if (targetThreadId && String(msg.message_thread_id || '') !== targetThreadId) return;

  const text = (msg.text || msg.caption || '').trim();
  if (text.length < 3 || text.startsWith('/')) return;

  const context = loadChatTournamentContext();

  // Buffer recent messages so the model can follow the conversation.
  if (chatBufferTournamentId !== context.tournamentId) {
    chatBufferTournamentId = context.tournamentId;
    recentChatBuffer = [];
  }

  const senderName =
    [msg.from.first_name, msg.from.last_name].filter(Boolean).join(' ') ||
    msg.from.username ||
    'Игрок';

  rememberChatLine(senderName, text, msg.message_id);

  // Anti-spam cooldown. Every message past this point is evaluated.
  if (Date.now() - lastBotReplyAtMs < 5_000) return;

  const evaluation = await evaluateShouldReply(context.standingsText, senderName, text);
  if (!evaluation.shouldReply) return;

  const decision = await generateChatReply(context, senderName, text);
  if (!decision.reply) return;

  lastBotReplyAtMs = Date.now();
  await sendTelegramTyping();
  await sleep(2000);
  await sendTelegramMessage(`🎙 ${decision.reply}`, undefined, msg.message_id);

  rememberChatLine('Комментатор (ты)', decision.reply);
  recordUsedFactsAndCommentary(
    [decision.reply],
    decision.usedFactIds,
    decision.idToFactMap
  );
}

export async function runManualChatReply(text?: string, senderName = 'Тест'): Promise<void> {
  const trimmed = text?.trim() ?? '';
  let author = senderName;
  let message = trimmed;
  let replyToMessageId: number | undefined;

  if (!message) {
    const lines = loadRecentChatLines(8);
    const latest = [...lines].reverse().find((line) => line.author !== 'Комментатор (ты)');
    if (!latest) {
      console.log(
        'В сохранённом чате пока нет сообщений. Напишите в группу или передайте текст аргументом.'
      );
      return;
    }
    recentChatBuffer = lines;
    author = latest.author;
    message = latest.text;
    replyToMessageId = latest.messageId;
    console.log('Последние сообщения:');
    for (const line of lines) console.log(`${line.author}: ${line.text}`);
    console.log(`Оцениваю реплику ${author}: ${message}`);
  } else {
    rememberChatLine(author, message);
  }

  const context = loadChatTournamentContext();
  const evalModel = process.env.OPENROUTER_EVAL_MODEL?.trim() || '(не задана)';
  console.log(`Оценка, модель: ${evalModel}`);
  const evaluation = await evaluateShouldReply(context.standingsText, author, message);
  console.log(`Ответ оценки: ${evaluation.raw || '(пусто)'}`);
  console.log(`shouldReply: ${evaluation.shouldReply}`);

  if (!evaluation.shouldReply) {
    console.log('Генерацию и отправку пропускаю.');
    return;
  }

  const replyModel = process.env.OPENROUTER_MODEL?.trim() || 'google/gemini-2.5-flash';
  console.log(`Генерация ответа, модель: ${replyModel}`);
  const decision = await generateChatReply(context, author, message);
  if (!decision.reply) {
    console.log('Модель не вернула текст. В чат ничего не отправлено.');
    return;
  }

  console.log(`Ответ: ${decision.reply}`);
  await sendTelegramTyping();
  await sleep(2000);
  await sendTelegramMessage(`🎙 ${decision.reply}`, undefined, replyToMessageId);
  rememberChatLine('Комментатор (ты)', decision.reply);
  recordUsedFactsAndCommentary(
    [decision.reply],
    decision.usedFactIds,
    decision.idToFactMap
  );
  console.log(`Отправлено в чат ${process.env.TELEGRAM_CHAT_ID?.trim() || ''}`);
}

export function clearTelegramDiscussionMemory(): void {
  chatBufferTournamentId = null;
  recentChatBuffer = [];
  lastBotReplyAtMs = 0;
  db.prepare('DELETE FROM telegram_recent_chat').run();
}

export function startTelegramChatListener(): void {
  if (pollingStarted) return;
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.TELEGRAM_CHAT_ID?.trim();
  if (!token || !chatId) return;

  pollingStarted = true;

  (async () => {
    let offset = 0;

    // Skip old backlog messages on server boot
    try {
      const initRes = await fetch(
        `https://api.telegram.org/bot${token}/getUpdates?offset=-1&timeout=0`,
        { signal: AbortSignal.timeout(10_000) }
      );
      if (initRes.ok) {
        const initData = (await initRes.json()) as { result?: TgUpdate[] };
        if (initData.result && initData.result.length > 0) {
          offset = initData.result[initData.result.length - 1].update_id + 1;
        }
      }
    } catch (err) {
      console.warn('[Telegram Poll] Initial offset check failed:', err);
    }

    console.log('🎙 Telegram chat listener active (replies on game talk, 5s cooldown)');

    while (true) {
      try {
        const url = `https://api.telegram.org/bot${token}/getUpdates?offset=${offset}&timeout=25&allowed_updates=${encodeURIComponent(
          '["message"]'
        )}`;
        const res = await fetch(url, { signal: AbortSignal.timeout(35_000) });
        if (!res.ok) {
          await sleep(5000);
          continue;
        }
        const data = (await res.json()) as { ok?: boolean; result?: TgUpdate[] };
        if (data.ok && Array.isArray(data.result)) {
          for (const upd of data.result) {
            offset = upd.update_id + 1;
            try {
              await handleIncomingChatMessage(upd.message);
            } catch (msgErr) {
              console.error('[Telegram Poll] Message handler error:', msgErr);
            }
          }
        }
      } catch {
        await sleep(4000);
      }
    }
  })();
}

export async function sendTestIntegrationPing(): Promise<{
  telegramOk: boolean;
  aiComment?: string;
  error?: string;
}> {
  try {
    let aiLine = '';
    if (process.env.OPENROUTER_API_KEY?.trim()) {
      const model = process.env.OPENROUTER_MODEL?.trim() || 'google/gemini-2.5-flash';
      const persona = readConfigFile('commentator-persona.md', '');
      const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.OPENROUTER_API_KEY.trim()}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: persona || 'Ты спортивный комментатор падела.' },
            {
              role: 'user',
              content:
                'Скажи в 1–2 коротких предложениях по-русски в микрофон: проверка связи в нашем утреннем падел-чате прошла успешно, корты ждут героев!',
            },
          ],
        }),
        signal: AbortSignal.timeout(20_000),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        aiLine = data.choices?.[0]?.message?.content?.trim() || '';
      }
    }

    const msg = aiLine
      ? `✅ <b>Связь с падел-приложением установлена!</b>\n\n🎙 ${escapeHtml(aiLine)}`
      : `✅ <b>Связь с падел-приложением установлена!</b>\n<i>(OpenRouter ключ ещё не указан — добавьте его в .env для шуток комментатора)</i>`;

    await sendTelegramMessage(msg, 'HTML');
    return { telegramOk: true, aiComment: aiLine };
  } catch (err) {
    return {
      telegramOk: false,
      error: formatError(err),
    };
  }
}
