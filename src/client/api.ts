import type {
  CampaignResponse,
  CampaignSubmitRequest,
  LeaderboardResponse,
  PuzzleResponse,
  SubmitRequest,
  SubmitResponse,
} from '../shared/api';

function readMessage(body: unknown): string | null {
  if (typeof body === 'object' && body !== null && 'message' in body) {
    return typeof body.message === 'string' ? body.message : null;
  }
  return null;
}

async function ensureOk(response: Response): Promise<void> {
  if (response.ok) return;
  const body: unknown = await response.json().catch(() => null);
  throw new Error(readMessage(body) ?? `Request failed (${response.status})`);
}

function postJson(url: string, body: unknown): Promise<Response> {
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

/** `start` marks the server-side timer for today's daily challenge. */
export async function fetchPuzzle(start = false): Promise<PuzzleResponse> {
  const response = await fetch(start ? '/api/puzzle?start=1' : '/api/puzzle');
  await ensureOk(response);
  const data: PuzzleResponse = await response.json();
  return data;
}

export async function submitResult(request: SubmitRequest): Promise<SubmitResponse> {
  const response = await postJson('/api/submit', request);
  await ensureOk(response);
  const data: SubmitResponse = await response.json();
  return data;
}

export async function fetchLeaderboard(date: string): Promise<LeaderboardResponse> {
  const response = await fetch(`/api/leaderboard?date=${encodeURIComponent(date)}`);
  await ensureOk(response);
  const data: LeaderboardResponse = await response.json();
  return data;
}

export async function fetchCampaign(): Promise<CampaignResponse> {
  const response = await fetch('/api/campaign');
  await ensureOk(response);
  const data: CampaignResponse = await response.json();
  return data;
}

export async function submitCampaign(request: CampaignSubmitRequest): Promise<CampaignResponse> {
  const response = await postJson('/api/campaign', request);
  await ensureOk(response);
  const data: CampaignResponse = await response.json();
  return data;
}
