import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaults, teamName, type AbilityKind, type Action, type Settings } from '../shared/game';
import { createGame, expired, judgeView, publicView, transition, upgradeGame, type Game, type QuestionSource } from '../server/engine';
import { fixtureQuestion, fixtureSource } from './fixtures';

const bank = () => fixtureSource([fixtureQuestion('q1'), fixtureQuestion('q2', 'list'), fixtureQuestion('q3'), fixtureQuestion('q4')]);
function setup(options: Partial<Settings> = {}, source: QuestionSource = bank()) {
  const teams = options.teams ?? [teamName(0), teamName(1), teamName(2)];
  let game = createGame('test-match1', 1, defaults, 'setup');
  game = transition(game, { type: 'configure', settings: { ...defaults, rounds: 2, teams, ...options } }, 0, source);
  return transition(game, { type: 'begin' }, 0, source);
}
const run = (game: Game, actions: Action[], now = 1000, source?: QuestionSource) =>
  actions.reduce((current, action) => transition(current, action, now, source), game);
const start = (game = setup()) => transition(game, { type: 'start' }, 1000);
const correct = (answerId: string): Action => ({ type: 'correct', answerId });
const wrong: Action = { type: 'wrong' };
const use = (game: Game, kind: AbilityKind, team?: number) =>
  game.state.abilities.find(entry => entry.kind === kind && (team === undefined || entry.team === team));

test('turn passes to the next team after every correct AND wrong answer, wrapping after the last team', () => {
  let game = start();
  assert.equal(game.state.active, 0);
  game = transition(game, correct('r1'));
  assert.deepEqual(game.state.scores, [100, 0, 0]);
  assert.equal(game.state.active, 1, 'correct answer passes the turn');
  game = transition(game, wrong);
  assert.deepEqual(game.state.scores, [100, 0, 0]);
  assert.equal(game.state.active, 2, 'wrong answer passes the turn');
  game = transition(game, correct('r10'));
  assert.equal(game.state.active, 0, 'wraps back to the first team');
  assert.deepEqual(game.state.scores, [100, 0, 10]);
});

test('an answer cannot be scored twice, and 8 teams rotate correctly', () => {
  const teams = Array.from({ length: 8 }, (_, index) => teamName(index));
  let game = start(setup({ teams }));
  game = transition(game, correct('r1'));
  assert.throws(() => transition(game, correct('r1')), /بالفعل/);
  for (let i = 0; i < 8; i++) game = transition(game, wrong);
  assert.equal(game.state.active, 1);
  assert.equal(publicView(game, true).teams.length, 8);
  assert.throws(() => transition(createGame('x', 1, defaults, 'setup'), {
    type: 'configure', settings: { ...defaults, teams, starter: 9 }
  }, 0, bank()));
});

test('list questions score 55 each; both kinds total 550; golden final round doubles points', () => {
  const source = bank();
  let game = start(setup({ rounds: 2, golden: true }, source));
  assert.equal(game.state.round!.golden, false);
  for (let i = 1; i <= 10; i++) game = transition(game, correct('r' + i));
  assert.equal(game.state.phase, 'roundEnd', 'ten answers end the round');
  assert.equal(game.state.scores.reduce((a, b) => a + b, 0), 550);
  game = start(transition(game, { type: 'next', questionId: 'q2' }, 1000, source));
  assert.equal(game.state.round!.golden, true);
  assert.equal(publicView(game, true).golden, true);
  const before = [...game.state.scores];
  game = transition(game, correct('r1'));
  assert.equal(game.state.scores[game.state.round!.owners.r1] - before[game.state.round!.owners.r1], 110, '55 × 2');
  assert.equal(publicView(game, true).slots[0].points, 110);
});

test('هات جوابين: team keeps the turn after the first correct answer and passes after the second', () => {
  let game = run(start(), [{ type: 'ability', ability: 'double' }, correct('r1')]);
  assert.equal(game.state.active, 0);
  assert.deepEqual(game.state.ability, { kind: 'double', team: 0, count: 1, limit: 2 });
  game = transition(game, correct('r2'));
  assert.equal(game.state.active, 1);
  assert.equal(game.state.ability, undefined);
  assert.equal(use(game, 'double')?.outcome, 'completed');
  assert.deepEqual(game.state.scores, [190, 0, 0]);
});

test('each team may use each ability once: other teams keep theirs, the same team cannot repeat it', () => {
  let game = run(start(), [{ type: 'ability', ability: 'double' }, correct('r1'), correct('r2')]);
  assert.equal(game.state.active, 1);
  game = transition(game, { type: 'ability', ability: 'double' });
  assert.deepEqual(game.state.ability, { kind: 'double', team: 1, count: 0, limit: 2 }, 'another team may use the same ability');
  game = run(game, [wrong, wrong]);
  assert.equal(game.state.active, 0);
  assert.throws(() => transition(game, { type: 'ability', ability: 'double' }), /استخدم هذا الفريق/, 'the same team cannot repeat it');
  game = transition(game, { type: 'ability', ability: 'five' });
  assert.equal(game.state.ability?.kind, 'five', 'the team keeps its other abilities');
  assert.deepEqual(game.state.abilities.map(entry => [entry.kind, entry.team, entry.outcome]),
    [['double', 0, 'completed'], ['double', 1, 'failed'], ['five', 0, 'active']]);
  assert.equal(publicView(game, true).abilities.length, 3);
  assert.deepEqual(transition(game, { type: 'restartRound' }).state.abilities, [], 'restarting the round returns its uses');
});

test('matches saved with the earlier one-per-match ability format are upgraded on load', () => {
  const saved = start();
  (saved.state as unknown as { abilities: unknown }).abilities = { double: { team: 1, round: 1, count: 2, limit: 2, outcome: 'completed' }, five: null, sweep: null };
  assert.deepEqual(upgradeGame(saved).state.abilities, [{ kind: 'double', team: 1, round: 1, count: 2, limit: 2, outcome: 'completed' }]);
});

test('هات 5: up to five, first wrong answer ends it, points are kept', () => {
  let game = run(start(), [{ type: 'ability', ability: 'five' }, correct('r1'), correct('r2')]);
  assert.equal(publicView(game, true).ability?.count, 2);
  game = transition(game, wrong);
  assert.equal(game.state.ability, undefined);
  assert.equal(use(game, 'five')?.outcome, 'failed');
  assert.equal(game.state.active, 1);
  assert.deepEqual(game.state.scores, [190, 0, 0]);
  let full = run(start(), [{ type: 'ability', ability: 'five' }, ...['r1', 'r2', 'r3', 'r4'].map(correct)]);
  assert.equal(full.state.active, 0);
  full = transition(full, correct('r5'));
  assert.equal(full.state.active, 1, 'turn passes after the fifth');
  assert.equal(use(full, 'five')?.count, 5);
});

test('هات السؤال: only before any reveal; continues on correct; ends on wrong; all ten ends the round', () => {
  assert.throws(() => run(start(), [correct('r1'), { type: 'ability', ability: 'sweep' }]), /قبل كشف/);
  let game = run(start(), [{ type: 'ability', ability: 'sweep' }, correct('r1'), correct('r2'), correct('r3')]);
  assert.equal(game.state.active, 0);
  assert.throws(() => transition(game, { type: 'ability', ability: 'five' }), /ميزتين/, 'no two abilities at once');
  const failed = transition(game, wrong);
  assert.equal(use(failed, 'sweep')?.outcome, 'failed');
  assert.equal(failed.state.active, 1);
  for (let i = 4; i <= 10; i++) game = transition(game, correct('r' + i));
  assert.equal(game.state.phase, 'roundEnd');
  assert.deepEqual(game.state.scores, [550, 0, 0]);
  assert.equal(use(game, 'sweep')?.outcome, 'completed');
});

test('ability does not carry over to another question', () => {
  let game = run(start(), [{ type: 'ability', ability: 'five' }, correct('r1'), { type: 'endRound' }]);
  assert.equal(game.state.ability, undefined);
  assert.equal(use(game, 'five')?.outcome, 'stopped');
  game = transition(game, { type: 'next' }, 1000, bank());
  assert.equal(game.state.ability, undefined);
});

test('per-attempt timer: timeout passes the turn without points, ends an active ability, and waits for the judge', () => {
  let game = start(setup({ timer: true, seconds: 30 }));
  assert.equal(game.state.timer?.endsAt, 31_000);
  game = transition(game, correct('r1'), 5000);
  assert.equal(game.state.timer?.endsAt, 35_000, 'each attempt gets a fresh timer');
  game = transition(game, { type: 'ability', ability: 'double' }, 6000);
  game = transition(game, correct('r2'), 7000);
  assert.equal(game.state.timer?.endsAt, 37_000, 'a new timer after each correct answer during an ability');
  assert(!expired(game, 36_999));
  assert(expired(game, 37_000));
  assert.throws(() => transition(game, correct('r3'), 37_000));
  const timed = transition(game, { type: 'timeout' }, 37_000);
  assert.equal(timed.state.active, 2);
  assert.equal(use(timed, 'double')?.outcome, 'failed');
  assert.deepEqual(timed.state.scores, [100, 90, 0]);
  assert.deepEqual(timed.state.timer, { duration: 30_000, remaining: 30_000, endsAt: null });
  const resumed = transition(timed, { type: 'resume' }, 40_000);
  assert.equal(resumed.state.timer?.endsAt, 70_000);
  const paused = transition(resumed, { type: 'pause' }, 50_000);
  assert.equal(paused.state.timer?.remaining, 20_000);
  const restored = transition(timed, { type: 'undo' }, 45_000);
  assert.equal(restored.state.active, 1);
  assert.deepEqual(restored.state.timer, { duration: 30_000, remaining: 30_000, endsAt: null });
});

test('undo restores points, turn and ability progress', () => {
  const before = run(start(), [{ type: 'ability', ability: 'double' }]);
  const scored = transition(before, correct('r3'));
  const reverted = transition(scored, { type: 'undo' });
  assert.deepEqual(reverted.state, before.state);
  assert.equal(reverted.version, scored.version + 1);
  const unability = transition(reverted, { type: 'undo' });
  assert.equal(use(unability, 'double'), undefined);
});

test('public view never contains hidden answers; judge view has all of them with the reason', () => {
  let game = start();
  let visible = JSON.stringify(publicView(game, true));
  assert(!visible.includes('جواب-q1'));
  assert(!visible.includes('سبب الترتيب'));
  assert.equal(judgeView(game, true).privateQuestion?.answers[0].text, 'جواب-q1-1');
  assert.equal(judgeView(game, true).privateQuestion?.reason, 'سبب الترتيب');
  game = transition(game, correct('r4'));
  visible = JSON.stringify(publicView(game, true));
  assert(visible.includes('جواب-q1-4'));
  assert(!visible.includes('جواب-q1-1'));
  assert(!JSON.stringify(publicView(start(setup()), true)).includes('جواب'), 'ready/active board starts hidden');
});

test('questions do not repeat within a match, running out is reported clearly, manual switch and finish', () => {
  const source = fixtureSource([fixtureQuestion('only')]);
  let game = start(setup({ rounds: 1 }, source));
  assert.throws(() => transition(createGame('y', 2, defaults, 'setup'), { type: 'configure', settings: { ...defaults, rounds: 2 } }, 0, source), /أقل من عدد الجولات/);
  const empty = fixtureSource([]);
  assert.throws(() => transition(createGame('z', 3, defaults, 'setup'), { type: 'configure', settings: defaults }, 0, empty), /لا توجد أسئلة حاليًا/);
  game = transition(game, { type: 'switch', team: 2 });
  assert.equal(game.state.active, 2);
  assert.throws(() => transition(game, { type: 'switch', team: 2 }));
  game = run(game, [correct('r1'), { type: 'endRound' }]);
  assert.throws(() => transition(game, { type: 'next' }, 1000, source));
  const final = transition(game, { type: 'finish' });
  const view = publicView(final, true);
  assert.equal(view.phase, 'final');
  assert.equal(view.winner, 2);
  assert.deepEqual(view.teams.map(team => team.standing), [2, 2, 1]);
  assert.equal(publicView(transition(start(), { type: 'finish' }), true).winner, 'tie');
});
