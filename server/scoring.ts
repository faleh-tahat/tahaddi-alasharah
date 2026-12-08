// Score management: all points are computed here, on the server.
import type { Answer, TeamId } from '../shared/game';

export const GOLDEN_MULTIPLIER = 2;

export const answerPoints = (answer: Answer, golden: boolean) => answer.points * (golden ? GOLDEN_MULTIPLIER : 1);

export function award(scores: number[], team: TeamId, points: number): number[] {
  const updated = [...scores];
  updated[team] += points;
  return updated;
}

/** Competition ranking: equal scores share a standing (1, 1, 3, …). */
export function standings(scores: number[]): number[] {
  return scores.map(score => 1 + scores.filter(other => other > score).length);
}

export function winner(scores: number[]): TeamId | 'tie' {
  const top = Math.max(...scores);
  const leaders = scores.flatMap((score, team) => score === top ? [team] : []);
  return leaders.length === 1 ? leaders[0] : 'tie';
}
