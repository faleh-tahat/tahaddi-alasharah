// Match persistence. Each judge action is committed in one SQLite transaction that writes the authoritative
// snapshot, the archive tables (teams, rounds, abilities, moves) and question usage together.
import { createHash, randomBytes, randomInt } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Action, Settings } from '../shared/game';
import { transaction } from './db';
import { upgradeGame, type Game } from './engine';
import type { QuestionBank } from './questions';
import { standings, winner } from './scoring';

export const secret = () => randomBytes(32).toString('base64url');
export const digest = (value: string) => createHash('sha256').update(value).digest('hex');
export const newPin = () => String(randomInt(100_000_000)).padStart(8, '0');
export type MatchRecord = { game: Game; host: string; judge?: string; invite: string; pin: string; expires: number; attempts: number };
export type ArchiveTeam = { name: string; score: number; standing: number };
export type ArchiveSummary = {
  id: string; number: number; status: 'open' | 'finished'; phase: string; createdAt: number; updatedAt: number;
  finishedAt: number | null; winner: string | null; teams: ArchiveTeam[]; rounds: number;
};
type Row = Record<string, unknown>;

export function openMatchStore(db: DatabaseSync, bank: QuestionBank) {
  const statements = {
    select: db.prepare('SELECT * FROM matches WHERE id = ?'),
    upsert: db.prepare(`INSERT INTO matches (id, number, status, created_at, updated_at, finished_at, winner, host, judge, invite, pin, expires, attempts, version, phase, timer_ends, state)
      VALUES ($id, $number, $status, $now, $now, $finished, $winner, $host, $judge, $invite, $pin, $expires, $attempts, $version, $phase, $timer, $state)
      ON CONFLICT(id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at,
        finished_at = CASE WHEN excluded.status = 'finished' THEN COALESCE(matches.finished_at, excluded.finished_at) ELSE NULL END,
        winner = excluded.winner, host = excluded.host, judge = excluded.judge, invite = excluded.invite, pin = excluded.pin,
        expires = excluded.expires, attempts = excluded.attempts, version = excluded.version, phase = excluded.phase,
        timer_ends = excluded.timer_ends, state = excluded.state`),
    nextNumber: db.prepare('SELECT COALESCE(MAX(number), 0) + 1 AS n FROM matches'),
    running: db.prepare("SELECT * FROM matches WHERE phase = 'active' AND timer_ends IS NOT NULL"),
    receipt: db.prepare('SELECT 1 FROM command_receipts WHERE match_id = ? AND action_id = ?'),
    record: db.prepare('INSERT INTO command_receipts (match_id, action_id) VALUES (?, ?)'),
    clearTeams: db.prepare('DELETE FROM match_teams WHERE match_id = ?'),
    team: db.prepare('INSERT INTO match_teams (match_id, position, name, score, standing) VALUES (?, ?, ?, ?, ?)'),
    clearRounds: db.prepare('DELETE FROM match_rounds WHERE match_id = ?'),
    round: db.prepare(`INSERT INTO match_rounds (match_id, number, question_id, question_text, category, golden, points, found, misses, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    clearAbilities: db.prepare('DELETE FROM ability_uses WHERE match_id = ?'),
    ability: db.prepare('INSERT INTO ability_uses (match_id, ability, team, round, progress, target, outcome) VALUES (?, ?, ?, ?, ?, ?, ?)'),
    nextMove: db.prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS n FROM moves WHERE match_id = ?'),
    move: db.prepare('INSERT INTO moves (match_id, seq, at, action, team, detail) VALUES (?, ?, ?, ?, ?, ?)'),
    list: db.prepare(`SELECT m.id, m.number, m.status, m.phase, m.created_at, m.updated_at, m.finished_at, m.winner,
        (SELECT json_group_array(json_object('name', name, 'score', score, 'standing', standing))
           FROM (SELECT * FROM match_teams t WHERE t.match_id = m.id ORDER BY position)) AS teams,
        (SELECT COUNT(*) FROM match_rounds r WHERE r.match_id = m.id AND r.status != 'ready') AS rounds
      FROM matches m ORDER BY m.number DESC LIMIT 500`),
    rounds: db.prepare('SELECT * FROM match_rounds WHERE match_id = ? ORDER BY number'),
    abilities: db.prepare('SELECT * FROM ability_uses WHERE match_id = ? ORDER BY round, team'),
    moves: db.prepare('SELECT seq, at, action, team, detail FROM moves WHERE match_id = ? ORDER BY seq'),
    remove: db.prepare('DELETE FROM matches WHERE id = ?')
  };
  const parse = (row: Row): MatchRecord => ({
    game: upgradeGame(JSON.parse(String(row.state)) as Game), host: String(row.host), judge: row.judge ? String(row.judge) : undefined,
    invite: String(row.invite), pin: String(row.pin), expires: Number(row.expires), attempts: Number(row.attempts)
  });
  function write(record: MatchRecord, now: number) {
    const { game } = record;
    const { state } = game;
    const finished = state.phase === 'final';
    statements.upsert.run({
      id: game.id, number: game.number, status: finished ? 'finished' : 'open', now, finished: finished ? now : null,
      winner: finished ? String(winner(state.scores)) : null, host: record.host, judge: record.judge ?? null,
      invite: record.invite, pin: record.pin, expires: record.expires, attempts: record.attempts, version: game.version,
      phase: state.phase, timer: state.phase === 'active' ? state.timer?.endsAt ?? null : null, state: JSON.stringify(game)
    });
  }
  function syncArchive(record: MatchRecord, now: number) {
    const { game } = record;
    const { state, id } = game;
    const ranks = standings(state.scores);
    statements.clearTeams.run(id);
    state.settings.teams.forEach((name, team) => statements.team.run(id, team, name, state.scores[team] ?? 0, ranks[team]));
    statements.clearRounds.run(id);
    const current = state.round ? [state.round] : [];
    for (const round of [...state.previous, ...current]) {
      const question = game.questions[round.questionId];
      const status = round !== state.round ? 'done' : state.phase === 'ready' ? 'ready' : state.phase === 'active' ? 'active' : 'done';
      statements.round.run(id, round.number, round.questionId, question?.text ?? '', question?.category ?? '', Number(round.golden),
        JSON.stringify(round.points), Object.keys(round.owners).length, round.misses, status);
    }
    statements.clearAbilities.run(id);
    for (const use of state.abilities) statements.ability.run(id, use.kind, use.team, use.round, use.count, use.limit, use.outcome);
  }
  return {
    nextNumber: () => Number((statements.nextNumber.get() as Row).n),
    get(id: string) {
      const row = statements.select.get(id) as Row | undefined;
      return row ? parse(row) : undefined;
    },
    /** Saves pairing changes or a brand-new match. */
    put(record: MatchRecord, now = Date.now()) {
      transaction(db, () => {
        write(record, now);
        syncArchive(record, now);
      });
    },
    /** Saves the result of a judge action atomically, with its receipt (duplicate protection) and move log entry. */
    commit(record: MatchRecord, now: number, entry?: { actionId: string; action: Action | { type: 'timeout' }; team: number }) {
      transaction(db, () => {
        write(record, now);
        syncArchive(record, now);
        if (!entry) return;
        // A question is consumed the moment a round shows it, inside this same transaction.
        const { round } = record.game.state;
        if (entry.action.type === 'start' && round) bank.markUsed(round.questionId, record.game.id, round.number, now);
        if (!entry.actionId.startsWith('server:')) statements.record.run(record.game.id, entry.actionId);
        const seq = Number((statements.nextMove.get(record.game.id) as Row).n);
        statements.move.run(record.game.id, seq, now, entry.action.type, entry.team,
          JSON.stringify({ action: entry.action, scores: record.game.state.scores, active: record.game.state.active }));
      });
    },
    running: () => (statements.running.all() as Row[]).map(parse),
    seen: (id: string, actionId: string) => Boolean(statements.receipt.get(id, actionId)),
    list(): ArchiveSummary[] {
      return (statements.list.all() as Row[]).map(row => ({
        id: String(row.id), number: Number(row.number), status: row.status as ArchiveSummary['status'], phase: String(row.phase),
        createdAt: Number(row.created_at), updatedAt: Number(row.updated_at),
        finishedAt: row.finished_at == null ? null : Number(row.finished_at), winner: row.winner == null ? null : String(row.winner),
        teams: JSON.parse(String(row.teams ?? '[]')) as ArchiveTeam[], rounds: Number(row.rounds)
      }));
    },
    details(id: string) {
      const record = this.get(id);
      if (!record) return undefined;
      const summary = this.list().find(item => item.id === id)!;
      const settings: Settings = record.game.state.settings;
      return {
        ...summary, settings,
        rounds: (statements.rounds.all(id) as Row[]).map(row => ({
          number: Number(row.number), questionId: String(row.question_id), question: String(row.question_text),
          category: String(row.category), golden: Boolean(row.golden), points: JSON.parse(String(row.points)) as number[],
          found: Number(row.found), misses: Number(row.misses), status: String(row.status)
        })),
        abilities: (statements.abilities.all(id) as Row[]).map(row => ({
          ability: String(row.ability), team: Number(row.team), round: Number(row.round),
          progress: Number(row.progress), target: Number(row.target), outcome: String(row.outcome)
        }))
      };
    },
    moves: (id: string) => (statements.moves.all(id) as Row[]).map(row => ({
      seq: Number(row.seq), at: Number(row.at), action: String(row.action), team: row.team == null ? null : Number(row.team),
      detail: JSON.parse(String(row.detail)) as unknown
    })),
    remove: (id: string) => transaction(db, () => {
      statements.remove.run(id);
      db.prepare('DELETE FROM command_receipts WHERE match_id = ?').run(id);
    })
  };
}
export type MatchStore = ReturnType<typeof openMatchStore>;
