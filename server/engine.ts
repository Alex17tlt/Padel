export interface ParticipantRow {
  id: number;
  tournament_id: number;
  player_id: number | null;
  display_name: string;
  is_guest: number;
  status: 'active' | 'paused' | 'removed';
  joined_round: number;
  final_place: number | null;
  points_awarded: number | null;
}

export interface MatchRow {
  id: number;
  tournament_id: number;
  round_number: number;
  court_number: number;
  team1_p1: number;
  team1_p2: number;
  team2_p1: number;
  team2_p2: number;
  score1: number | null;
  score2: number | null;
  completed: number;
}

export interface StandingEntry {
  participantId: number;
  playerId: number | null;
  displayName: string;
  isGuest: boolean;
  status: 'active' | 'paused' | 'removed';
  place: number;
  gamesPlayed: number;
  wins: number;
  draws: number;
  losses: number;
  pointsFor: number;
  pointsAgainst: number;
  pointDiff: number;
  avgPoints: number;
}

export interface GeneratedMatch {
  courtNumber: number;
  team1: [number, number];
  team2: [number, number];
}

/**
 * Mild F1-style positive Championship Points:
 * 1st = 10, 2nd = 8, 3rd = 7, 4th = 6, 5th = 5, 6th = 4, 7th = 3, 8th = 2, 9th+ = 1
 */
export function getChampionshipPoints(place: number): number {
  const curve = [10, 8, 7, 6, 5, 4, 3, 2, 1];
  if (place < 1) return 0;
  return curve[place - 1] ?? 1;
}

/**
 * Canonical key for a 2v2 match, independent of team order or player order inside teams
 */
export function canonicalMatchKey(
  t1p1: number,
  t1p2: number,
  t2p1: number,
  t2p2: number
): string {
  const teamA = t1p1 < t1p2 ? `${t1p1}-${t1p2}` : `${t1p2}-${t1p1}`;
  const teamB = t2p1 < t2p2 ? `${t2p1}-${t2p2}` : `${t2p2}-${t2p1}`;
  return teamA < teamB ? `${teamA}vs${teamB}` : `${teamB}vs${teamA}`;
}

function pairKey(a: number, b: number): string {
  return a < b ? `${a}-${b}` : `${b}-${a}`;
}

function shuffle<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Computes inside-tournament standings (NO global rating columns).
 * Ranked by Average Points per Game -> Point Diff -> Wins -> Points For.
 */
export function computeTournamentStandings(
  participants: ParticipantRow[],
  matches: MatchRow[]
): StandingEntry[] {
  const completedMatches = matches.filter(
    (m) => m.completed === 1 && m.score1 !== null && m.score2 !== null
  );

  const map = new Map<number, Omit<StandingEntry, 'place'>>();

  for (const p of participants) {
    map.set(p.id, {
      participantId: p.id,
      playerId: p.player_id,
      displayName: p.display_name,
      isGuest: p.is_guest === 1,
      status: p.status,
      gamesPlayed: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      pointsFor: 0,
      pointsAgainst: 0,
      pointDiff: 0,
      avgPoints: 0,
    });
  }

  for (const m of completedMatches) {
    const s1 = m.score1!;
    const s2 = m.score2!;
    const team1Ids = [m.team1_p1, m.team1_p2];
    const team2Ids = [m.team2_p1, m.team2_p2];

    for (const pid of team1Ids) {
      const st = map.get(pid);
      if (!st) continue;
      st.gamesPlayed += 1;
      st.pointsFor += s1;
      st.pointsAgainst += s2;
      if (s1 > s2) st.wins += 1;
      else if (s1 === s2) st.draws += 1;
      else st.losses += 1;
    }

    for (const pid of team2Ids) {
      const st = map.get(pid);
      if (!st) continue;
      st.gamesPlayed += 1;
      st.pointsFor += s2;
      st.pointsAgainst += s1;
      if (s2 > s1) st.wins += 1;
      else if (s2 === s1) st.draws += 1;
      else st.losses += 1;
    }
  }

  const entries = Array.from(map.values())
    // Hide removed players who never played a single game
    .filter((e) => !(e.status === 'removed' && e.gamesPlayed === 0))
    .map((e) => ({
      ...e,
      pointDiff: e.pointsFor - e.pointsAgainst,
      avgPoints: e.gamesPlayed > 0 ? e.pointsFor / e.gamesPlayed : 0,
    }));

  entries.sort((a, b) => {
    // Anyone who has played >0 games ranks above someone with 0 games
    if ((a.gamesPlayed > 0) !== (b.gamesPlayed > 0)) {
      return a.gamesPlayed > 0 ? -1 : 1;
    }
    if (Math.abs(b.avgPoints - a.avgPoints) > 1e-6) {
      return b.avgPoints - a.avgPoints;
    }
    if (b.pointDiff !== a.pointDiff) {
      return b.pointDiff - a.pointDiff;
    }
    if (b.wins !== a.wins) {
      return b.wins - a.wins;
    }
    if (b.pointsFor !== a.pointsFor) {
      return b.pointsFor - a.pointsFor;
    }
    return a.displayName.localeCompare(b.displayName, 'ru');
  });

  const ranked: StandingEntry[] = [];
  for (let i = 0; i < entries.length; i++) {
    const curr = entries[i];
    let place = i + 1;
    if (i > 0) {
      const prev = ranked[i - 1];
      const exactTie =
        curr.gamesPlayed > 0 &&
        prev.gamesPlayed > 0 &&
        Math.abs(curr.avgPoints - prev.avgPoints) <= 1e-6 &&
        curr.pointDiff === prev.pointDiff &&
        curr.wins === prev.wins &&
        curr.pointsFor === prev.pointsFor;
      if (exactTie) {
        place = prev.place;
      }
    }
    ranked.push({ ...curr, place });
  }

  return ranked;
}

/**
 * Generates the next round of matches enforcing:
 * 1. Nobody sits idle 2 games in a row (for 4..8 players on 1 court, or 8..16 on 2 courts;
 *    for 9+ on 1 court, strictly fair longest-waiting queue).
 * 2. Never repeats the exact same match teams two rounds in a row.
 * 3. Americano: balances partners & opponents.
 *    Mexicano: #1 & #4 vs #2 & #3 (flips to #1 & #3 vs #2 & #4 if just played).
 */
export function generateNextRound(
  participants: ParticipantRow[],
  completedMatches: MatchRow[],
  mode: 'americano' | 'mexicano',
  requestedCourts: number
): GeneratedMatch[] {
  const active = participants.filter((p) => p.status === 'active');
  if (active.length < 4) {
    return [];
  }

  const effectiveCourts = requestedCourts === 2 && active.length >= 8 ? 2 : 1;
  const slotsNeeded = effectiveCourts * 4;

  // Group completed matches by round_number ascending
  const roundsMap = new Map<number, MatchRow[]>();
  for (const m of completedMatches) {
    if (!roundsMap.has(m.round_number)) {
      roundsMap.set(m.round_number, []);
    }
    roundsMap.get(m.round_number)!.push(m);
  }
  const sortedRoundNumbers = Array.from(roundsMap.keys()).sort((a, b) => a - b);

  // Keys of matches from the immediately preceding round (to prevent consecutive identical games)
  const lastRoundKeys = new Set<string>();
  if (sortedRoundNumbers.length > 0) {
    const lastRoundMatches =
      roundsMap.get(sortedRoundNumbers[sortedRoundNumbers.length - 1]) || [];
    for (const m of lastRoundMatches) {
      lastRoundKeys.add(canonicalMatchKey(m.team1_p1, m.team1_p2, m.team2_p1, m.team2_p2));
    }
  }

  // Compute sit-out streak & play ratio since joining for each active participant
  const playerQueueStats = shuffle(active).map((p) => {
    let consecutiveSitOuts = 0;
    let activeRoundsPresent = 0;
    let gamesPlayedSinceJoin = 0;

    for (const rNum of sortedRoundNumbers) {
      if (rNum < p.joined_round) continue;
      activeRoundsPresent += 1;
      const rMatches = roundsMap.get(rNum)!;
      const playedThisRound = rMatches.some(
        (m) =>
          m.team1_p1 === p.id ||
          m.team1_p2 === p.id ||
          m.team2_p1 === p.id ||
          m.team2_p2 === p.id
      );
      if (playedThisRound) {
        gamesPlayedSinceJoin += 1;
      }
    }

    // Walk backwards from latest round to count current consecutive sit-outs
    for (let i = sortedRoundNumbers.length - 1; i >= 0; i--) {
      const rNum = sortedRoundNumbers[i];
      if (rNum < p.joined_round) break;
      const rMatches = roundsMap.get(rNum)!;
      const playedThisRound = rMatches.some(
        (m) =>
          m.team1_p1 === p.id ||
          m.team1_p2 === p.id ||
          m.team2_p1 === p.id ||
          m.team2_p2 === p.id
      );
      if (playedThisRound) break;
      consecutiveSitOuts += 1;
    }

    // If a latecomer just joined mid-tournament and has 0 games so far, prioritize their debut game
    if (sortedRoundNumbers.length > 0 && activeRoundsPresent === 0 && gamesPlayedSinceJoin === 0) {
      consecutiveSitOuts = 1;
    }

    const playRatio =
      activeRoundsPresent > 0 ? gamesPlayedSinceJoin / activeRoundsPresent : 0;

    return {
      participant: p,
      consecutiveSitOuts,
      playRatio,
    };
  });

  playerQueueStats.sort((a, b) => {
    if (b.consecutiveSitOuts !== a.consecutiveSitOuts) {
      return b.consecutiveSitOuts - a.consecutiveSitOuts;
    }
    return a.playRatio - b.playRatio;
  });

  const selectedIds = playerQueueStats.slice(0, slotsNeeded).map((x) => x.participant.id);

  if (mode === 'mexicano') {
    return buildMexicanoMatches(
      selectedIds,
      participants,
      completedMatches,
      effectiveCourts,
      lastRoundKeys
    );
  }

  return buildAmericanoMatches(selectedIds, completedMatches, effectiveCourts, lastRoundKeys);
}

function buildMexicanoMatches(
  selectedIds: number[],
  allParticipants: ParticipantRow[],
  completedMatches: MatchRow[],
  courts: number,
  lastRoundKeys: Set<string>
): GeneratedMatch[] {
  // Round 1 (no history yet): random pairings
  if (completedMatches.length === 0) {
    const rnd = shuffle(selectedIds);
    const out: GeneratedMatch[] = [
      { courtNumber: 1, team1: [rnd[0], rnd[1]], team2: [rnd[2], rnd[3]] },
    ];
    if (courts === 2) {
      out.push({ courtNumber: 2, team1: [rnd[4], rnd[5]], team2: [rnd[6], rnd[7]] });
    }
    return out;
  }

  const standings = computeTournamentStandings(allParticipants, completedMatches);
  const rankIndex = new Map<number, number>();
  standings.forEach((s, idx) => rankIndex.set(s.participantId, idx));

  const ordered = shuffle(selectedIds).sort(
    (a, b) => (rankIndex.get(a) ?? 999) - (rankIndex.get(b) ?? 999)
  );

  const result: GeneratedMatch[] = [];
  for (let c = 0; c < courts; c++) {
    const [r1, r2, r3, r4] = ordered.slice(c * 4, c * 4 + 4);
    const candidates: Array<[[number, number], [number, number]]> = [
      // #1 & #4 vs #2 & #3
      [
        [r1, r4],
        [r2, r3],
      ],
      // #1 & #3 vs #2 & #4 (used if #1&#4 vs #2&#3 happened in the immediately previous round)
      [
        [r1, r3],
        [r2, r4],
      ],
      [
        [r1, r2],
        [r3, r4],
      ],
    ];

    const chosen =
      candidates.find(
        ([t1, t2]) => !lastRoundKeys.has(canonicalMatchKey(t1[0], t1[1], t2[0], t2[1]))
      ) || candidates[0];

    result.push({
      courtNumber: c + 1,
      team1: chosen[0],
      team2: chosen[1],
    });
  }

  return result;
}

function buildAmericanoMatches(
  selectedIds: number[],
  completedMatches: MatchRow[],
  courts: number,
  lastRoundKeys: Set<string>
): GeneratedMatch[] {
  const partnerCount = new Map<string, number>();
  const opponentCount = new Map<string, number>();

  const inc = (m: Map<string, number>, a: number, b: number) => {
    const k = pairKey(a, b);
    m.set(k, (m.get(k) || 0) + 1);
  };

  for (const m of completedMatches) {
    inc(partnerCount, m.team1_p1, m.team1_p2);
    inc(partnerCount, m.team2_p1, m.team2_p2);
    for (const a of [m.team1_p1, m.team1_p2]) {
      for (const b of [m.team2_p1, m.team2_p2]) {
        inc(opponentCount, a, b);
      }
    }
  }

  const scoreSingleCourt = (t1: [number, number], t2: [number, number]): number => {
    const mk = canonicalMatchKey(t1[0], t1[1], t2[0], t2[1]);
    const repeatPenalty = lastRoundKeys.has(mk) ? 1_000_000 : 0;
    const pCost =
      (partnerCount.get(pairKey(t1[0], t1[1])) || 0) ** 2 +
      (partnerCount.get(pairKey(t2[0], t2[1])) || 0) ** 2;
    const oCost =
      (opponentCount.get(pairKey(t1[0], t2[0])) || 0) ** 2 +
      (opponentCount.get(pairKey(t1[0], t2[1])) || 0) ** 2 +
      (opponentCount.get(pairKey(t1[1], t2[0])) || 0) ** 2 +
      (opponentCount.get(pairKey(t1[1], t2[1])) || 0) ** 2;
    return repeatPenalty + pCost * 100 + oCost * 10 + Math.random();
  };

  const bestForFour = (four: number[]): { team1: [number, number]; team2: [number, number]; cost: number } => {
    const [a, b, c, d] = four;
    const splits: Array<[[number, number], [number, number]]> = [
      [
        [a, b],
        [c, d],
      ],
      [
        [a, c],
        [b, d],
      ],
      [
        [a, d],
        [b, c],
      ],
    ];
    let best = { team1: splits[0][0], team2: splits[0][1], cost: Infinity };
    for (const [t1, t2] of splits) {
      const cost = scoreSingleCourt(t1, t2);
      if (cost < best.cost) {
        best = { team1: t1, team2: t2, cost };
      }
    }
    return best;
  };

  if (courts === 1) {
    const best = bestForFour(selectedIds);
    return [{ courtNumber: 1, team1: best.team1, team2: best.team2 }];
  }

  // 2 courts (8 players): evaluate all 35 partitions of 8 into two groups of 4
  // Fix index 0 in court 1 to avoid mirror duplicates (C(7,3) = 35)
  let bestTwoCourts: { c1: GeneratedMatch; c2: GeneratedMatch; cost: number } | null = null;
  const rest = selectedIds.slice(1);

  for (let i = 0; i < 7; i++) {
    for (let j = i + 1; j < 7; j++) {
      for (let k = j + 1; k < 7; k++) {
        const group1 = [selectedIds[0], rest[i], rest[j], rest[k]];
        const group2 = rest.filter((_, idx) => idx !== i && idx !== j && idx !== k);
        const b1 = bestForFour(group1);
        const b2 = bestForFour(group2);
        const totalCost = b1.cost + b2.cost;
        if (!bestTwoCourts || totalCost < bestTwoCourts.cost) {
          bestTwoCourts = {
            c1: { courtNumber: 1, team1: b1.team1, team2: b1.team2 },
            c2: { courtNumber: 2, team1: b2.team1, team2: b2.team2 },
            cost: totalCost,
          };
        }
      }
    }
  }

  return [bestTwoCourts!.c1, bestTwoCourts!.c2];
}

export interface PairStat {
  pairKey: string;
  player1Id: number;
  player1Name: string;
  player2Id: number;
  player2Name: string;
  games: number;
  wins: number;
  draws: number;
  losses: number;
  pointsFor: number;
  pointsAgainst: number;
  winRate: number;
  effectiveScore: number;
  avgPoints: number;
}

/**
 * Computes chemistry stats for every registered pair across finished tournaments.
 * Strongest & Weakest pairs require >= minGames (default 3) played together.
 */
export function computePairAnalytics(
  matchTeams: Array<{
    p1Id: number;
    p1Name: string;
    p2Id: number;
    p2Name: string;
    myScore: number;
    oppScore: number;
  }>,
  minGames = 3
): {
  strongestPair: PairStat | null;
  weakestPair: PairStat | null;
  allPairs: PairStat[];
} {
  const map = new Map<string, PairStat>();

  for (const row of matchTeams) {
    const [firstId, firstName, secondId, secondName] =
      row.p1Id < row.p2Id
        ? [row.p1Id, row.p1Name, row.p2Id, row.p2Name]
        : [row.p2Id, row.p2Name, row.p1Id, row.p1Name];

    const key = `${firstId}-${secondId}`;
    if (!map.has(key)) {
      map.set(key, {
        pairKey: key,
        player1Id: firstId,
        player1Name: firstName,
        player2Id: secondId,
        player2Name: secondName,
        games: 0,
        wins: 0,
        draws: 0,
        losses: 0,
        pointsFor: 0,
        pointsAgainst: 0,
        winRate: 0,
        effectiveScore: 0,
        avgPoints: 0,
      });
    }

    const st = map.get(key)!;
    // Always keep latest display name
    st.player1Name = firstName;
    st.player2Name = secondName;
    st.games += 1;
    st.pointsFor += row.myScore;
    st.pointsAgainst += row.oppScore;
    if (row.myScore > row.oppScore) st.wins += 1;
    else if (row.myScore === row.oppScore) st.draws += 1;
    else st.losses += 1;
  }

  const allPairs = Array.from(map.values()).map((p) => ({
    ...p,
    winRate: p.games > 0 ? Math.round((p.wins / p.games) * 100) : 0,
    effectiveScore: p.games > 0 ? (p.wins + p.draws * 0.5) / p.games : 0,
    avgPoints: p.games > 0 ? p.pointsFor / p.games : 0,
  }));

  allPairs.sort((a, b) => {
    if (Math.abs(b.effectiveScore - a.effectiveScore) > 1e-6) {
      return b.effectiveScore - a.effectiveScore;
    }
    if (Math.abs(b.avgPoints - a.avgPoints) > 1e-6) {
      return b.avgPoints - a.avgPoints;
    }
    return b.games - a.games;
  });

  const qualified = allPairs.filter((p) => p.games >= minGames);
  const strongestPair = qualified.length >= 1 ? qualified[0] : null;
  const weakestPair = qualified.length >= 2 ? qualified[qualified.length - 1] : null;

  return { strongestPair, weakestPair, allPairs };
}
