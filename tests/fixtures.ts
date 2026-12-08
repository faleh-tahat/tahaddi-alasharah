// Test-only questions. They exist in memory or in temporary databases, never in data/game.sqlite.
import { defaultPoints, type Question, type QuestionKind, type Settings } from '../shared/game';
import type { QuestionSource } from '../server/engine';

export const fixtureQuestion = (id: string, kind: QuestionKind = 'ranked', category = 'اختبار'): Question => ({
  id, text: 'سؤال اختبار ' + id, categoryId: 1, category, kind, difficulty: 'سهل', criterion: 'معيار', reason: 'سبب الترتيب',
  sources: [], answers: Array.from({ length: 10 }, (_, index) => ({
    id: 'r' + (index + 1), rank: index + 1, points: defaultPoints(kind, index + 1), text: 'جواب-' + id + '-' + (index + 1), aliases: []
  }))
});

/** In-memory question source that also tracks globally used ids, like the SQLite bank. */
export function fixtureSource(questions: Question[]) {
  const used = new Set<string>();
  const free = (exclude: string[]) => questions.filter(question => !used.has(question.id) && !exclude.includes(question.id));
  const source: QuestionSource & { used: Set<string> } = {
    used,
    pick: (_settings: Settings, exclude, id) => id ? free(exclude).find(question => question.id === id) : free(exclude)[0],
    available: (_settings, exclude) => free(exclude).length,
    total: () => questions.length
  };
  return source;
}

export const fixtureAnswers = (kind: QuestionKind = 'ranked') => Array.from({ length: 10 }, (_, index) => ({
  text: 'إجابة رقم ' + (index + 1), points: defaultPoints(kind, index + 1), aliases: [], note: ''
}));
