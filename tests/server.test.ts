import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { once } from 'node:events';
import { request } from 'node:http';
import { io, type Socket } from 'socket.io-client';
import { createApp } from '../server/app';
import { defaults, type Action, type Command, type JudgeState, type PublicState, type Result } from '../shared/game';
import { fixtureAnswers } from './fixtures';

async function listen(database: string) {
  const app = createApp({ database, lanHost: '192.168.5.8' });
  app.http.listen(0, '127.0.0.1');
  await once(app.http, 'listening');
  return { ...app, base: 'http://127.0.0.1:' + (app.http.address() as AddressInfo).port };
}
async function api(base: string, path: string, method = 'GET', body?: unknown, token?: string, headers: Record<string, string> = {}) {
  const response = await fetch(base + path, { method, headers: {
    ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers
  }, body: body ? JSON.stringify(body) : undefined });
  return { status: response.status, value: await response.json() };
}
const socketEvent = <T = unknown>(socket: Socket, event: string) => new Promise<T>(resolve => socket.once(event, resolve));
function socketClient(base: string, id: string, token?: string) {
  const socket = io(base, { auth: { id, token }, forceNew: true, autoConnect: false, reconnection: false, transports: ['websocket'], timeout: 1500 });
  let state: PublicState | JudgeState | undefined;
  socket.on('state', value => { state = value; });
  return { socket, state: () => state! };
}
async function until(check: () => unknown, label: string) {
  for (let i = 0; i < 200; i++) {
    if (check()) return;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.fail('timed out waiting for ' + label);
}
const command = async (socket: Socket, data: Command) => await socket.timeout(1500).emitWithAck('command', data) as Result;
const questionBody = (categoryId: number, text: string, status = 'published') =>
  ({ categoryId, text, kind: 'ranked', difficulty: 'سهل', criterion: 'المساحة', reason: 'ترتيب تنازلي', sources: [], status, answers: fixtureAnswers() });

async function pairJudge(base: string, sockets: Socket[]) {
  const created = await api(base, '/api/matches', 'POST');
  assert.equal(created.status, 201);
  const { id, hostToken } = created.value;
  const route = '/api/matches/' + id;
  const invite = (await api(base, route + '/invite', 'GET', undefined, hostToken)).value;
  const { pin } = (await api(base, route + '/pin', 'GET', undefined, hostToken)).value;
  const paired = await api(base, route + '/pair', 'POST', { invite: invite.invite, pin });
  assert.equal(paired.status, 200);
  const judge = socketClient(base, id, paired.value.token);
  sockets.push(judge.socket);
  const first = socketEvent(judge.socket, 'state');
  judge.socket.connect();
  await first;
  const act = async (action: Action) => command(judge.socket, { id: randomUUID(), version: judge.state().version, action });
  return { id, hostToken, route, invite, pin, token: paired.value.token as string, judge, act };
}

test('admin bank, pairing, hidden answers, persistence, cross-match non-repetition, backups and revocation', { timeout: 30000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'tahaddi-'));
  const database = join(directory, 'test.sqlite');
  let app = await listen(database);
  const sockets: Socket[] = [];
  try {
    // Empty database on first run.
    assert.deepEqual((await api(app.base, '/api/meta')).value, { categories: [], available: 0, total: 0 });

    // Admin API is laptop-only.
    assert.equal((await api(app.base, '/api/admin/categories', 'GET', undefined, undefined, { 'X-Forwarded-For': '192.168.1.40' })).status, 403);
    assert.equal((await api(app.base, '/api/admin/reactivate', 'POST', undefined, undefined, { Origin: 'https://evil.example' })).status, 403, 'cross-site post');
    const rebound = await new Promise<number>((resolve, reject) => request(app.base + '/api/admin/status', { headers: { Host: 'evil.example:80' } },
      response => { response.resume(); resolve(response.statusCode ?? 0); }).on('error', reject).end());
    assert.equal(rebound, 403, 'DNS rebinding host');
    const category = (await api(app.base, '/api/admin/categories', 'POST', { name: 'جغرافيا' })).value.id as number;
    assert.equal((await api(app.base, '/api/admin/categories', 'POST', { name: 'جغرافيا' })).status, 400);

    // Publishing requires 10 unique answers; drafts may be incomplete.
    const duplicate = questionBody(category, 'سؤال مكرر الإجابات');
    duplicate.answers[3].text = 'إجابة  رقم 1';
    const rejected = await api(app.base, '/api/admin/questions', 'POST', duplicate);
    assert.equal(rejected.status, 400);
    assert.match(rejected.value.error, /مكررة/);
    const draft = await api(app.base, '/api/admin/questions', 'POST', { ...questionBody(category, 'مسودة'), answers: fixtureAnswers().slice(0, 4), status: 'draft' });
    assert.equal(draft.status, 200);
    const first = (await api(app.base, '/api/admin/questions', 'POST', questionBody(category, 'السؤال الأول'))).value.id;
    const imported = await api(app.base, '/api/admin/import', 'POST', { questions: [
      { category: 'تاريخ', text: 'سؤال مستورد', type: 'list', difficulty: 'hard', answers: fixtureAnswers('list').map(answer => answer.text) },
      { category: 'تاريخ', text: 'ناقص', answers: ['أ', 'ب'] },
      { text: 'بلا فئة', answers: [] }
    ] });
    assert.deepEqual([imported.value.added, imported.value.drafts, imported.value.skipped], [2, 1, 1]);
    const meta = (await api(app.base, '/api/meta')).value;
    assert.equal(meta.available, 2);
    const exported = (await api(app.base, '/api/admin/questions/export')).value;
    assert.equal(exported.questions.length, 4);
    assert.equal(exported.questions.find((item: { text: string }) => item.text === 'سؤال مستورد').answers[0].points, 55);

    // Pairing is protected by the host-only PIN.
    const created = await api(app.base, '/api/matches', 'POST');
    const route = '/api/matches/' + created.value.id;
    assert.equal((await api(app.base, route + '/invite')).status, 403);
    assert.equal((await api(app.base, route + '/pin')).status, 403);

    const match = await pairJudge(app.base, sockets);
    const display = socketClient(app.base, match.id);
    sockets.push(display.socket);
    const waiting = socketEvent(display.socket, 'state');
    display.socket.connect();
    await waiting;
    assert.equal((await command(display.socket, { id: randomUUID(), version: 0, action: { type: 'begin' } })).ok, false, 'display cannot control');
    const settings = { ...defaults, teams: ['أ', 'ب', 'ج'], rounds: 1, categories: [category] };
    assert.equal((await match.act({ type: 'configure', settings: { ...settings, rounds: 2 } })).ok, false, 'not enough questions in category');
    assert.deepEqual(await match.act({ type: 'configure', settings }), { ok: true });
    assert.deepEqual(await match.act({ type: 'begin' }), { ok: true });
    assert.equal((match.judge.state() as JudgeState).privateQuestion?.id, first);
    const pool = await api(app.base, match.route + '/pool', 'GET', undefined, match.token);
    assert.equal(pool.status, 200);
    assert.equal((await api(app.base, match.route + '/pool')).status, 403);
    assert.deepEqual(await match.act({ type: 'start' }), { ok: true });
    await until(() => display.state().phase === 'active' && display.state().connected, 'display to show the round');
    assert(!JSON.stringify(display.state()).includes('إجابة رقم'), 'hidden answers never reach the display');
    assert(!JSON.stringify(display.state()).includes('ترتيب تنازلي'));

    // Duplicate delivery of the same command is applied once.
    const payload: Command = { id: randomUUID(), version: match.judge.state().version, action: { type: 'correct', answerId: 'r1' } };
    const duplicateResults = await Promise.all([command(match.judge.socket, payload), command(match.judge.socket, payload)]);
    assert(duplicateResults.every(result => result.ok));
    assert.deepEqual(match.judge.state().teams.map(team => team.score), [100, 0, 0]);
    assert.equal(match.judge.state().active, 1, 'turn passed after a correct answer');
    await until(() => display.state().slots[0].text === 'إجابة رقم 1', 'display reveal');
    assert.deepEqual(await match.act({ type: 'ability', ability: 'double' }), { ok: true });
    await until(() => display.state().ability?.kind === 'double', 'display ability');

    // Used questions are excluded from every other match, even before this one finishes.
    assert.equal((await api(app.base, '/api/meta')).value.available, 1);
    assert.equal((await api(app.base, '/api/admin/questions?status=used')).value[0].id, first);

    // Restart the server: the match resumes from SQLite with the same state.
    match.judge.socket.disconnect();
    display.socket.disconnect();
    await app.close();
    app = await listen(database);
    const restored = socketClient(app.base, match.id, match.token);
    sockets.push(restored.socket);
    const snapshot = socketEvent(restored.socket, 'state');
    restored.socket.connect();
    await snapshot;
    assert.deepEqual(restored.state().teams.map(team => team.score), [100, 0, 0]);
    assert.equal(restored.state().ability?.kind, 'double');
    assert.equal((await command(restored.socket, payload)).ok, true, 'receipt survives restart');
    assert.deepEqual(restored.state().teams.map(team => team.score), [100, 0, 0]);
    const act = async (action: Action) => command(restored.socket, { id: randomUUID(), version: restored.state().version, action });
    assert.deepEqual(await act({ type: 'finish' }), { ok: true });
    const archive = (await api(app.base, '/api/admin/matches/' + match.id)).value;
    assert.equal(archive.status, 'finished');
    assert.equal(archive.winner, '0');
    assert.equal(archive.rounds[0].questionId, first);
    assert.deepEqual(archive.abilities.map((use: { ability: string }) => use.ability), ['double']);
    const exportedMatch = (await api(app.base, '/api/admin/matches/' + match.id + '/export')).value;
    assert(exportedMatch.moves.length >= 5);

    // New match keeps the pairing, archive keeps the old one, and the used question stays excluded.
    const moved = socketEvent<{ id: string }>(restored.socket, 'moved');
    assert.deepEqual(await act({ type: 'newGame' }), { ok: true });
    const nextId = (await moved).id;
    assert.notEqual(nextId, match.id);
    const second = socketClient(app.base, nextId, match.token);
    sockets.push(second.socket);
    const secondState = socketEvent(second.socket, 'state');
    second.socket.connect();
    await secondState;
    assert.equal(second.state().phase, 'setup');
    assert.deepEqual(second.state().teams.map(team => team.score), [0, 0, 0]);
    assert.deepEqual(second.state().abilities, []);
    const secondAct = async (action: Action) => command(second.socket, { id: randomUUID(), version: second.state().version, action });
    const exhausted = await secondAct({ type: 'configure', settings });
    assert.equal(exhausted.ok, false);
    assert.match((exhausted as { error: string }).error, /لا توجد أسئلة متاحة/);
    assert.equal((await api(app.base, '/api/admin/matches')).value.length, 3);

    // Reactivation makes the question available again; backups restore it to the earlier state.
    const backup = (await api(app.base, '/api/admin/backups', 'POST')).value.name;
    assert.equal((await api(app.base, '/api/admin/questions/' + first + '/reactivate', 'POST')).value.changed, 1);
    assert.equal((await api(app.base, '/api/meta')).value.available, 2);
    assert.equal((await api(app.base, '/api/admin/questions/' + first, 'DELETE')).status, 400, 'used questions stay for the archive');
    const restoredBackup = await api(app.base, '/api/admin/restore', 'POST', { name: backup });
    assert.equal(restoredBackup.status, 200);
    assert.equal((await api(app.base, '/api/meta')).value.available, 1);
    assert.equal((await api(app.base, '/api/admin/restore', 'POST', { name: '../test.sqlite' })).status, 400);

    // Re-pairing revokes the old phone.
    const phone = socketClient(app.base, nextId, match.token);
    sockets.push(phone.socket);
    const phoneState = socketEvent(phone.socket, 'state');
    phone.socket.connect();
    await phoneState;
    const revoked = socketEvent(phone.socket, 'revoked');
    const host = (await api(app.base, '/api/admin/matches/' + nextId + '/host', 'POST')).value.hostToken;
    assert.equal((await api(app.base, '/api/matches/' + nextId + '/invite', 'POST', undefined, host)).status, 200);
    await revoked;
    const rejected2 = socketClient(app.base, nextId, match.token);
    sockets.push(rejected2.socket);
    const denied = socketEvent(rejected2.socket, 'connect_error');
    rejected2.socket.connect();
    await denied;
  } finally {
    for (const socket of sockets) socket.disconnect();
    await app.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('server timer expires attempts on its own and passes the turn', { timeout: 15000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'tahaddi-'));
  const app = await listen(join(directory, 'timer.sqlite'));
  const sockets: Socket[] = [];
  try {
    const category = (await api(app.base, '/api/admin/categories', 'POST', { name: 'عام' })).value.id;
    await api(app.base, '/api/admin/questions', 'POST', questionBody(category, 'سؤال المؤقت'));
    const match = await pairJudge(app.base, sockets);
    assert.deepEqual(await match.act({ type: 'configure', settings: { ...defaults, rounds: 1, timer: true, seconds: 5 } }), { ok: true });
    await match.act({ type: 'begin' });
    await match.act({ type: 'start' });
    assert.equal(match.judge.state().active, 0);
    const timeout = new Promise<void>(resolve => match.judge.socket.on('state', (state: PublicState) => {
      if (state.effect?.kind === 'timeout') resolve();
    }));
    await timeout;
    assert.equal(match.judge.state().active, 1);
    assert.equal(match.judge.state().timer?.endsAt, null, 'next attempt waits for the judge');
  } finally {
    for (const socket of sockets) socket.disconnect();
    await app.close();
    await rm(directory, { recursive: true, force: true });
  }
});
