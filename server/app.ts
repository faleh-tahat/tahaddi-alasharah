// HTTP + Socket.IO: match creation, phone pairing, authoritative judge commands and real-time broadcast.
import express, { type Request, type Response } from 'express';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { Server } from 'socket.io';
import type { Result } from '../shared/game';
import { registerAdmin } from './admin';
import { backupTo, inspectBackup, openDatabase, replaceDatabase } from './db';
import { createGame, expired, judgeView, publicView, RuleError, transition } from './engine';
import { openQuestionBank } from './questions';
import { digest, newPin, openMatchStore, secret, type MatchRecord } from './store';
import { commandSchema, idSchema, pairSchema, tokenSchema } from './validation';

type Connection = { id: string; judge?: string };
const notAllowed = 'هذا الجهاز غير مخوّل بالتحكم في المباراة.';
const pairError = 'تعذّر الاقتران. تحقق من الرمز أو اطلب رمزًا جديدًا.';
const inviteDuration = 20 * 60_000;
const room = (id: string) => 'match:' + id;
const validToken = (value: unknown) => tokenSchema.safeParse(value).success ? digest(String(value)) : undefined;
const bearer = (req: Request) => validToken(req.get('authorization')?.match(/^Bearer (.+)$/)?.[1]);
const stamp = () => new Date().toISOString().replace(/[:T]/g, '-').replace(/\..+$/, '');

/** Picks the laptop's Wi-Fi/LAN IPv4 address for the phone's QR code, skipping virtual adapters. */
export function detectLanHost() {
  const list = Object.entries(networkInterfaces()).flatMap(([name, values]) =>
    (values ?? []).filter(address => address.family === 'IPv4' && !address.internal).map(address => ({ name, ip: address.address })));
  return (list.find(entry => /wi-?fi|wireless|wlan/i.test(entry.name)) ??
    list.find(entry => !/vethernet|virtual|vpn|docker|wsl|loopback|vmware|vbox|hyper-v/i.test(entry.name)) ?? list[0])?.ip;
}

function openData(path: string) {
  const db = openDatabase(path);
  const bank = openQuestionBank(db);
  return { db, bank, store: openMatchStore(db, bank) };
}

export function createApp(options: { database: string; publicUrl?: string; lanHost?: string; serveClient?: boolean }) {
  const app = express();
  const http = createServer(app);
  const io = new Server(http, { maxHttpBufferSize: 16_384, serveClient: false, pingInterval: 10_000, pingTimeout: 8_000 });
  let data = openData(options.database);
  const backupDir = options.database === ':memory:' ? undefined : join(dirname(resolve(options.database)), 'backups');
  const timers = new Map<string, NodeJS.Timeout>();
  const creations = new Map<string, { count: number; until: number }>();
  app.disable('x-powered-by');
  app.set('etag', false);
  app.use((_req, res, next) => {
    res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY' });
    next();
  });
  app.use('/api', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  // ---- Backups (used by the admin API) -------------------------------------------------------
  function backup(label: string) {
    if (!backupDir) throw new RuleError('النسخ الاحتياطي غير متاح لقاعدة بيانات مؤقتة.');
    const file = join(backupDir, label + '-' + stamp() + '.sqlite');
    backupTo(data.db, file);
    return file;
  }
  function restore(file: string) {
    const info = inspectBackup(file);
    if (!info) throw new RuleError('الملف ليس نسخة احتياطية صالحة لهذه اللعبة.');
    backup('before-restore');
    for (const timer of timers.values()) clearTimeout(timer);
    timers.clear();
    data.db.close();
    try {
      replaceDatabase(resolve(options.database), file);
    } finally {
      data = openData(options.database);
    }
    io.disconnectSockets(true);
    for (const record of data.store.running()) {
      expire(record);
      arm(record);
    }
    return info;
  }
  registerAdmin(app, { bank: () => data.bank, store: () => data.store, backupDir, backup, restore });
  app.use('/api', express.json({ limit: '12kb' }));

  // ---- Real-time helpers ---------------------------------------------------------------------
  function mintInvite(record: MatchRecord) {
    record.invite = secret();
    record.pin = newPin();
    record.attempts = 0;
    record.expires = Date.now() + inviteDuration;
  }
  const members = (id: string) => Array.from(io.sockets.adapter.rooms.get(room(id)) ?? [])
    .flatMap(socketId => {
      const socket = io.sockets.sockets.get(socketId);
      return socket ? [socket] : [];
    });
  const isConnected = (record: MatchRecord) => Boolean(record.judge &&
    members(record.game.id).some(socket => (socket.data as Connection).judge === record.judge));
  /** Sends the public projection to displays and the private one to the paired judge only. */
  function publish(record: MatchRecord) {
    const connected = isConnected(record);
    const publicState = publicView(record.game, connected);
    for (const socket of members(record.game.id)) {
      const { judge } = socket.data as Connection;
      if (!judge) socket.emit('state', publicState);
      else if (judge === record.judge) socket.emit('state', judgeView(record.game, connected));
      else {
        socket.emit('revoked');
        socket.leave(room(record.game.id));
      }
    }
  }
  function expire(record: MatchRecord) {
    const now = Date.now();
    if (!expired(record.game, now)) return;
    const team = record.game.state.active;
    record.game = transition(record.game, { type: 'timeout' }, now);
    data.store.commit(record, now, { actionId: 'server:timeout', action: { type: 'timeout' }, team });
    publish(record);
  }
  /** Server-side clock: fires exactly when the current attempt runs out. */
  function arm(record: MatchRecord) {
    const id = record.game.id;
    clearTimeout(timers.get(id));
    timers.delete(id);
    const ends = record.game.state.timer?.endsAt;
    if (record.game.state.phase !== 'active' || ends == null) return;
    const handle = setTimeout(() => {
      timers.delete(id);
      const current = data.store.get(id);
      if (!current) return;
      try {
        expire(current);
        arm(current);
      } catch (error) { console.error(error); }
    }, Math.max(1, ends - Date.now()));
    handle.unref();
    timers.set(id, handle);
  }
  function find(req: Request, res: Response) {
    const id = idSchema.safeParse(req.params.id);
    const record = id.success ? data.store.get(id.data) : undefined;
    if (!record) res.status(404).json({ error: 'لم نعثر على هذه المباراة.' });
    return record;
  }
  function host(req: Request, res: Response) {
    const record = find(req, res);
    if (!record) return;
    if (bearer(req) !== record.host) {
      res.status(403).json({ error: 'هذا الإجراء متاح لمضيف المباراة فقط.' });
      return;
    }
    return record;
  }
  const network = () => ({ publicUrl: options.publicUrl, lanHost: options.lanHost ?? detectLanHost() });

  // ---- HTTP API ------------------------------------------------------------------------------
  app.get('/api/meta', (_req, res) => res.json(data.bank.meta()));
  app.post('/api/matches', (req, res) => {
    const now = Date.now();
    for (const [key, value] of creations) if (value.until <= now) creations.delete(key);
    const ip = req.ip ?? 'local';
    const bucket = creations.get(ip) ?? { count: 0, until: now + 60_000 };
    if (++bucket.count > 20) return res.status(429).json({ error: 'محاولات كثيرة. حاول مجددًا بعد دقيقة.' });
    creations.set(ip, bucket);
    const id = randomBytes(9).toString('base64url');
    const hostToken = secret();
    const record: MatchRecord = { game: createGame(id, data.store.nextNumber()), host: digest(hostToken), invite: '', pin: '', expires: 0, attempts: 0 };
    mintInvite(record);
    data.store.put(record);
    return res.status(201).json({ id, hostToken });
  });
  app.get('/api/matches/:id/invite', (req, res) => {
    const record = host(req, res);
    if (!record) return;
    res.json({ invite: record.judge ? null : record.invite, expires: record.expires, ...network() });
  });
  app.get('/api/matches/:id/pin', (req, res) => {
    const record = host(req, res);
    if (!record) return;
    if (record.judge || record.expires <= Date.now()) return res.status(409).json({ error: 'اطلب رمز اقتران جديدًا.' });
    return res.json({ pin: record.pin });
  });
  app.post('/api/matches/:id/invite', (req, res) => {
    const record = host(req, res);
    if (!record) return;
    delete record.judge;
    mintInvite(record);
    data.store.put(record);
    publish(record);
    res.json({ invite: record.invite, expires: record.expires, ...network() });
  });
  app.post('/api/matches/:id/pair', (req, res) => {
    const record = find(req, res);
    if (!record) return;
    const pair = pairSchema.safeParse(req.body);
    if (!pair.success || record.judge || record.invite !== pair.data.invite ||
        record.expires <= Date.now() || record.attempts >= 10) return res.status(403).json({ error: pairError });
    if (record.pin !== pair.data.pin) {
      record.attempts++;
      data.store.put(record);
      return res.status(403).json({ error: pairError });
    }
    const token = secret();
    record.judge = digest(token);
    record.pin = '';
    record.invite = '';
    if (record.game.state.phase === 'waiting') {
      record.game.state.phase = 'setup';
      record.game.version++;
    }
    data.store.put(record);
    publish(record);
    return res.json({ token });
  });
  /** Questions the judge may pick manually for the next round. */
  app.get('/api/matches/:id/pool', (req, res) => {
    const record = find(req, res);
    if (!record) return;
    if (!record.judge || bearer(req) !== record.judge) return res.status(403).json({ error: notAllowed });
    const { settings, previous } = record.game.state;
    return res.json(data.bank.pool(settings, previous.map(round => round.questionId)));
  });

  // ---- Socket.IO -----------------------------------------------------------------------------
  io.use((socket, next) => {
    const id = idSchema.safeParse(socket.handshake.auth.id);
    const record = id.success ? data.store.get(id.data) : undefined;
    if (!record) return next(new Error('لم نعثر على هذه المباراة.'));
    const raw = socket.handshake.auth.token;
    const judge = validToken(raw);
    if (raw !== undefined && (!judge || judge !== record.judge)) return next(new Error(notAllowed));
    socket.data = { id: record.game.id, judge } satisfies Connection;
    return next();
  });
  io.on('connection', socket => {
    const { id, judge } = socket.data as Connection;
    const record = data.store.get(id);
    if (!record || (judge && judge !== record.judge)) return socket.disconnect();
    socket.join(room(id));
    try {
      expire(record);
      arm(record);
    } catch (error) { console.error(error); }
    publish(record);
    socket.on('disconnect', () => {
      if (!judge) return;
      const current = data.store.get(id);
      if (current) publish(current);
    });
    socket.on('command', (input: unknown, reply?: (result: Result) => void) => {
      if (typeof reply !== 'function') return;
      const current = data.store.get(id);
      if (!judge || !current || current.judge !== judge) return reply({ ok: false, error: notAllowed });
      const command = commandSchema.safeParse(input);
      if (!command.success) return reply({ ok: false, error: 'تعذّر التحقق من بيانات الإجراء.' });
      const { id: actionId, version, action } = command.data;
      try {
        expire(current);
        arm(current);
        if (data.store.seen(id, actionId)) return reply({ ok: true });
        if (version !== current.game.version) {
          socket.emit('state', judgeView(current.game, true));
          return reply({ ok: false, error: 'تغيّرت حالة اللعبة. راجع الشاشة وحاول مرة أخرى.' });
        }
        const now = Date.now();
        const team = current.game.state.active;
        if (action.type === 'newGame') {
          // A new match keeps the pairing and team settings; the finished match stays in the archive.
          if (current.game.state.phase !== 'final') throw new RuleError('أنهِ المباراة الحالية أولًا.');
          const nextId = randomBytes(9).toString('base64url');
          const fresh: MatchRecord = {
            game: createGame(nextId, data.store.nextNumber(), current.game.state.settings, 'setup'),
            host: current.host, judge: current.judge, invite: '', pin: '', expires: 0, attempts: 0
          };
          data.store.put(fresh, now);
          data.store.commit(current, now, { actionId, action, team });
          io.to(room(id)).emit('moved', { id: nextId });
          return reply({ ok: true });
        }
        current.game = transition(current.game, action, now, data.bank.source);
        data.store.commit(current, now, { actionId, action, team });
        arm(current);
        publish(current);
        return reply({ ok: true });
      } catch (error) {
        if (!(error instanceof RuleError)) console.error(error);
        return reply({ ok: false, error: error instanceof RuleError ? error.message : 'تعذّر حفظ الإجراء. حاول مرة أخرى.' });
      }
    });
  });

  app.use('/api', (_req, res) => res.status(404).json({ error: 'المسار غير موجود.' }));
  if (options.serveClient && existsSync(resolve('dist/index.html'))) {
    app.use(express.static(resolve('dist'), { index: false, dotfiles: 'deny', maxAge: '7d', immutable: true }));
    app.get(['/', '/admin', '/display/:id', '/judge/:id'], (_req, res) => {
      res.set('Cache-Control', 'no-cache');
      res.sendFile(resolve('dist/index.html'));
    });
  }
  app.use((error: unknown, _req: Request, res: Response, _next: express.NextFunction) => {
    const status = (error as { status?: number }).status;
    if (!(error instanceof SyntaxError) && status !== 413) console.error(error);
    res.status(status === 413 ? 413 : error instanceof SyntaxError ? 400 : 500)
      .json({ error: status === 413 ? 'الملف أكبر من الحد المسموح.' : 'تعذّر تنفيذ الطلب.' });
  });
  for (const record of data.store.running()) {
    try {
      expire(record);
      arm(record);
    } catch (error) { console.error(error); }
  }
  return {
    http, async close() {
      for (const timer of timers.values()) clearTimeout(timer);
      await io.close();
      data.db.close();
    }
  };
}
