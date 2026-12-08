// Question management: categories, questions and answers in SQLite, validation, JSON import/export,
// and the picker the engine uses. A question becomes "used" only when a round actually starts.
import { randomBytes } from 'node:crypto';
import type { DatabaseSync, SQLInputValue, StatementSync } from 'node:sqlite';
import { z } from 'zod';
import {
  ANSWERS_PER_QUESTION, defaultPoints, difficulties,
  type Difficulty, type Meta, type Question, type QuestionKind, type QuestionSummary, type Settings, type Source
} from '../shared/game';
import { transaction } from './db';
import { RuleError, type QuestionSource } from './engine';

export type QuestionStatus = 'draft' | 'published';
export type AdminSummary = QuestionSummary & {
  categoryId: number; status: QuestionStatus; usedAt: number | null; usedMatch: number | null; updatedAt: number;
};
export type AdminQuestion = Question & { status: QuestionStatus; usedAt: number | null; usedMatch: number | null };
export type CategoryStats = { id: number; name: string; total: number; available: number; used: number; drafts: number };

const questionId = /^[a-z0-9-]{1,60}$/;
const clean = (max: number) => z.string().trim().max(max).regex(/^[^\p{Cc}]*$/u, 'نص يحتوي على رموز غير مسموحة');
const text = (max: number) => z.string().max(max).transform(value => value.replace(/[\p{Cc}]/gu, ' ').trim());
/** Like text(), but keeps line breaks (for the judge-only reason). */
const multiline = (max: number) => z.string().max(max)
  .transform(value => value.replace(/\r\n?/g, '\n').replace(/[^\P{Cc}\n]/gu, ' ').trim());
const url = z.string().trim().max(500).refine(value => !value || /^https?:\/\//i.test(value), 'الرابط يجب أن يبدأ بـ http أو https');
const sourceSchema = z.object({ title: text(200), url: url.optional() });
export const categoryNameSchema = clean(60).min(1, 'اسم الفئة مطلوب');
export const questionInputSchema = z.object({
  id: z.string().regex(questionId).optional(),
  categoryId: z.number().int().positive(),
  text: text(400),
  kind: z.enum(['ranked', 'list']),
  difficulty: z.enum(difficulties as [Difficulty, ...Difficulty[]]),
  criterion: text(300).default(''),
  reason: multiline(2000).default(''),
  sources: z.array(sourceSchema).max(10).default([]),
  status: z.enum(['draft', 'published']),
  answers: z.array(z.object({
    text: text(120),
    points: z.number().int().min(1).max(1000).optional(),
    aliases: z.array(text(80)).max(10).default([]),
    note: text(200).default('')
  })).max(ANSWERS_PER_QUESTION)
});
export type QuestionInput = z.input<typeof questionInputSchema>;
type CleanInput = z.output<typeof questionInputSchema>;

/** Arabic-aware comparison key: ignores diacritics, tatweel, hamza forms and spacing. */
export const normalize = (value: string) => value.normalize('NFKC')
  .replace(/[ً-ٰٟـ]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
  .replace(/\s+/g, ' ').trim().toLowerCase();

/** Problems that prevent publishing. An empty list means the question can go live. */
export function publishProblems(input: Pick<CleanInput, 'text' | 'answers'>) {
  const problems: string[] = [];
  if (!input.text) problems.push('نص السؤال مطلوب.');
  const filled = input.answers.filter(answer => answer.text);
  if (filled.length !== ANSWERS_PER_QUESTION || input.answers.length !== ANSWERS_PER_QUESTION) {
    problems.push('يجب أن يحتوي السؤال على 10 إجابات مكتملة (الموجود ' + filled.length + ').');
  }
  const seen = new Map<string, number>();
  input.answers.forEach((answer, index) => {
    if (!answer.text) return;
    const key = normalize(answer.text);
    const first = seen.get(key);
    if (first !== undefined) problems.push('الإجابة ' + (index + 1) + ' مكررة مع الإجابة ' + (first + 1) + '.');
    else seen.set(key, index);
  });
  return problems;
}

type Row = Record<string, unknown>;
const num = (value: unknown) => Number(value);
const parseJson = <T>(value: unknown, fallback: T): T => {
  try { return JSON.parse(String(value)) as T; } catch { return fallback; }
};

export function openQuestionBank(db: DatabaseSync) {
  const filter = `q.status = 'published' AND q.used_at IS NULL
    AND q.id NOT IN (SELECT value FROM json_each($exclude))
    AND ($cats = '[]' OR q.category_id IN (SELECT value FROM json_each($cats)))
    AND ($difficulty = 'الكل' OR q.difficulty = $difficulty)`;
  const select = `SELECT q.*, c.name AS category FROM questions q JOIN categories c ON c.id = q.category_id`;
  const statements = {
    pickRandom: db.prepare(select + ' WHERE ' + filter + ' ORDER BY random() LIMIT 1'),
    pickById: db.prepare(select + ` WHERE q.id = $id AND q.status = 'published' AND q.used_at IS NULL
      AND q.id NOT IN (SELECT value FROM json_each($exclude))`),
    count: db.prepare('SELECT COUNT(*) AS n FROM questions q WHERE ' + filter),
    pool: db.prepare(select + ' WHERE ' + filter + ' ORDER BY c.name, q.text LIMIT 500'),
    totalPublished: db.prepare("SELECT COUNT(*) AS n FROM questions WHERE status = 'published'"),
    byId: db.prepare(select + ' WHERE q.id = ?'),
    answers: db.prepare('SELECT * FROM answers WHERE question_id = ? ORDER BY position'),
    categoryStats: db.prepare(`SELECT c.id, c.name,
        COUNT(q.id) AS total,
        SUM(q.status = 'published' AND q.used_at IS NULL) AS available,
        SUM(q.used_at IS NOT NULL) AS used,
        SUM(q.status = 'draft') AS drafts
      FROM categories c LEFT JOIN questions q ON q.category_id = c.id GROUP BY c.id ORDER BY c.name`),
    categoryByName: db.prepare('SELECT id FROM categories WHERE name = ?'),
    categoryById: db.prepare('SELECT id, name FROM categories WHERE id = ?'),
    addCategory: db.prepare('INSERT INTO categories (name, created_at) VALUES (?, ?)'),
    renameCategory: db.prepare('UPDATE categories SET name = ? WHERE id = ?'),
    deleteCategory: db.prepare('DELETE FROM categories WHERE id = ?'),
    categoryUse: db.prepare('SELECT COUNT(*) AS n FROM questions WHERE category_id = ?'),
    insertQuestion: db.prepare(`INSERT INTO questions (id, category_id, text, kind, difficulty, criterion, reason, sources, status, created_at, updated_at)
      VALUES ($id, $category, $text, $kind, $difficulty, $criterion, $reason, $sources, $status, $now, $now)`),
    updateQuestion: db.prepare(`UPDATE questions SET category_id = $category, text = $text, kind = $kind, difficulty = $difficulty,
      criterion = $criterion, reason = $reason, sources = $sources, status = $status, updated_at = $now WHERE id = $id`),
    deleteAnswers: db.prepare('DELETE FROM answers WHERE question_id = ?'),
    insertAnswer: db.prepare('INSERT INTO answers (question_id, position, text, points, aliases, note) VALUES (?, ?, ?, ?, ?, ?)'),
    deleteQuestion: db.prepare('DELETE FROM questions WHERE id = ?'),
    usageCount: db.prepare('SELECT COUNT(*) AS n FROM question_usage WHERE question_id = ?'),
    reactivate: db.prepare('UPDATE questions SET used_at = NULL, used_match = NULL WHERE id = ? AND used_at IS NOT NULL'),
    reactivateCategory: db.prepare('UPDATE questions SET used_at = NULL, used_match = NULL WHERE used_at IS NOT NULL AND ($cat = 0 OR category_id = $cat)'),
    usage: db.prepare('SELECT used_at, used_match FROM questions WHERE id = ?'),
    markUsed: db.prepare('UPDATE questions SET used_at = COALESCE(used_at, ?), used_match = COALESCE(used_match, ?) WHERE id = ?'),
    recordUsage: db.prepare('INSERT OR IGNORE INTO question_usage (question_id, match_id, round, used_at) VALUES (?, ?, ?, ?)'),
    findText: db.prepare('SELECT id, text FROM questions WHERE category_id = ?'),
    exists: db.prepare('SELECT 1 FROM questions WHERE id = ?'),
    matchNumber: db.prepare('SELECT number FROM matches WHERE id = ?')
  };
  const params = (settings: Pick<Settings, 'categories' | 'difficulty'>, exclude: string[]) => ({
    exclude: JSON.stringify(exclude), cats: JSON.stringify(settings.categories), difficulty: settings.difficulty
  });
  function hydrate(row: Row): AdminQuestion {
    const kind = row.kind as QuestionKind;
    const answers = (statements.answers.all(row.id as string) as Row[]).map(answer => ({
      id: 'r' + num(answer.position), rank: num(answer.position), points: num(answer.points), text: String(answer.text),
      aliases: parseJson<string[]>(answer.aliases, []), note: String(answer.note) || undefined
    }));
    const usedMatch = row.used_match ? statements.matchNumber.get(String(row.used_match)) as Row | undefined : undefined;
    return {
      id: String(row.id), text: String(row.text), categoryId: num(row.category_id), category: String(row.category), kind,
      difficulty: row.difficulty as Difficulty, criterion: String(row.criterion), reason: String(row.reason),
      sources: parseJson<Source[]>(row.sources, []), answers, status: row.status as QuestionStatus,
      usedAt: row.used_at == null ? null : num(row.used_at), usedMatch: usedMatch ? num(usedMatch.number) : null
    };
  }
  const summary = (row: Row): AdminSummary => ({
    id: String(row.id), text: String(row.text), category: String(row.category), categoryId: num(row.category_id),
    kind: row.kind as QuestionKind, difficulty: row.difficulty as Difficulty, status: row.status as QuestionStatus,
    usedAt: row.used_at == null ? null : num(row.used_at), usedMatch: null, updatedAt: num(row.updated_at)
  });
  const gameQuestion = ({ status: _s, usedAt: _u, usedMatch: _m, ...question }: AdminQuestion): Question => question;
  const count = (statement: StatementSync, ...values: SQLInputValue[]) => num((statement.get(...values) as Row).n);
  const countNamed = (statement: StatementSync, values: Record<string, SQLInputValue>) => num((statement.get(values) as Row).n);

  function ensureCategory(name: string) {
    const existing = statements.categoryByName.get(name) as Row | undefined;
    if (existing) return num(existing.id);
    return num(statements.addCategory.run(name, Date.now()).lastInsertRowid);
  }
  function write(input: CleanInput) {
    requireCategory(input.categoryId);
    const answers = Array.from({ length: ANSWERS_PER_QUESTION }, (_, index) => input.answers[index] ?? { text: '', aliases: [], note: '' });
    if (input.status === 'published') {
      const problems = publishProblems({ text: input.text, answers });
      if (problems.length) throw new RuleError(problems.join(' '));
    } else if (!input.text) throw new RuleError('نص السؤال مطلوب.');
    const id = input.id ?? 'q' + randomBytes(5).toString('hex');
    const values = {
      id, category: input.categoryId, text: input.text, kind: input.kind, difficulty: input.difficulty,
      criterion: input.criterion, reason: input.reason, sources: JSON.stringify(input.sources.filter(source => source.title || source.url)),
      status: input.status, now: Date.now()
    };
    const exists = Boolean(input.id && statements.exists.get(input.id));
    (exists ? statements.updateQuestion : statements.insertQuestion).run(values);
    statements.deleteAnswers.run(id);
    answers.forEach((answer, index) => statements.insertAnswer.run(
      id, index + 1, answer.text, answer.points ?? defaultPoints(input.kind, index + 1),
      JSON.stringify(answer.aliases.filter(Boolean)), answer.note
    ));
    return { id, created: !exists };
  }
  function requireCategory(id: number) {
    if (!statements.categoryById.get(id)) throw new RuleError('الفئة غير موجودة.');
  }

  const source: QuestionSource = {
    pick(settings, exclude, id) {
      const row = (id ? statements.pickById.get({ id, exclude: JSON.stringify(exclude) })
        : statements.pickRandom.get(params(settings, exclude))) as Row | undefined;
      return row ? gameQuestion(hydrate(row)) : undefined;
    },
    available: (settings, exclude) => countNamed(statements.count, params(settings, exclude)),
    total: () => num((statements.totalPublished.get() as Row).n)
  };

  return {
    source,
    meta(): Meta {
      const categories = (statements.categoryStats.all() as Row[]).map(row => ({ id: num(row.id), name: String(row.name), available: num(row.available ?? 0) }));
      return { categories, available: categories.reduce((sum, item) => sum + item.available, 0), total: source.total() };
    },
    pool: (settings: Settings, exclude: string[]): QuestionSummary[] => (statements.pool.all(params(settings, exclude)) as Row[])
      .map(row => ({ id: String(row.id), text: String(row.text), category: String(row.category), difficulty: row.difficulty as Difficulty, kind: row.kind as QuestionKind })),
    /** Records that a round showed this question. Throws if another match already used it. */
    markUsed(id: string, matchId: string, round: number, now: number) {
      const row = statements.usage.get(id) as Row | undefined;
      if (row?.used_at != null && row.used_match !== matchId) {
        throw new RuleError('هذا السؤال استُخدم في مباراة أخرى. اختر سؤالًا آخر.');
      }
      if (row) statements.markUsed.run(now, matchId, id);
      statements.recordUsage.run(id, matchId, round, now);
    },
    categories: (): CategoryStats[] => (statements.categoryStats.all() as Row[]).map(row => ({
      id: num(row.id), name: String(row.name), total: num(row.total), available: num(row.available ?? 0),
      used: num(row.used ?? 0), drafts: num(row.drafts ?? 0)
    })),
    addCategory(name: string) {
      if (statements.categoryByName.get(name)) throw new RuleError('توجد فئة بهذا الاسم.');
      return num(statements.addCategory.run(name, Date.now()).lastInsertRowid);
    },
    renameCategory(id: number, name: string) {
      requireCategory(id);
      const other = statements.categoryByName.get(name) as Row | undefined;
      if (other && num(other.id) !== id) throw new RuleError('توجد فئة بهذا الاسم.');
      statements.renameCategory.run(name, id);
    },
    deleteCategory(id: number) {
      requireCategory(id);
      if (count(statements.categoryUse, id)) throw new RuleError('لا يمكن حذف فئة تحتوي على أسئلة. انقل الأسئلة أو احذفها أولًا.');
      statements.deleteCategory.run(id);
    },
    list(options: { categoryId?: number; status?: string; search?: string }) {
      const where: string[] = [];
      const values: Record<string, string | number> = {};
      if (options.categoryId) { where.push('q.category_id = $cat'); values.cat = options.categoryId; }
      if (options.status === 'available') where.push("q.status = 'published' AND q.used_at IS NULL");
      if (options.status === 'used') where.push('q.used_at IS NOT NULL');
      if (options.status === 'draft') where.push("q.status = 'draft'");
      if (options.search) { where.push("q.text LIKE $search ESCAPE '\\'"); values.search = '%' + options.search.replace(/[\\%_]/g, '\\$&') + '%'; }
      const rows = db.prepare(select + (where.length ? ' WHERE ' + where.join(' AND ') : '') + ' ORDER BY q.updated_at DESC LIMIT 1000')
        .all(values) as Row[];
      return rows.map(summary);
    },
    get(id: string) {
      const row = statements.byId.get(id) as Row | undefined;
      return row ? hydrate(row) : undefined;
    },
    save(raw: unknown) {
      const input = questionInputSchema.parse(raw);
      return transaction(db, () => write(input));
    },
    remove(id: string) {
      if (count(statements.usageCount, id)) throw new RuleError('لا يمكن حذف سؤال استُخدم في مباراة. يبقى محفوظًا للأرشيف.');
      statements.deleteQuestion.run(id);
    },
    reactivate: (id: string) => Number(statements.reactivate.run(id).changes),
    reactivateAll: (categoryId = 0) => Number(statements.reactivateCategory.run({ cat: categoryId }).changes),
    importData(data: unknown) {
      return transaction(db, () => importQuestions(data, { ensureCategory, write, statements }));
    },
    exportData(options: { categoryId?: number; status?: string }) {
      const ids = this.list(options).map(item => item.id);
      const questions = ids.map(id => this.get(id)!).map(question => ({
        id: question.id, category: question.category, text: question.text, type: question.kind,
        difficulty: question.difficulty, criterion: question.criterion, reason: question.reason, sources: question.sources,
        status: question.status, used: question.usedAt !== null,
        answers: question.answers.map(answer => ({ text: answer.text, points: answer.points, aliases: answer.aliases, note: answer.note ?? '' }))
      }));
      return { format: 'tahaddi-questions', version: 1, exportedAt: new Date().toISOString(),
        categories: this.categories().map(category => category.name), questions };
    }
  };
}
export type QuestionBank = ReturnType<typeof openQuestionBank>;

// ---- JSON import -------------------------------------------------------------------------------
const difficultyAliases: Record<string, Difficulty> = {
  'سهل': 'سهل', 'متوسط': 'متوسط', 'صعب': 'صعب', easy: 'سهل', medium: 'متوسط', normal: 'متوسط', hard: 'صعب'
};
const kindAliases: Record<string, QuestionKind> = {
  ranked: 'ranked', rank: 'ranked', 'مرتب': 'ranked', 'ترتيب': 'ranked', list: 'list', general: 'list', 'قائمة': 'list'
};
const str = (value: unknown) => typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';
const clip = (value: string, max: number) => value.length > max ? value.slice(0, max - 1).trimEnd() + '…' : value;
const host = (link: string) => { try { return new URL(link).hostname.replace(/^www\./, ''); } catch { return link; } };
function toSources(item: Row): Source[] {
  const raw = item.sources ?? (item.source ? [item.source] : []);
  return (Array.isArray(raw) ? raw : [raw]).flatMap(entry => {
    if (typeof entry === 'string') return /^https?:\/\//i.test(entry) ? [{ title: clip(host(entry), 200), url: entry }] : [{ title: clip(entry, 200) }];
    if (entry && typeof entry === 'object') {
      const { title, url: link, locator } = entry as Row;
      const name = str(title) || (str(link) ? host(str(link)) : '');
      return [{ title: clip(name + (str(locator) ? ' — ' + str(locator) : ''), 200), url: str(link) || undefined }];
    }
    return [];
  });
}
/** Shows the measured value under an answer for the judge, e.g. "32,832 كم²" or "1946-05-25". */
function describeValue(row: Row, unit: string) {
  const { value } = row;
  let shown = str(row.display_value);
  if (!shown && typeof value === 'number') {
    if (/^تاريخ/.test(unit) && /^\d{8}$/.test(String(value))) shown = String(value).replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
    else shown = (/سنة|رمز|رقم/.test(unit) ? String(value) : value.toLocaleString('en-US', { maximumFractionDigits: 6 })) + (unit ? ' ' + unit : '');
  } else if (!shown) shown = str(value);
  const serving = typeof row.serving_g === 'number' ? 'حصة ' + row.serving_g + ' غ' : '';
  return clip([shown, serving].filter(Boolean).join(' · '), 200);
}
function toAnswers(raw: unknown, unit = '') {
  if (!Array.isArray(raw)) return [];
  const list = raw.map((entry, index) => {
    if (typeof entry === 'string') return { text: entry, rank: index + 1 };
    const row = (entry ?? {}) as Row;
    return {
      text: str(row.text ?? row.answer ?? row.name), rank: Number(row.rank ?? index + 1),
      points: typeof row.points === 'number' ? row.points : undefined,
      aliases: Array.isArray(row.aliases) ? row.aliases.map(str).filter(Boolean).map(alias => clip(alias, 80)).slice(0, 10) : [],
      note: str(row.note) || describeValue(row, unit)
    };
  });
  return list.sort((a, b) => a.rank - b.rank).map(({ rank: _rank, ...answer }) => answer);
}
/** Banks that describe the ranking as metric/unit/direction get a readable criterion for the judge. */
function describeCriterion(item: Row) {
  const metric = str(item.metric);
  if (!metric) return '';
  const unit = str(item.unit);
  const direction = item.direction === 'asc' ? 'تصاعديًا: الأقل أولًا' : item.direction === 'desc' ? 'تنازليًا: الأعلى أولًا' : '';
  return clip(metric + (unit ? ' (' + unit + ')' : '') + (direction ? ' — ' + direction : ''), 300);
}
function describeContext(item: Row) {
  const lines = [
    str(item.scope) && 'النطاق: ' + str(item.scope),
    str(item.period) && 'الفترة: ' + str(item.period),
    str(item.tie_break) && 'الحسم: ' + str(item.tie_break),
    Array.isArray(item.candidates) && item.candidates.length ? 'العناصر المعروضة: ' + item.candidates.map(str).join('، ') : ''
  ].filter(Boolean);
  return clip(lines.join('\n'), 2000);
}

type ImportDeps = {
  ensureCategory: (name: string) => number;
  write: (input: CleanInput) => { id: string; created: boolean };
  statements: { findText: { all: (id: number) => unknown[] }; exists: { get: (id: string) => unknown } };
};
function importQuestions(data: unknown, deps: ImportDeps) {
  const root = (Array.isArray(data) ? { questions: data } : data ?? {}) as Row;
  if (!Array.isArray(root.questions)) throw new RuleError('الملف لا يحتوي على قائمة أسئلة (questions).');
  const report = { added: 0, updated: 0, drafts: 0, skipped: 0, errors: [] as string[] };
  // Categories may be listed as names or as {id, name}; questions may then refer to them by category_id.
  const categoryNames = new Map<string, string>();
  if (Array.isArray(root.categories)) {
    for (const entry of root.categories) {
      const row = (typeof entry === 'string' ? { name: entry } : entry ?? {}) as Row;
      const name = categoryNameSchema.safeParse(row.name);
      if (!name.success) continue;
      deps.ensureCategory(name.data);
      if (str(row.id)) categoryNames.set(str(row.id), name.data);
    }
  }
  root.questions.forEach((entry, index) => {
    const item = (entry ?? {}) as Row;
    const label = 'السؤال ' + (str(item.id) || index + 1) + ': ';
    const categoryName = categoryNameSchema.safeParse(str(item.category ?? item.categoryName ?? categoryNames.get(str(item.category_id)) ?? item.category_id));
    if (!categoryName.success) { report.skipped++; report.errors.push(label + 'اسم الفئة مفقود أو غير صالح.'); return; }
    const categoryId = deps.ensureCategory(categoryName.data);
    const kind = kindAliases[str(item.type ?? item.kind).toLowerCase()] ?? 'ranked';
    const id = str(item.id).toLowerCase();
    const candidate = {
      id: questionId.test(id) ? id : undefined, categoryId,
      text: str(item.text ?? item.question), kind,
      difficulty: difficultyAliases[str(item.difficulty).toLowerCase()] ?? 'متوسط',
      criterion: str(item.criterion ?? item.rankingCriterion) || describeCriterion(item),
      reason: str(item.reason ?? item.notes ?? item.explanation) || describeContext(item),
      sources: toSources(item), answers: toAnswers(item.answers, str(item.unit)), status: 'published' as QuestionStatus
    };
    const parsed = questionInputSchema.safeParse(candidate);
    if (!parsed.success) {
      report.skipped++;
      report.errors.push(label + parsed.error.issues.slice(0, 3).map(issue => issue.path.join('.') + ' ' + issue.message).join('، '));
      return;
    }
    const input = parsed.data;
    if (!input.id) {
      const key = normalize(input.text);
      const duplicate = (deps.statements.findText.all(categoryId) as Row[]).some(row => normalize(String(row.text)) === key);
      if (duplicate) { report.skipped++; report.errors.push(label + 'سؤال مكرر في الفئة نفسها، تم تجاهله.'); return; }
    }
    const wanted = str(item.status) === 'draft' ? 'draft' : 'published';
    const problems = publishProblems({ text: input.text, answers: Array.from({ length: 10 }, (_, i) => input.answers[i] ?? { text: '' }) as CleanInput['answers'] });
    input.status = wanted === 'published' && !problems.length ? 'published' : 'draft';
    if (wanted === 'published' && problems.length) { report.drafts++; report.errors.push(label + 'حُفظ كمسودة: ' + problems.join(' ')); }
    const result = deps.write(input);
    if (result.created) report.added++; else report.updated++;
  });
  return report;
}
