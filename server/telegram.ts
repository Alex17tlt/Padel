import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { db } from './db.js';
import { MatchRow, ParticipantRow, StandingEntry } from './engine.js';

interface JokeFact {
  key: string;
  scope: 'general' | 'player';
  ownerNames: string[];
  ownerLabel: string;
  text: string;
}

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

/**
 * Parses config/inside-jokes.md into individual trackable joke cards.
 * Supports "## Общая атмосфера" and "## Евгений (Женя)" player sections.
 */
function parseInsideJokeCards(markdown: string): JokeFact[] {
  const withoutComments = markdown.replace(/<!--[\s\S]*?-->/g, '');
  const lines = withoutComments.split(/\r?\n/);

  let currentScope: 'general' | 'player' = 'general';
  let currentOwners: string[] = [];
  let currentLabel = 'Общее про клуб';

  const facts: JokeFact[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // Ignore top H1 document title (# ...)
    if (/^#\s+/.test(line)) continue;

    // Section heading (## or ###)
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

    // Bullet item (- or *)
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

/**
 * Selects up to 6 least-used facts relevant to today's players,
 * excluding any facts used in the last 3 tournaments.
 */
function selectFreshFactsForToday(participants: ParticipantRow[]): {
  offeredPromptBlock: string;
  idToFactMap: Map<string, JokeFact>;
  recentCommentariesBlock: string;
} {
  const rawMd = readConfigFile('inside-jokes.md', '');
  const allFacts = parseInsideJokeCards(rawMd);

  // Load last 3 commentaries for both fact cooldown & phrasing anti-repetition
  const recentLogs = db
    .prepare(
      'SELECT messages_json, used_keys_json, created_at FROM commentary_history ORDER BY id DESC LIMIT 3'
    )
    .all() as Array<{
    messages_json: string;
    used_keys_json: string;
    created_at: string;
  }>;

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
        recentTextBlocks.push(`Турнир -${idx + 1}: «${msgs.join(' // ')}»`);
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

  // Filter facts to general club lore + participants actually in this tournament
  const activeNames = participants
    .filter((p) => p.status !== 'removed')
    .map((p) => normalizeName(p.display_name));

  const relevantFacts = allFacts.filter((f) => {
    if (f.scope === 'general') return true;
    return f.ownerNames.some((owner) =>
      activeNames.some(
        (player) =>
          player === owner || player.startsWith(owner + ' ') || owner.startsWith(player + ' ')
      )
    );
  });

  // Load historical usage counts from SQLite
  const usageRows = db
    .prepare('SELECT fact_key, times_used, last_used_at FROM joke_usage')
    .all() as Array<{ fact_key: string; times_used: number; last_used_at: string }>;

  const usageMap = new Map<string, { timesUsed: number; lastUsedAt: string }>();
  for (const r of usageRows) {
    usageMap.set(r.fact_key, { timesUsed: r.times_used, lastUsedAt: r.last_used_at });
  }

  // Shuffle first so ties on times_used = 0 are broken randomly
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

  // Pick up to 6 facts, max 2 facts per specific player so variety stays wide
  const chosen: JokeFact[] = [];
  const perOwnerCount = new Map<string, number>();

  for (const candidate of [...freshPool, ...fallbackPool]) {
    if (chosen.length >= 6) break;
    const ownerCap = candidate.scope === 'general' ? 2 : 2;
    const curr = perOwnerCount.get(candidate.ownerLabel) || 0;
    if (curr >= ownerCap) continue;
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

async function sendTelegramMessage(text: string, parseMode?: 'HTML'): Promise<void> {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.TELEGRAM_CHAT_ID?.trim();
  const threadId = process.env.TELEGRAM_THREAD_ID?.trim();

  if (!token || !chatId) {
    throw new Error('TELEGRAM_BOT_TOKEN или TELEGRAM_CHAT_ID не заданы в .env');
  }

  const payload: Record<string, unknown> = {
    chat_id: chatId,
    text,
    disable_web_page_preview: true,
  };
  if (parseMode) payload.parse_mode = parseMode;
  if (threadId) payload.message_thread_id = Number(threadId);

  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const errBody = await res.text();
    throw new Error(`Telegram API error (${res.status}): ${errBody}`);
  }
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
    });
  } catch {
    // Non-critical
  }
}

function buildResultsHtml(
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
    const diffStr = s.pointDiff > 0 ? `+${s.pointDiff}` : `${s.pointDiff}`;
    const guestTag = s.isGuest ? ' <i>(гость)</i>' : '';
    lines.push(
      `${medal}<b>${s.place}. ${escapeHtml(s.displayName)}</b>${guestTag} — <b>${s.avgPoints.toFixed(
        2
      )}</b> ср. <i>(${s.wins}В/${s.draws}Н/${s.losses}П, разн. ${diffStr})</i>`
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
        `${s.place} место: ${s.displayName} — ср. балл ${s.avgPoints.toFixed(2)}, В/Н/П ${s.wins}/${s.draws}/${s.losses}, разница мячей ${
          s.pointDiff >= 0 ? '+' + s.pointDiff : s.pointDiff
        }`
    )
    .join('\n');

  const highlights = buildMatchHighlights(participants, matches);

  const countInstruction =
    messageCount === 2
      ? 'Напиши РОВНО 2 отдельных сообщения: первое — главный иронично-драматичный итог турнира от лица комментатора; второе — короткая добивка вдогонку про конкретный матч, связку или забавный момент.'
      : 'Напиши РОВНО 1 яркое сообщение с иронично-драматичным комментарием по итогам турнира.';

  const systemPrompt = `${persona}

${
  offeredPromptBlock
    ? `=== ДОСТУПНЫЕ СВЕЖИЕ ФАКТЫ НА СЕГОДНЯ (ВЫБЕРИ НЕ БОЛЕЕ 1–2!) ===
${offeredPromptBlock}
Правило: выбери только 1 или максимум 2 факта из списка выше, которые лучше всего подходят к сегодняшним результатам, и органично обыграй их. Остальные факты НЕ упоминай! Обязательно перечисли коды использованных фактов (например ["F1", "F4"]) в поле "usedFactIds".`
    : ''
}

=== ПОСЛЕДНИЕ 3 КОММЕНТАРИЯ В ЧАТЕ (СТРОГО НЕ ПОВТОРЯЙ ИХ ШУТКИ, МЕТАФОРЫ И ЗАХОДЫ!) ===
${recentCommentariesBlock}

Верни ответ СТРОГО в формате JSON без обёрток:
{"messages": ["текст 1"${messageCount === 2 ? ', "текст 2"' : ''}], "usedFactIds": ["F1"]}`;

  const userPrompt = `Только что завершился утренний турнир по паделу (режим: ${mode === 'mexicano' ? 'Mexicano' : 'Americano'}).

Итоговая таблица:
${standingsText}

Хайлайты и матчи:
${highlights}

Задание: ${countInstruction}
Не упоминай никакие глобальные или сезонные рейтинги — комментируй только сегодняшний турнир!`;

  const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': process.env.PUBLIC_APP_URL || 'http://localhost:3000',
      'X-Title': 'Padel Club Commentator',
    },
    body: JSON.stringify({
      model,
      temperature: 0.85,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`OpenRouter error (${res.status}): ${errText}`);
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

export async function sendTournamentToTelegram(params: {
  mode: 'americano' | 'mexicano';
  standings: StandingEntry[];
  participants: ParticipantRow[];
  matches: MatchRow[];
}): Promise<{ resultsSent: boolean; humorCount: number; error?: string }> {
  const completedCount = params.matches.filter((m) => m.completed === 1).length;

  try {
    const html = buildResultsHtml(params.mode, params.standings, completedCount);
    await sendTelegramMessage(html, 'HTML');
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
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
      humorSent += 1;
    }

    // Record joke usage & message history only after messages were actually delivered
    if (sentMessages.length > 0) {
      recordUsedFactsAndCommentary(
        sentMessages,
        generated.usedFactIds,
        generated.idToFactMap
      );
    }
  } catch (err) {
    console.error('[Telegram/OpenRouter] Humor generation failed (results were still sent):', err);
  }

  return { resultsSent: true, humorCount: humorSent };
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
      error: err instanceof Error ? err.message : String(err),
    };
  }
}