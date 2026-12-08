// Turn management: the turn always moves to the next team, wrapping after the last one.
import type { TeamId } from '../shared/game';

export const nextTeam = (team: TeamId, teams: number): TeamId => (team + 1) % teams;
