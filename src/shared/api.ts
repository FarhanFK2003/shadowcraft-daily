import type { Voxel } from './voxel';

export type PlayerResult = {
  moves: number;
  timeMs: number;
  /** Server-verified similarity (%); a verified exact match is 100. */
  score: number;
  completedAt: number;
};

export type StreakInfo = {
  current: number;
  longest: number;
};

export type LeaderboardEntry = {
  rank: number;
  username: string;
  moves: number;
  timeSec: number;
};

export type PuzzleResponse = {
  type: 'puzzle';
  date: string;
  number: number;
  username: string | null;
  result: PlayerResult | null;
  streak: StreakInfo;
};

export type SubmitRequest = {
  date: string;
  moves: number;
  voxels: Voxel[];
};

export type SubmitResponse = {
  type: 'submit';
  result: PlayerResult;
  /** True when this submission replaced the stored result with a better one. */
  improved: boolean;
  firstCompletion: boolean;
  streak: StreakInfo;
  rank: number | null;
};

export type LeaderboardResponse = {
  type: 'leaderboard';
  date: string;
  total: number;
  entries: LeaderboardEntry[];
  player: LeaderboardEntry | null;
};

/** Best move count per completed campaign level id. */
export type CampaignResponse = {
  type: 'campaign';
  progress: Record<string, number>;
};

export type CampaignSubmitRequest = {
  levelId: number;
  moves: number;
  voxels: Voxel[];
};

export type ErrorResponse = {
  status: 'error';
  message: string;
};
