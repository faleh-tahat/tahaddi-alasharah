// Admin API: question bank, archive and backups. Only reachable from the host laptop (loopback).
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { existsSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { z } from 'zod';
import { abilityInfo, type AbilityKind } from '../shared/game';
import { RuleError } from './engine';
import { categoryNameSchema, type QuestionBank } from './questions';
import { digest, secret, type MatchStore } from './store';
import { idSchema, questionIdSchema } from './validation';

export type AdminContext = {
  bank: () => QuestionBank;
  store: () => MatchStore;
  backupDir?: string;
  backup: (label: string) => string;
  restore: (file: string) => { questions: number; matches: number };
};

const loopback = (address?: string) => Boolean(address && /^(127\.|::1$|::ffff:127\.)/.test(address));
/** True only for requests made on the laptop itself (also through the Vite dev proxy, which forwards the client address). */
export const isLocal = (req: Request) => loopback(req.socket.remoteAddress) &&
  String(req.headers['x-forwarded-for'] ?? '').split(',').map(part => part.trim()).filter(Boolean).every(loopback);
const localName = /^(localhost|127(?:\.\d{1,3}){3}|\[::1\])(?::\d+)?$/i;
/**
 * Blocks other websites open on the laptop from driving the admin API: the Host must be a loopback name
 * (defeats DNS rebinding) and any Origin must be that same host (defeats cross-site form posts).
 */
function sameSite(req: Request) {
  const host = req.headers.host ?? '';
  if (!localName.test(host)) return false;
  if (req.headers['sec-fetch-site'] === 'cross-site') return false;
  const origin = req.headers.origin;
  if (!origin) return true;
  try { return new URL(origin).host === host; } catch { return false; }
}
const stamp = () =>new Date().toISOString().replace(/[:T]/g, '-').replace(/\..+$/, '');
const backupName = z.string().regex(/^[\w.-]{1,120}\.sqlite$/);

type Handler = (req: Request, res: Response) => unknown;
const safe = (handler: Handler) => (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = handler(req, res);
    if (result !== undefined && !res.headersSent) res.json(result);
  } catch (error) {
    if (error instanceof RuleError) res.status(400).json({ error: error.message });
    else if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'بيانات غير صالحة: ' + error.issues.slice(0, 4).map(issue => (issue.path.join('.') || '') + ' ' + issue.message).join('، ') });
    } else next(error);
  }
};
const intParam = (value: unknown) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
};

export function registerAdmin(app: Express, context: AdminContext) {
  const router = express.Router();
  router.use((req, res, next) => {
    if (!isLocal(req) || !sameSite(req)) return res.status(403).json({ error: 'لوحة الإدارة متاحة من جهاز المضيف فقط.' });
    next();
  });
  router.use(express.json({ limit: '25mb' }));
  const bank = () => context.bank();
  const store = () => context.store();

  router.get('/status', safe(() => ({ ok: true, backups: Boolean(context.backupDir) })));

  // Categories
  router.get('/categories', safe(() => bank().categories()));
  router.post('/categories', safe(req => ({ id: bank().addCategory(categoryNameSchema.parse(req.body?.name)) })));
  router.put('/categories/:id', safe(req => {
    bank().renameCategory(z.number().int().positive().parse(intParam(req.params.id)), categoryNameSchema.parse(req.body?.name));
    return { ok: true };
  }));
  router.delete('/categories/:id', safe(req => {
    bank().deleteCategory(z.number().int().positive().parse(intParam(req.params.id)));
    return { ok: true };
  }));

  // Questions
  router.get('/questions', safe(req => bank().list({
    categoryId: intParam(req.query.category), status: String(req.query.status ?? 'all'), search: String(req.query.search ?? '').slice(0, 100).trim()
  })));
  router.get('/questions/export', safe((req, res) => {
    const data = bank().exportData({ categoryId: intParam(req.query.category), status: String(req.query.status ?? 'all') });
    res.attachment('questions-' + stamp() + '.json').json(data);
  }));
  router.get('/questions/:id', safe((req, res) => {
    const question = bank().get(questionIdSchema.parse(req.params.id));
    if (!question) return res.status(404).json({ error: 'السؤال غير موجود.' });
    return question;
  }));
  router.post('/questions', safe(req => bank().save({ ...req.body, id: undefined })));
  router.put('/questions/:id', safe(req => {
    const id = questionIdSchema.parse(req.params.id);
    if (!bank().get(id)) throw new RuleError('السؤال غير موجود.');
    return bank().save({ ...req.body, id });
  }));
  router.delete('/questions/:id', safe(req => {
    bank().remove(questionIdSchema.parse(req.params.id));
    return { ok: true };
  }));
  router.post('/questions/:id/reactivate', safe(req => ({ changed: bank().reactivate(questionIdSchema.parse(req.params.id)) })));
  router.post('/reactivate', safe(req => ({ changed: bank().reactivateAll(intParam(req.body?.categoryId) ?? 0) })));
  router.post('/import', safe(req => bank().importData(req.body)));

  // Archive
  router.get('/matches', safe(() => store().list()));
  router.get('/matches/:id', safe((req, res) => {
    const details = store().details(idSchema.parse(req.params.id));
    if (!details) return res.status(404).json({ error: 'المباراة غير موجودة.' });
    return details;
  }));
  router.get('/matches/:id/export', safe((req, res) => {
    const id = idSchema.parse(req.params.id);
    const details = store().details(id);
    if (!details) return res.status(404).json({ error: 'المباراة غير موجودة.' });
    const abilities = details.abilities.map(use => ({ ...use, label: abilityInfo[use.ability as AbilityKind]?.label ?? use.ability,
      team: details.settings.teams[use.team] }));
    res.attachment('match-' + details.number + '.json').json({
      format: 'tahaddi-match', version: 1, exportedAt: new Date().toISOString(), ...details, abilities, moves: store().moves(id)
    });
  }));
  router.post('/matches/:id/host', safe((req, res) => {
    // Lets the laptop take over (or resume) a match as host, e.g. after the browser storage was cleared.
    const record = store().get(idSchema.parse(req.params.id));
    if (!record) return res.status(404).json({ error: 'المباراة غير موجودة.' });
    const hostToken = secret();
    record.host = digest(hostToken);
    store().put(record);
    return { id: record.game.id, hostToken };
  }));
  router.delete('/matches/:id', safe((req, res) => {
    const record = store().get(idSchema.parse(req.params.id));
    if (!record) return res.status(404).json({ error: 'المباراة غير موجودة.' });
    if (!['waiting', 'setup'].includes(record.game.state.phase)) throw new RuleError('تُحذف المباريات التي لم تبدأ فقط. المباريات الملعوبة تبقى في الأرشيف.');
    store().remove(record.game.id);
    return { ok: true };
  }));

  // Backups
  const requireBackups = () => {
    if (!context.backupDir) throw new RuleError('النسخ الاحتياطي غير متاح لقاعدة بيانات مؤقتة.');
    return context.backupDir;
  };
  router.get('/backups', safe(() => {
    const dir = context.backupDir;
    if (!dir || !existsSync(dir)) return [];
    return readdirSync(dir).filter(name => backupName.safeParse(name).success).map(name => {
      const info = statSync(join(dir, name));
      return { name, size: info.size, createdAt: info.mtimeMs };
    }).sort((a, b) => b.createdAt - a.createdAt);
  }));
  router.post('/backups', safe(() => ({ name: basename(context.backup('game')) })));
  router.get('/backups/:name', safe((req, res) => {
    const file = join(requireBackups(), backupName.parse(req.params.name));
    if (!existsSync(file)) return res.status(404).json({ error: 'النسخة غير موجودة.' });
    res.download(file);
  }));
  router.post('/restore', safe(req => {
    const file = join(requireBackups(), backupName.parse(req.body?.name));
    if (!existsSync(file)) throw new RuleError('النسخة غير موجودة.');
    return context.restore(file);
  }));
  router.post('/restore/upload', express.raw({ type: 'application/octet-stream', limit: '500mb' }), safe(req => {
    const dir = requireBackups();
    if (!Buffer.isBuffer(req.body) || req.body.length < 100) throw new RuleError('ارفع ملف نسخة احتياطية (.sqlite).');
    const file = join(dir, 'uploaded-' + stamp() + '.sqlite');
    writeFileSync(file, req.body);
    return context.restore(file);
  }));

  app.use('/api/admin', router);
}
