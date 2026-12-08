import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../server/db';
import { openQuestionBank } from '../server/questions';

// Synthetic sample of the "bank" format (categories with ids, metric/unit/direction, value-based answers).
const bankFormat = {
  schema_version: 1,
  categories: [{ id: 'TST', name: 'اختبار' }],
  questions: [{
    id: 'TST-001', category_id: 'TST', difficulty: 'صعب', question: 'سؤال بصيغة البنك',
    period: '2025', scope: 'نطاق تجريبي', metric: 'المساحة', unit: 'كم²', direction: 'desc', tie_break: 'لا تعادل.',
    sources: [{ url: 'https://www.example.com/report.pdf', locator: '2.6' }], used: false,
    answers: Array.from({ length: 10 }, (_, index) => ({
      rank: index + 1, points: 100 - index * 10, name: 'عنصر ' + (index + 1), value: 50000 - index * 1000,
      ...(index === 0 ? { aliases: ['العنصر الأول'], serving_g: 120 } : {}), ...(index === 1 ? { display_value: 'قيمة معروضة' } : {})
    }))
  }, {
    id: 'TST-002', category_id: 'TST', question: 'ترتيب تواريخ', metric: 'التاريخ', unit: 'تاريخ YYYYMMDD', direction: 'asc',
    candidates: ['أ', 'ب'], sources: [],
    answers: Array.from({ length: 10 }, (_, index) => ({ rank: index + 1, points: 100 - index * 10, name: 'حدث ' + (index + 1), value: 19460525 + index }))
  }]
};

test('imports the category_id / metric / value bank format and re-imports by id without duplicating', () => {
  const bank = openQuestionBank(openDatabase(':memory:'));
  assert.deepEqual(bank.importData(bankFormat), { added: 2, updated: 0, drafts: 0, skipped: 0, errors: [] });
  const question = bank.get('tst-001')!;
  assert.equal(question.category, 'اختبار');
  assert.equal(question.difficulty, 'صعب');
  assert.equal(question.status, 'published');
  assert.equal(question.criterion, 'المساحة (كم²) — تنازليًا: الأعلى أولًا');
  assert.equal(question.reason, 'النطاق: نطاق تجريبي\nالفترة: 2025\nالحسم: لا تعادل.');
  assert.deepEqual(question.sources, [{ title: 'example.com — 2.6', url: 'https://www.example.com/report.pdf' }]);
  assert.equal(question.answers[0].text, 'عنصر 1');
  assert.equal(question.answers[0].note, '50,000 كم² · حصة 120 غ');
  assert.deepEqual(question.answers[0].aliases, ['العنصر الأول']);
  assert.equal(question.answers[1].note, 'قيمة معروضة');
  assert.equal(question.answers[9].points, 10);
  const dates = bank.get('tst-002')!;
  assert.equal(dates.answers[0].note, '1946-05-25');
  assert.match(dates.reason, /العناصر المعروضة: أ، ب/);
  assert.deepEqual(bank.importData(bankFormat), { added: 0, updated: 2, drafts: 0, skipped: 0, errors: [] }, 'same ids update in place');
  assert.equal(bank.meta().available, 2);
});
