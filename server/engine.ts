// Game engine: a pure state machine. Every action returns a new Game; persistence and sockets live elsewhere.
import {
  ANSWERS_PER_QUESTION, defaults, noQuestionsMessage,
  type AbilityOutcome, type Action, type ActiveAbility, type Effect, type JudgeState, type Phase,
  type PublicState, type Question, type Settings, type TeamId, type Timer
} from '../shared/game';
import { activate, activationError, conclude, emptyLedger, progress, upgradeLedger, type AbilityLedger } from './abilities';
import { answerPoints, award, standings, winner } from './scoring';
import { nextTeam } from './turns';

export type Round = {
  number: number; questionId: string; starter: TeamId; points: number[];
  owners: Record<string, TeamId>; misses: number; golden: boolean;
};
export type Snapshot = {
  phase: Phase; settings: Settings; scores: number[]; active: TeamId;
  round?: Round; previous: Round[]; timer?: Timer; ability?: ActiveAbility; abilities: AbilityLedger;
};
export type Game = {
  id: string; number: number; version: number; state: Snapshot; effect?: Effect;
  history: { before: Snapshot; time: number; action: Action['type'] | 'timeout' }[];
  /** Question snapshots taken when a round selected them, so later edits never change a running or archived match. */
  questions: Record<string, Question>;
};
/** Supplied by the server (SQLite) or by tests. */
export type QuestionSource = {
  pick(settings: Settings, exclude: string[], questionId?: string): Question | undefined;
  available(settings: Settings, exclude: string[]): number;
  total(): number;
};
type EngineAction = Action | { type: 'timeout' };

const HISTORY_LIMIT = 60;
export class RuleError extends Error {}
function requireRule(condition: unknown, message = 'هذا الإجراء غير متاح الآن.'): asserts condition {
  if (!condition) throw new RuleError(message);
}
const zeros = (count: number) => Array.from({ length: count }, () => 0);
const fresh = (settings: Settings, phase: Phase): Snapshot => ({
  phase, settings: structuredClone(settings), scores: zeros(settings.teams.length), active: settings.starter,
  previous: [], abilities: emptyLedger()
});
export const createGame = (id: string, number: number, settings = defaults, phase: Phase = 'waiting'): Game =>
  ({ id, number, version: 0, state: fresh(settings, phase), history: [], questions: {} });
/** Brings a saved game up to the current format (used when loading from the database). */
export function upgradeGame(game: Game): Game {
  game.state.abilities = upgradeLedger(game.state.abilities);
  for (const entry of game.history) entry.before.abilities = upgradeLedger(entry.before.abilities);
  return game;
}

const newTimer = (settings: Settings, now: number, running: boolean): Timer | undefined => {
  if (!settings.timer) return undefined;
  const duration = settings.seconds * 1000;
  return { duration, remaining: duration, endsAt: running ? now + duration : null };
};
function freeze(timer: Timer, now: number) {
  if (timer.endsAt === null) return;
  timer.remaining = Math.max(0, timer.endsAt - now);
  timer.endsAt = null;
}
export const expired = (game: Game, now: number) =>
  game.state.phase === 'active' && game.state.timer?.endsAt != null && game.state.timer.endsAt <= now;

function endAbility(state: Snapshot, outcome: Exclude<AbilityOutcome, 'active'>) {
  if (!state.ability) return;
  conclude(state.ability, state.abilities, outcome);
  state.ability = undefined;
}
/** A new attempt for the active team: fresh per-attempt timer. */
const nextAttempt = (state: Snapshot, now: number, running = true) => { state.timer = newTimer(state.settings, now, running); };
function passTurn(state: Snapshot, now: number, running = true) {
  state.active = nextTeam(state.active, state.settings.teams.length);
  nextAttempt(state, now, running);
}
function closeRound(state: Snapshot, now: number, outcome: Exclude<AbilityOutcome, 'active'>) {
  endAbility(state, outcome);
  if (state.timer) freeze(state.timer, now);
  state.phase = 'roundEnd';
}
function selectRound(game: Game, source: QuestionSource | undefined, now: number, questionId?: string) {
  const { state } = game;
  requireRule(source, 'بنك الأسئلة غير متاح.');
  const used = state.previous.map(round => round.questionId);
  requireRule(!questionId || !used.includes(questionId), 'هذا السؤال استُخدم في هذه المباراة.');
  const question = source.pick(state.settings, used, questionId);
  requireRule(question, questionId ? 'هذا السؤال غير متاح. اختر سؤالًا آخر.'
    : 'نفدت الأسئلة المتاحة لإعدادات هذه المباراة. أضف أسئلة أو أعد تفعيل أسئلة مستخدمة من لوحة الإدارة، أو أنهِ المباراة.');
  game.questions[question.id] = question;
  const { settings } = state;
  const old = state.round;
  const number = state.previous.length + 1;
  const starter = old ? nextTeam(old.starter, settings.teams.length) : settings.starter;
  state.round = {
    number, questionId: question.id, starter, points: zeros(settings.teams.length), owners: {}, misses: 0,
    golden: settings.golden && number === settings.rounds
  };
  state.active = starter;
  state.ability = undefined;
  state.timer = newTimer(settings, now, false);
  state.phase = 'ready';
}

export function transition(game: Game, action: EngineAction, now = Date.now(), source?: QuestionSource): Game {
  const next = structuredClone(game);
  const { state } = next;
  const round = state.round;
  const active = state.phase === 'active';
  const version = ++next.version;
  next.effect = undefined;
  const effect = (kind: Effect['kind'], details?: Omit<Effect, 'kind' | 'at' | 'version'>) => {
    next.effect = { kind, version, at: now, ...details };
  };
  if (action.type === 'undo') {
    const saved = next.history.pop();
    requireRule(saved, 'لا يوجد إجراء للتراجع عنه.');
    const timer = saved.before.timer;
    if (timer?.endsAt != null) {
      // Resume the clock with the time that was left when the undone action happened.
      const remaining = Math.max(0, timer.endsAt - saved.time);
      saved.before.timer = { ...timer, remaining: remaining || timer.duration, endsAt: remaining ? now + remaining : null };
    }
    next.state = saved.before;
    return next;
  }
  if (action.type !== 'sound') {
    next.history.push({ before: structuredClone(game.state), time: now, action: action.type });
    if (next.history.length > HISTORY_LIMIT) next.history.shift();
  }
  switch (action.type) {
    case 'configure': {
      requireRule(state.phase === 'setup');
      requireRule(source, 'بنك الأسئلة غير متاح.');
      const { settings } = action;
      requireRule(settings.starter < settings.teams.length, 'اختر فريق البداية من الفرق المسجلة.');
      const count = source.available(settings, []);
      requireRule(count > 0, source.total() === 0 ? noQuestionsMessage : 'لا توجد أسئلة متاحة تطابق الفئات والصعوبة المختارة.');
      requireRule(count >= settings.rounds, 'الأسئلة المتاحة (' + count + ') أقل من عدد الجولات (' + settings.rounds + '). قلّل الجولات أو أضف أسئلة.');
      next.state = fresh(settings, 'setup');
      break;
    }
    case 'begin':
      requireRule(state.phase === 'setup');
      selectRound(next, source, now);
      break;
    case 'choose':
      requireRule(state.phase === 'ready' && round && action.questionId);
      if (action.questionId !== round.questionId) {
        const { number, starter, golden } = round;
        const { ability, active: team } = state;
        selectRound(next, source, now, action.questionId);
        Object.assign(state.round!, { number, starter, golden });
        state.active = team;
        state.ability = ability;
      }
      break;
    case 'start':
      requireRule(state.phase === 'ready' && round);
      round.starter = state.active;
      state.phase = 'active';
      nextAttempt(state, now);
      break;
    case 'correct': {
      requireRule(active && round && !expired(game, now));
      const answer = next.questions[round.questionId]?.answers.find(item => item.id === action.answerId);
      requireRule(answer, 'الإجابة غير متاحة.');
      requireRule(!Object.hasOwn(round.owners, answer.id), 'كُشفت هذه الإجابة بالفعل.');
      const team = state.active;
      const points = answerPoints(answer, round.golden);
      round.owners[answer.id] = team;
      round.points = award(round.points, team, points);
      state.scores = award(state.scores, team, points);
      effect('correct', { rank: answer.rank, team, points });
      const limitReached = state.ability ? progress(state.ability, state.abilities) : true;
      if (Object.keys(round.owners).length === ANSWERS_PER_QUESTION) closeRound(state, now, limitReached ? 'completed' : 'stopped');
      else if (!limitReached) nextAttempt(state, now);
      else {
        endAbility(state, 'completed');
        passTurn(state, now);
      }
      break;
    }
    case 'wrong':
      requireRule(active && round && !expired(game, now));
      round.misses++;
      endAbility(state, 'failed');
      passTurn(state, now);
      effect('wrong', { team: state.active });
      break;
    case 'timeout':
      requireRule(expired(game, now) && round);
      round.misses++;
      endAbility(state, 'failed');
      // The next team's clock waits for the judge, so an unattended game cannot cycle through turns.
      passTurn(state, now, false);
      effect('timeout', { team: state.active });
      break;
    case 'switch': {
      requireRule((active || state.phase === 'ready') && round);
      const target = action.team ?? nextTeam(state.active, state.settings.teams.length);
      requireRule(Number.isInteger(target) && target >= 0 && target < state.settings.teams.length, 'الفريق غير موجود.');
      requireRule(target !== state.active, 'الدور لهذا الفريق بالفعل.');
      endAbility(state, 'stopped');
      state.active = target;
      if (active) nextAttempt(state, now);
      effect('turn', { team: target });
      break;
    }
    case 'ability': {
      requireRule((active || state.phase === 'ready') && round);
      const found = Object.keys(round.owners).length;
      const issue = activationError(action.ability, state.active, state.abilities, state.ability, found);
      requireRule(!issue, issue);
      state.ability = activate(action.ability, state.active, round.number, found, state.abilities);
      if (active) nextAttempt(state, now);
      effect('ability', { team: state.active, ability: action.ability });
      break;
    }
    case 'pause':
      requireRule(active && state.timer?.endsAt != null && !expired(game, now));
      freeze(state.timer, now);
      break;
    case 'resume':
      requireRule(active && state.timer && state.timer.endsAt === null);
      if (state.timer.remaining <= 0) state.timer.remaining = state.timer.duration;
      state.timer.endsAt = now + state.timer.remaining;
      break;
    case 'restartTimer':
      requireRule(active && state.timer && !expired(game, now));
      nextAttempt(state, now);
      break;
    case 'endRound':
      requireRule(active);
      closeRound(state, now, 'stopped');
      effect('round');
      break;
    case 'next':
      requireRule(state.phase === 'roundEnd' && round && round.number < state.settings.rounds);
      state.previous.push(round);
      selectRound(next, source, now, action.questionId);
      break;
    case 'restartRound':
      requireRule((active || state.phase === 'roundEnd') && round);
      endAbility(state, 'stopped');
      state.scores = state.scores.map((score, team) => score - round.points[team]);
      state.abilities = state.abilities.filter(use => use.round !== round.number);
      state.active = round.starter;
      state.timer = newTimer(state.settings, now, false);
      state.round = { ...round, points: zeros(state.settings.teams.length), owners: {}, misses: 0 };
      state.phase = 'ready';
      break;
    case 'finish':
      requireRule(active || state.phase === 'roundEnd' || state.phase === 'ready');
      if (active) closeRound(state, now, 'stopped');
      endAbility(state, 'stopped');
      if (state.phase === 'roundEnd' && round) state.previous.push(round);
      state.round = undefined;
      state.timer = undefined;
      state.phase = 'final';
      effect('victory');
      break;
    case 'newGame':
      throw new RuleError('تُنشأ المباراة الجديدة من الخادم.');
    case 'sound':
      requireRule(state.phase !== 'waiting');
      state.settings.sound = action.enabled;
      break;
  }
  return next;
}

export function publicView(game: Game, connected: boolean, now = Date.now()): PublicState {
  const { state } = game;
  const { round, phase, settings } = state;
  const question = round && game.questions[round.questionId];
  const visible = phase === 'active' || phase === 'roundEnd';
  const ranks = standings(state.scores);
  return {
    id: game.id, number: game.number, version: game.version, phase, connected, now,
    teams: settings.teams.map((name, team) => ({
      name, score: state.scores[team] ?? 0, roundPoints: round?.points[team] ?? 0, standing: ranks[team]
    })),
    active: state.active, round: round?.number ?? state.previous.length, total: settings.rounds,
    completed: state.previous.length + Number(phase === 'roundEnd'),
    found: round ? Object.keys(round.owners).length : 0, misses: round?.misses ?? 0, golden: Boolean(round?.golden),
    sound: settings.sound, timer: visible ? state.timer : undefined, effect: game.effect,
    ability: state.ability, abilities: state.abilities, winner: phase === 'final' ? winner(state.scores) : undefined,
    question: visible && question ? { text: question.text, category: question.category, kind: question.kind } : undefined,
    // Hidden answers never leave the server: only revealed (or round-end) slots carry text.
    slots: visible && round && question ? question.answers.map(answer => {
      const owner = round.owners[answer.id];
      return {
        id: answer.id, rank: answer.rank, points: answerPoints(answer, round.golden), owner,
        text: phase === 'roundEnd' || owner !== undefined ? answer.text : undefined
      };
    }) : []
  };
}
export function judgeView(game: Game, connected: boolean): JudgeState {
  const { state } = game;
  return {
    ...publicView(game, connected), timer: state.round ? state.timer : undefined, settings: state.settings,
    privateQuestion: state.round ? game.questions[state.round.questionId] : undefined,
    used: state.previous.map(round => round.questionId), canUndo: game.history.length > 0
  };
}
