export interface Player {
  id: number;
  name: string;
  created_at: string;
}

export interface Tournament {
  id: number;
  mode: 'americano' | 'mexicano';
  points_per_game: number;
  courts: number;
  status: 'active' | 'finished';
  season: string;
  telegram_sent: number;
  created_at: string;
  finished_at: string | null;
}

export interface Participant {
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

export interface Match {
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

export interface FullTournamentPayload {
  tournament: Tournament;
  participants: Participant[];
  matches: Match[];
  standings: StandingEntry[];
}

export interface LeaderboardEntry {
  playerId: number;
  name: string;
  points: number;
  tournamentsPlayed: number;
  winsFirstPlace: number;
  gamesPlayed: number;
  gameWins: number;
  pointsFor: number;
  avgTournamentPoints: number;
  winRate: number;
  avgGameScore: number;
  breakdown: Array<{
    tournamentId: number;
    finishedAt: string;
    mode: string;
    place: number;
    pointsAwarded: number;
  }>;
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

export interface HistoryItem {
  id: number;
  mode: 'americano' | 'mexicano';
  season: string;
  telegram_sent: number;
  finished_at: string;
  games_count: number;
  podium: Array<{
    display_name: string;
    final_place: number;
    is_guest: number;
    points_awarded: number | null;
  }>;
}
