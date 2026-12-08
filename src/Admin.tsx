import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import {
  abilityInfo, ANSWERS_PER_QUESTION, defaultPoints, difficulties, kindLabels,
  type AbilityKind, type Difficulty, type QuestionKind, type Source
} from '../shared/game';
import { Brand, Confirm, EmptyState, formatDate, Message, Modal, Toasts, useToasts } from './components';
import { api } from './connection';
import { Icon, type IconName } from './icons';
import { openAsHost } from './Landing';

type Category = { id: number; name: string; total: number; available: number; used: number; drafts: number };
type Summary = { id: string; text: string; category: string; categoryId: number; kind: QuestionKind; difficulty: Difficulty; status: 'draft' | 'published'; usedAt: number | null };
type FullQuestion = Summary & { criterion: string; reason: string; sources: Source[]; usedMatch: number | null;
  answers: { rank: number; text: string; points: number; aliases: string[]; note?: string }[] };
type DraftAnswer = { text: string; points: number; aliases: string; note: string };
type Draft = { id?: string; categoryId: number; text: string; kind: QuestionKind; difficulty: Difficulty; criterion: string; reason: string; sources: Source[]; answers: DraftAnswer[] };
type ArchiveMatch = { id: string; number: number; status: 'open' | 'finished'; phase: string; createdAt: number; updatedAt: number; finishedAt: number | null; winner: string | null; teams: { name: string; score: number; standing: number }[]; rounds: number };
type MatchDetails = ArchiveMatch & { settings: { teams: string[]; rounds: number; golden: boolean };
  rounds: { number: number; question: string; category: string; golden: boolean; points: number[]; found: number; status: string }[];
  abilities: { ability: string; team: number; round: number; progress: number; target: number; outcome: string }[] };
type Backup = { name: string; size: number; createdAt: number };
type Tab = 'questions' | 'categories' | 'transfer' | 'archive' | 'backup';
type Notify = (text: string, tone?: 'success' | 'error' | 'info') => void;
const tabs: { key: Tab; label: string; icon: IconName }[] = [
  { key: 'questions', label: 'الأسئلة', icon: 'list' }, { key: 'categories', label: 'الفئات', icon: 'tag' },
  { key: 'transfer', label: 'استيراد وتصدير', icon: 'transfer' }, { key: 'archive', label: 'أرشيف المباريات', icon: 'archive' },
  { key: 'backup', label: 'النسخ الاحتياطي', icon: 'database' }
];
const statusLabels: Record<string, string> = { all: 'كل الحالات', available: 'متاحة للعب', used: 'مستخدمة', draft: 'مسودات' };
const outcomeLabels: Record<string, string> = { active: 'نشطة', completed: 'اكتملت', failed: 'انتهت بخطأ', stopped: 'أُوقفت' };
const normalize = (value: string) => value.normalize('NFKC').replace(/[ً-ٰٟـ]/g, '').replace(/[أإآٱ]/g, 'ا')
  .replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/\s+/g, ' ').trim().toLowerCase();
const blankAnswers = (kind: QuestionKind): DraftAnswer[] => Array.from({ length: ANSWERS_PER_QUESTION },
  (_, index) => ({ text: '', points: defaultPoints(kind, index + 1), aliases: '', note: '' }));
const message = (issue: unknown) => (issue as Error).message;
function Skeletons({ count = 4 }: { count?: number }) {
  return <div aria-busy="true" aria-label="جارٍ التحميل">{Array.from({ length: count }, (_, index) => <div className="skeleton" key={index} />)}</div>;
}
function StatusBadge({ item }: { item: Pick<Summary, 'status' | 'usedAt'> }) {
  return item.status === 'draft' ? <span className="badge draft">مسودة</span> : item.usedAt ? <span className="badge used">مستخدم</span> : <span className="badge ok">متاح</span>;
}

export default function Admin() {
  const [allowed, setAllowed] = useState<boolean>();
  const [tab, setTab] = useState<Tab>('questions');
  const [categories, setCategories] = useState<Category[]>();
  const { toasts, push, dismiss } = useToasts();
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const refresh = useCallback(() => api<Category[]>('/api/admin/categories').then(setCategories), []);
  useEffect(() => {
    api('/api/admin/status').then(() => { setAllowed(true); void refresh(); }).catch(() => setAllowed(false));
  }, [refresh]);
  function onTabKey(event: KeyboardEvent, index: number) {
    // RTL: the next tab is to the left.
    const step = event.key === 'ArrowLeft' ? 1 : event.key === 'ArrowRight' ? -1 : 0;
    const target = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : step ? (index + step + tabs.length) % tabs.length : -1;
    if (target < 0) return;
    event.preventDefault();
    setTab(tabs[target].key);
    tabRefs.current[target]?.focus();
  }
  const total = categories?.reduce((sum, category) => sum + category.total, 0);
  return <main className="admin">
    <header className="site-header"><Brand />
      <a className="button ghost" href="/"><Icon name="home" size={18} />العودة للعبة</a></header>
    {allowed === undefined && <Skeletons count={3} />}
    {allowed === false && <EmptyState icon="lock" title="لوحة الإدارة متاحة من جهاز المضيف فقط">
      افتحها من اللابتوب الذي يشغّل اللعبة: <bdi dir="ltr">http://localhost:3000/admin</bdi></EmptyState>}
    {allowed && <>
      <div className="admin-head">
        <div><h1>لوحة الإدارة</h1><p>بنك الأسئلة والفئات وأرشيف المباريات والنسخ الاحتياطي.{total !== undefined && ' ' + total + ' سؤال في ' + categories!.length + ' فئة.'}</p></div>
      </div>
      <nav className="tabs" role="tablist" aria-label="أقسام الإدارة">{tabs.map((item, index) =>
        <button key={item.key} ref={node => { tabRefs.current[index] = node; }} role="tab" id={'tab-' + item.key} aria-controls={'panel-' + item.key}
          aria-selected={tab === item.key} tabIndex={tab === item.key ? 0 : -1} onKeyDown={event => onTabKey(event, index)}
          onClick={() => setTab(item.key)}><Icon name={item.icon} size={18} />{item.label}</button>)}
      </nav>
      <div role="tabpanel" id={'panel-' + tab} aria-labelledby={'tab-' + tab}>
        {tab === 'questions' && <QuestionsTab categories={categories} refresh={refresh} notify={push} goTo={setTab} />}
        {tab === 'categories' && <CategoriesTab categories={categories} refresh={refresh} notify={push} />}
        {tab === 'transfer' && <TransferTab categories={categories ?? []} refresh={refresh} notify={push} />}
        {tab === 'archive' && <ArchiveTab notify={push} />}
        {tab === 'backup' && <BackupTab refresh={refresh} notify={push} />}
      </div>
    </>}
    <Toasts toasts={toasts} dismiss={dismiss} />
  </main>;
}

// ---- Questions ---------------------------------------------------------------------------------
function QuestionsTab({ categories, refresh, notify, goTo }: { categories?: Category[]; refresh: () => Promise<void>; notify: Notify; goTo: (tab: Tab) => void }) {
  const [filter, setFilter] = useState({ category: 0, status: 'all', search: '' });
  const [list, setList] = useState<Summary[]>();
  const [editing, setEditing] = useState<Draft>();
  const [preview, setPreview] = useState<FullQuestion>();
  const [remove, setRemove] = useState<Summary>();
  const load = useCallback(() => {
    const query = new URLSearchParams({ status: filter.status, search: filter.search, ...(filter.category ? { category: String(filter.category) } : {}) });
    return api<Summary[]>('/api/admin/questions?' + query).then(setList).catch(issue => notify(message(issue), 'error'));
  }, [filter, notify]);
  useEffect(() => {
    const timer = setTimeout(() => void load(), filter.search ? 250 : 0);
    return () => clearTimeout(timer);
  }, [load, filter.search]);
  const after = async () => { await load(); await refresh(); };
  async function edit(id: string) {
    try {
      const question = await api<FullQuestion>('/api/admin/questions/' + id);
      setEditing({
        id: question.id, categoryId: question.categoryId, text: question.text, kind: question.kind, difficulty: question.difficulty,
        criterion: question.criterion, reason: question.reason, sources: question.sources,
        answers: question.answers.map(answer => ({ text: answer.text, points: answer.points, aliases: answer.aliases.join('، '), note: answer.note ?? '' }))
      });
    } catch (issue) { notify(message(issue), 'error'); }
  }
  async function act(work: () => Promise<unknown>, success: string) {
    try { await work(); await after(); notify(success); } catch (issue) { notify(message(issue), 'error'); }
  }
  const create = () => setEditing({
    categoryId: filter.category || categories?.[0]?.id || 0, text: '', kind: 'ranked', difficulty: 'متوسط', criterion: '', reason: '', sources: [], answers: blankAnswers('ranked')
  });
  if (editing && categories) return <QuestionEditor draft={editing} categories={categories} onClose={async saved => {
    setEditing(undefined);
    if (saved) { await after(); notify(saved); }
  }} />;
  const filtered = filter.category !== 0 || filter.status !== 'all' || filter.search !== '';
  return <section className="admin-card">
    <div className="toolbar">
      <div className="search"><Icon name="search" size={18} />
        <input type="search" aria-label="بحث في نص السؤال" placeholder="ابحث في نص السؤال…" value={filter.search} onChange={event => setFilter({ ...filter, search: event.target.value })} /></div>
      <select aria-label="الفئة" value={filter.category} onChange={event => setFilter({ ...filter, category: Number(event.target.value) })}>
        <option value={0}>كل الفئات</option>
        {categories?.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
      </select>
      <select aria-label="الحالة" value={filter.status} onChange={event => setFilter({ ...filter, status: event.target.value })}>
        {Object.entries(statusLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select>
      <button className="button primary" disabled={!categories?.length} onClick={create}><Icon name="plus" size={18} />سؤال جديد</button>
    </div>
    {!list && <Skeletons />}
    {list && list.length === 0 && (filtered
      ? <EmptyState icon="search" title="لا توجد نتائج" action={<button className="button subtle" onClick={() => setFilter({ category: 0, status: 'all', search: '' })}>مسح عوامل التصفية</button>}>لا توجد أسئلة تطابق البحث أو التصفية الحالية.</EmptyState>
      : <EmptyState icon="list" title="لا توجد أسئلة حاليًا. أضف الأسئلة من لوحة الإدارة للبدء."
        action={categories?.length ? <button className="button primary" onClick={create}><Icon name="plus" size={18} />أضف أول سؤال</button>
          : <div className="actions"><button className="button primary" onClick={() => goTo('categories')}><Icon name="tag" size={18} />أضف فئة</button>
            <button className="button subtle" onClick={() => goTo('transfer')}><Icon name="upload" size={18} />استورد ملف JSON</button></div>}>
        {categories?.length ? 'اكتب سؤالًا بعشر إجابات، أو استورد ملفًا جاهزًا.' : 'ابدأ بإضافة فئة، أو استورد ملف أسئلة تُنشأ فئاته تلقائيًا.'}</EmptyState>)}
    {list && list.length > 0 && <>
      <p className="result-count">{list.length} سؤال</p>
      <table className="data-table">
        <thead><tr><th>السؤال</th><th>الفئة</th><th>النوع</th><th>الصعوبة</th><th>الحالة</th><th><span className="sr-only">إجراءات</span></th></tr></thead>
        <tbody>{list.map(item => <tr key={item.id}>
          <td className="wrap">{item.text}</td>
          <td data-label="الفئة">{item.category}</td><td data-label="النوع">{kindLabels[item.kind]}</td><td data-label="الصعوبة">{item.difficulty}</td>
          <td data-label="الحالة"><StatusBadge item={item} /></td>
          <td className="row-actions"><div>
            <button className="button ghost sm" onClick={() => void api<FullQuestion>('/api/admin/questions/' + item.id).then(setPreview).catch(issue => notify(message(issue), 'error'))}>
              <Icon name="eye" size={16} />معاينة</button>
            <button className="button ghost sm" onClick={() => void edit(item.id)}><Icon name="edit" size={16} />تعديل</button>
            {item.usedAt && <button className="button ghost sm" onClick={() => void act(() => api('/api/admin/questions/' + item.id + '/reactivate', 'POST'),
              'أُعيد تفعيل السؤال وأصبح متاحًا للمباريات الجديدة.')}><Icon name="refresh" size={16} />إعادة تفعيل</button>}
            {!item.usedAt && <button className="button ghost sm danger-text" onClick={() => setRemove(item)}><Icon name="trash" size={16} />حذف</button>}
          </div></td>
        </tr>)}</tbody>
      </table>
    </>}
    {preview && <Modal title="معاينة السؤال" wide onClose={() => setPreview(undefined)}
      footer={<><button className="button primary" onClick={() => { const id = preview.id; setPreview(undefined); void edit(id); }}><Icon name="edit" size={18} />تعديل</button>
        <button className="button subtle" onClick={() => setPreview(undefined)}>إغلاق</button></>}>
      <p className="preview-q">{preview.text}</p>
      <p className="muted">{preview.category} • {kindLabels[preview.kind]} • {preview.difficulty} • <StatusBadge item={preview} />
        {preview.usedMatch ? ' استُخدم في المباراة #' + preview.usedMatch : ''}</p>
      <p className="hint">المعاينة لا تُحتسب استخدامًا للسؤال.</p>
      {preview.criterion && <><h3>معيار الترتيب</h3><p>{preview.criterion}</p></>}
      <h3>الإجابات</h3>
      <ol className="answer-list">{preview.answers.map(answer => <li key={answer.rank}><span>{answer.rank}</span><span>{answer.text || '—'}</span><b>{answer.points}</b></li>)}</ol>
      {preview.reason && <><h3>سبب الترتيب</h3><p>{preview.reason}</p></>}
    </Modal>}
    {remove && <Confirm title="حذف السؤال" label="حذف نهائيًا" onCancel={() => setRemove(undefined)} onConfirm={() => {
      const target = remove;
      setRemove(undefined);
      void act(() => api('/api/admin/questions/' + target.id, 'DELETE'), 'حُذف السؤال.');
    }}>سيُحذف «{remove.text}» نهائيًا. لا يمكن التراجع عن ذلك.</Confirm>}
  </section>;
}

function QuestionEditor({ draft: initial, categories, onClose }: { draft: Draft; categories: Category[]; onClose: (saved?: string) => void }) {
  const [draft, setDraft] = useState(initial);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState<string>();
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft(previous => ({ ...previous, [key]: value }));
  const setAnswer = (index: number, patch: Partial<DraftAnswer>) =>
    set('answers', draft.answers.map((answer, i) => i === index ? { ...answer, ...patch } : answer));
  function move(index: number, by: number) {
    const target = index + by;
    if (target < 0 || target >= ANSWERS_PER_QUESTION) return;
    // Points belong to the rank position; only the answer content moves.
    const answers = draft.answers.map(answer => ({ ...answer }));
    const content = ({ text, aliases, note }: DraftAnswer) => ({ text, aliases, note });
    Object.assign(answers[index], content(draft.answers[target]));
    Object.assign(answers[target], content(draft.answers[index]));
    set('answers', answers);
  }
  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const answer of draft.answers) { const key = normalize(answer.text); if (key) map.set(key, (map.get(key) ?? 0) + 1); }
    return map;
  }, [draft.answers]);
  const filled = draft.answers.filter(answer => answer.text.trim()).length;
  const duplicates = [...counts.values()].some(count => count > 1);
  const pointsOk = draft.answers.every(answer => Number.isInteger(answer.points) && answer.points >= 1);
  const textOk = Boolean(draft.text.trim());
  const publishable = textOk && filled === ANSWERS_PER_QUESTION && !duplicates && pointsOk && Boolean(draft.categoryId);
  const total = draft.answers.reduce((sum, answer) => sum + (answer.points || 0), 0);
  async function save(status: 'draft' | 'published', event?: FormEvent) {
    event?.preventDefault();
    const body = {
      ...draft, id: undefined, status, sources: draft.sources.filter(source => source.title || source.url),
      answers: draft.answers.map(answer => ({ text: answer.text, points: answer.points, note: answer.note,
        aliases: answer.aliases.split(/[،,]/).map(alias => alias.trim()).filter(Boolean) }))
    };
    setSaving(status);
    setError('');
    try {
      await (draft.id ? api('/api/admin/questions/' + draft.id, 'PUT', body) : api('/api/admin/questions', 'POST', body));
      onClose(status === 'published' ? 'نُشر السؤال وأصبح متاحًا للعب.' : 'حُفظ السؤال كمسودة.');
    } catch (issue) { setError(message(issue)); setSaving(undefined); }
  }
  const checks: [boolean, string][] = [[textOk, 'نص السؤال'], [filled === ANSWERS_PER_QUESTION, filled + '/10 إجابات'], [!duplicates, 'بلا تكرار'], [pointsOk, 'النقاط صحيحة']];
  return <form className="editor" onSubmit={event => void save('published', event)}>
    <div className="editor-head">
      <button type="button" className="icon-button" aria-label="رجوع إلى قائمة الأسئلة" onClick={() => onClose()}><Icon name="back" /></button>
      <h2>{draft.id ? 'تعديل سؤال' : 'سؤال جديد'}</h2>
    </div>
    <section className="admin-card">
      <h2><Icon name="edit" size={18} />السؤال</h2>
      <div className="field"><label htmlFor="q-text">نص السؤال</label>
        <textarea id="q-text" required maxLength={400} rows={2} value={draft.text} placeholder="مثال: ما أكبر عشر دول عربية من حيث المساحة؟" onChange={event => set('text', event.target.value)} /></div>
      <div className="grid-4">
        <div className="field"><label htmlFor="q-cat">الفئة</label><select id="q-cat" value={draft.categoryId} onChange={event => set('categoryId', Number(event.target.value))}>
          {categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}</select></div>
        <div className="field"><label htmlFor="q-kind">نوع السؤال</label><select id="q-kind" value={draft.kind} onChange={event => {
          const kind = event.target.value as QuestionKind;
          setDraft(previous => ({ ...previous, kind, answers: previous.answers.map((answer, index) => ({ ...answer, points: defaultPoints(kind, index + 1) })) }));
        }}>{Object.entries(kindLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></div>
        <div className="field"><label htmlFor="q-diff">الصعوبة</label><select id="q-diff" value={draft.difficulty} onChange={event => set('difficulty', event.target.value as Difficulty)}>
          {difficulties.map(value => <option key={value}>{value}</option>)}</select></div>
        <div className={'total' + (total === 550 ? '' : ' warn')} aria-live="polite"><span>مجموع النقاط</span><b className="num">{total}</b></div>
      </div>
      <div className="field"><label htmlFor="q-crit">معيار ترتيب الإجابات</label>
        <input id="q-crit" maxLength={300} value={draft.criterion} placeholder="مثال: المساحة بالكيلومتر المربع، من الأكبر إلى الأصغر" onChange={event => set('criterion', event.target.value)} /></div>
    </section>
    <section className="admin-card">
      <h2><Icon name="list" size={18} />الإجابات العشر</h2>
      <p className="hint">{draft.kind === 'ranked' ? 'رتّبها من الأول إلى العاشر. النقاط تتبع المركز (100 ثم 90 … 10). استخدم ▲▼ لإعادة الترتيب.' : 'قائمة عامة: كل إجابة ' + defaultPoints('list', 1) + ' نقطة.'}
        {' '}الصيغ الأخرى تساعد الحكم على قبول إجابات مكتوبة بطرق مختلفة.</p>
      <div className="answer-editor">
        <div className="answer-head" aria-hidden="true"><span>#</span><span>الإجابة</span><span>النقاط</span><span>صيغ مقبولة أخرى</span><span>ملاحظة للحكم</span><span /></div>
        {draft.answers.map((answer, index) => {
          const dup = (counts.get(normalize(answer.text)) ?? 0) > 1;
          return <div className={'answer-line' + (dup ? ' dup' : answer.text.trim() ? ' done' : '')} key={index}>
            <b className="rank">{index + 1}</b>
            <input className="answer-input" aria-label={'الإجابة ' + (index + 1)} aria-invalid={dup} maxLength={120} value={answer.text}
              placeholder={'الإجابة ' + (index + 1)} onChange={event => setAnswer(index, { text: event.target.value })} />
            <input aria-label={'نقاط الإجابة ' + (index + 1)} type="number" min={1} max={1000} value={Number.isNaN(answer.points) ? '' : answer.points}
              aria-invalid={!Number.isInteger(answer.points) || answer.points < 1} onChange={event => setAnswer(index, { points: event.target.valueAsNumber })} />
            <input aria-label={'صيغ أخرى للإجابة ' + (index + 1)} placeholder="صيغ أخرى، مفصولة بفاصلة" value={answer.aliases} onChange={event => setAnswer(index, { aliases: event.target.value })} />
            <input aria-label={'ملاحظة الإجابة ' + (index + 1)} placeholder="ملاحظة للحكم" maxLength={200} value={answer.note} onChange={event => setAnswer(index, { note: event.target.value })} />
            <span className="move">
              <button type="button" aria-label={'نقل الإجابة ' + (index + 1) + ' لأعلى'} disabled={index === 0} onClick={() => move(index, -1)}><Icon name="up" size={16} /></button>
              <button type="button" aria-label={'نقل الإجابة ' + (index + 1) + ' لأسفل'} disabled={index === ANSWERS_PER_QUESTION - 1} onClick={() => move(index, 1)}><Icon name="down" size={16} /></button>
            </span>
          </div>;
        })}
      </div>
    </section>
    <section className="admin-card">
      <h2><Icon name="info" size={18} />للحكم فقط</h2>
      <div className="field"><label htmlFor="q-reason">سبب الترتيب</label>
        <textarea id="q-reason" maxLength={2000} rows={2} value={draft.reason} placeholder="يظهر على هاتف الحكم فقط" onChange={event => set('reason', event.target.value)} /></div>
      <div className="field"><span className="field-label">المصادر (اختياري)</span>
        {draft.sources.map((source, index) => <div className="source-line" key={index}>
          <input aria-label={'اسم المصدر ' + (index + 1)} placeholder="اسم المصدر" maxLength={200} value={source.title}
            onChange={event => set('sources', draft.sources.map((item, i) => i === index ? { ...item, title: event.target.value } : item))} />
          <input aria-label={'رابط المصدر ' + (index + 1)} placeholder="https://" dir="ltr" maxLength={500} value={source.url ?? ''}
            onChange={event => set('sources', draft.sources.map((item, i) => i === index ? { ...item, url: event.target.value } : item))} />
          <button type="button" className="icon-button ghost" aria-label={'إزالة المصدر ' + (index + 1)} onClick={() => set('sources', draft.sources.filter((_, i) => i !== index))}><Icon name="trash" size={18} /></button>
        </div>)}
        {draft.sources.length < 10 && <button type="button" className="button ghost sm" style={{ justifySelf: 'start' }} onClick={() => set('sources', [...draft.sources, { title: '', url: '' }])}>
          <Icon name="plus" size={16} />إضافة مصدر</button>}
      </div>
    </section>
    {error && <Message>{error}</Message>}
    <div className="editor-bar">
      <ul className="checks" aria-label="شروط النشر">{checks.map(([ok, label]) =>
        <li key={label} className={ok ? 'ok' : 'no'}><Icon name={ok ? 'check' : 'alert'} size={14} />{label}</li>)}</ul>
      <button type="button" className="button subtle" disabled={!textOk || Boolean(saving)} onClick={() => void save('draft')}>
        {saving === 'draft' && <span className="spinner" aria-hidden="true" />}حفظ كمسودة</button>
      <button className="button primary" disabled={!publishable || Boolean(saving)}>
        {saving === 'published' ? <span className="spinner" aria-hidden="true" /> : <Icon name="check" size={18} />}نشر السؤال</button>
    </div>
  </form>;
}

// ---- Categories --------------------------------------------------------------------------------
function CategoriesTab({ categories, refresh, notify }: { categories?: Category[]; refresh: () => Promise<void>; notify: Notify }) {
  const [name, setName] = useState('');
  const [names, setNames] = useState<Record<number, string>>({});
  async function act(work: () => Promise<unknown>, success: string) {
    try { await work(); await refresh(); notify(success); } catch (issue) { notify(message(issue), 'error'); }
  }
  return <section className="admin-card">
    <form className="toolbar" onSubmit={event => {
      event.preventDefault();
      void act(async () => { await api('/api/admin/categories', 'POST', { name }); setName(''); }, 'أُضيفت الفئة «' + name.trim() + '».');
    }}>
      <input required maxLength={60} aria-label="اسم الفئة الجديدة" placeholder="اسم الفئة الجديدة، مثل: جغرافيا" value={name} onChange={event => setName(event.target.value)} />
      <button className="button primary"><Icon name="plus" size={18} />إضافة فئة</button>
    </form>
    {!categories && <Skeletons count={3} />}
    {categories?.length === 0 && <EmptyState icon="tag" title="لا توجد فئات بعد">أضف فئة بالأعلى، أو استورد ملف أسئلة تُنشأ فئاته تلقائيًا.</EmptyState>}
    {categories && categories.length > 0 && <table className="data-table">
      <thead><tr><th>الفئة</th><th>الكل</th><th>متاحة</th><th>مستخدمة</th><th>مسودات</th><th><span className="sr-only">إجراءات</span></th></tr></thead>
      <tbody>{categories.map(category => {
        const edited = names[category.id] !== undefined && names[category.id].trim() !== category.name;
        return <tr key={category.id}>
          <td className="primary-cell"><input aria-label={'اسم الفئة ' + category.name} maxLength={60} value={names[category.id] ?? category.name}
            onChange={event => setNames({ ...names, [category.id]: event.target.value })} /></td>
          <td data-label="الكل" className="num-cell">{category.total}</td>
          <td data-label="متاحة" className="num-cell">{category.available}</td>
          <td data-label="مستخدمة" className="num-cell">{category.used}</td>
          <td data-label="مسودات" className="num-cell">{category.drafts}</td>
          <td className="row-actions"><div>
            {edited && <button className="button primary sm" onClick={() => void act(() => api('/api/admin/categories/' + category.id, 'PUT', { name: names[category.id] }), 'حُفظ اسم الفئة.')}>
              <Icon name="check" size={16} />حفظ الاسم</button>}
            {category.used > 0 && <button className="button ghost sm" onClick={() => void act(() => api('/api/admin/reactivate', 'POST', { categoryId: category.id }),
              'أُعيد تفعيل ' + category.used + ' سؤال في «' + category.name + '».')}><Icon name="refresh" size={16} />إعادة تفعيل المستخدمة</button>}
            {category.total === 0 && <button className="button ghost sm danger-text" onClick={() => void act(() => api('/api/admin/categories/' + category.id, 'DELETE'), 'حُذفت الفئة.')}>
              <Icon name="trash" size={16} />حذف</button>}
          </div></td>
        </tr>;
      })}</tbody>
    </table>}
  </section>;
}

// ---- Import / export ---------------------------------------------------------------------------
const sample = `{
  "questions": [
    {
      "category": "اسم الفئة",
      "text": "نص السؤال",
      "type": "ranked",
      "difficulty": "متوسط",
      "criterion": "معيار الترتيب",
      "reason": "سبب الترتيب",
      "sources": [{ "title": "المصدر", "url": "https://..." }],
      "answers": ["الأول", "الثاني", "...", "العاشر"]
    }
  ]
}`;
type ImportReport = { added: number; updated: number; drafts: number; skipped: number; errors: string[] };
function TransferTab({ categories, refresh, notify }: { categories: Category[]; refresh: () => Promise<void>; notify: Notify }) {
  const [report, setReport] = useState<ImportReport>();
  const [category, setCategory] = useState(0);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  async function upload(file: File) {
    setReport(undefined);
    setBusy(true);
    try {
      let data: unknown;
      try { data = JSON.parse(await file.text()); } catch { throw Error('الملف «' + file.name + '» ليس JSON صالحًا.'); }
      const result = await api<ImportReport>('/api/admin/import', 'POST', data);
      setReport(result);
      await refresh();
      notify('اكتمل الاستيراد: أُضيف ' + result.added + ' سؤال.', result.skipped || result.drafts ? 'info' : 'success');
    } catch (issue) { notify(message(issue), 'error'); }
    finally { setBusy(false); }
  }
  return <div className="cols-2">
    <section className="admin-card">
      <h2><Icon name="upload" size={20} />استيراد أسئلة</h2>
      <p className="muted">تُنشأ الفئات تلقائيًا بالاسم. السؤال الناقص أو المكرر الإجابات يُحفظ مسودة، والمكرر بالنص نفسه في الفئة نفسها يُتجاهل.</p>
      <label className={'dropzone' + (over ? ' over' : '')} onDragOver={event => { event.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={event => { event.preventDefault(); setOver(false); const file = event.dataTransfer.files[0]; if (file) void upload(file); }}>
        {busy ? <span className="spinner" aria-hidden="true" /> : <Icon name="upload" size={30} />}
        <b>{busy ? 'جارٍ الاستيراد…' : 'اسحب ملف JSON إلى هنا أو اضغط للاختيار'}</b>
        <small>ملف بصيغة questions (حتى 25 ميغابايت)</small>
        <input type="file" accept="application/json,.json" aria-label="اختيار ملف أسئلة JSON" disabled={busy}
          onChange={event => { const file = event.target.files?.[0]; if (file) void upload(file); event.target.value = ''; }} />
      </label>
      {report && <>
        <div className="stats" aria-label="نتيجة الاستيراد">
          <div className="stat ok"><b>{report.added}</b><span>أُضيف</span></div>
          <div className="stat"><b>{report.updated}</b><span>حُدّث</span></div>
          <div className={'stat' + (report.drafts ? ' warn' : '')}><b>{report.drafts}</b><span>مسودات</span></div>
          <div className={'stat' + (report.skipped ? ' bad' : '')}><b>{report.skipped}</b><span>تم تجاهله</span></div>
        </div>
        {report.errors.length > 0 && <ul className="report-errors">{report.errors.slice(0, 50).map((line, index) => <li key={index}>{line}</li>)}</ul>}
      </>}
      <details className="source"><summary><Icon name="chevron" size={16} />صيغة الملف</summary>
        <p><code>type</code>: <code>ranked</code> (نقاط 100 إلى 10) أو <code>list</code> (55 لكل إجابة). الإجابة نص، أو كائن <code>{'{"text", "points", "aliases", "note"}'}</code>.</p>
        <pre dir="ltr">{sample}</pre></details>
    </section>
    <section className="admin-card">
      <h2><Icon name="download" size={20} />تصدير الأسئلة</h2>
      <p className="muted">ملف JSON بالصيغة نفسها، يمكن استيراده لاحقًا أو حفظه كنسخة من بنك الأسئلة.</p>
      <div className="field"><label htmlFor="export-cat">الفئة</label>
        <select id="export-cat" value={category} onChange={event => setCategory(Number(event.target.value))}>
          <option value={0}>كل الفئات</option>
          {categories.map(item => <option key={item.id} value={item.id}>{item.name} ({item.total})</option>)}
        </select></div>
      <a className="button primary wide" style={{ marginTop: 'var(--s4)' }} href={'/api/admin/questions/export' + (category ? '?category=' + category : '')} download>
        <Icon name="download" size={18} />تنزيل JSON</a>
    </section>
  </div>;
}

// ---- Archive -----------------------------------------------------------------------------------
function ArchiveTab({ notify }: { notify: Notify }) {
  const [list, setList] = useState<ArchiveMatch[]>();
  const [details, setDetails] = useState<MatchDetails>();
  const load = useCallback(() => api<ArchiveMatch[]>('/api/admin/matches').then(setList).catch(issue => notify(message(issue), 'error')), [notify]);
  useEffect(() => { void load(); }, [load]);
  const winnerName = (match: ArchiveMatch) => match.winner === null ? '—' : match.winner === 'tie' ? 'تعادل' : match.teams[Number(match.winner)]?.name ?? '—';
  const notStarted = (match: ArchiveMatch) => match.phase === 'waiting' || match.phase === 'setup';
  const statusOf = (match: ArchiveMatch): ReactNode => match.status === 'finished' ? <span className="badge ok">منتهية</span>
    : notStarted(match) ? <span className="badge draft">لم تبدأ</span> : <span className="badge used">متوقفة</span>;
  async function resume(id: string) {
    try { await openAsHost(id); } catch (issue) { notify(message(issue), 'error'); }
  }
  return <section className="admin-card">
    {!list && <Skeletons />}
    {list?.length === 0 && <EmptyState icon="archive" title="لا توجد مباريات محفوظة بعد">تُحفظ كل مباراة هنا تلقائيًا، مع الفرق والنقاط والأسئلة والميزات المستخدمة.</EmptyState>}
    {list && list.length > 0 && <table className="data-table">
      <thead><tr><th>#</th><th>الفرق والنقاط</th><th>التاريخ</th><th>الجولات</th><th>الحالة</th><th>الفائز</th><th><span className="sr-only">إجراءات</span></th></tr></thead>
      <tbody>{list.map(match => <tr key={match.id}>
        <td data-label="المباراة" className="num-cell"><b>#{match.number}</b></td>
        <td className="wrap">{match.teams.map(team => team.name + ' (' + team.score + ')').join('، ')}</td>
        <td data-label="التاريخ">{formatDate(match.createdAt)}</td>
        <td data-label="الجولات" className="num-cell">{match.rounds}</td>
        <td data-label="الحالة">{statusOf(match)}</td>
        <td data-label="الفائز">{winnerName(match)}</td>
        <td className="row-actions"><div>
          <button className="button ghost sm" onClick={() => void api<MatchDetails>('/api/admin/matches/' + match.id).then(setDetails).catch(issue => notify(message(issue), 'error'))}>
            <Icon name="eye" size={16} />عرض</button>
          <a className="button ghost sm" href={'/api/admin/matches/' + match.id + '/export'} download><Icon name="download" size={16} />JSON</a>
          {match.status === 'open' && <button className="button ghost sm" onClick={() => void resume(match.id)}><Icon name="play" size={14} />استكمال</button>}
          {notStarted(match) && <button className="button ghost sm danger-text" onClick={() => void api('/api/admin/matches/' + match.id, 'DELETE')
            .then(() => { void load(); notify('حُذفت المباراة.'); }).catch(issue => notify(message(issue), 'error'))}><Icon name="trash" size={16} />حذف</button>}
        </div></td>
      </tr>)}</tbody>
    </table>}
    {details && <Modal title={'المباراة #' + details.number} wide onClose={() => setDetails(undefined)} footer={<>
      <a className="button subtle" href={'/api/admin/matches/' + details.id + '/export'} download><Icon name="download" size={18} />تصدير JSON</a>
      {details.status === 'open' && <button className="button primary" onClick={() => void resume(details.id)}><Icon name="play" size={16} />استكمال</button>}
      <button className="button ghost" onClick={() => setDetails(undefined)}>إغلاق</button>
    </>}>
      <dl className="kv">
        <div><dt>البداية</dt><dd>{formatDate(details.createdAt)}</dd></div>
        <div><dt>الحالة</dt><dd>{statusOf(details)}</dd></div>
        <div><dt>الجولات</dt><dd className="num">{details.rounds.filter(round => round.status !== 'ready').length} من {details.settings.rounds}</dd></div>
        <div><dt>الفائز</dt><dd>{winnerName(details)}</dd></div>
      </dl>
      <h3>الترتيب</h3>
      <ol className="answer-list">{[...details.teams].sort((a, b) => a.standing - b.standing).map(team =>
        <li key={team.name}><span>{team.standing}</span><span>{team.name}</span><b>{team.score}</b></li>)}</ol>
      <h3>الجولات والأسئلة{details.settings.golden ? ' (الجولة الذهبية مفعّلة)' : ''}</h3>
      {details.rounds.length === 0 ? <p className="muted">لم تُلعب أي جولة.</p> : <ol className="round-list">{details.rounds.map(round => <li key={round.number}>
        <b>{round.number}. {round.question}</b>
        <small>{round.category}{round.golden ? ' • ذهبية ×2' : ''} • {round.found}/10 مكتشفة</small>
        <small>{round.points.map((points, team) => details.settings.teams[team] + ' ' + points).join(' • ')}</small>
      </li>)}</ol>}
      <h3>الميزات المستخدمة</h3>
      {details.abilities.length === 0 ? <p className="muted">لم تُستخدم أي ميزة.</p> : <ul className="round-list">{details.abilities.map(use => <li key={use.ability + ':' + use.team}>
        <b>{abilityInfo[use.ability as AbilityKind]?.label}</b> — {details.settings.teams[use.team]}
        <small>الجولة {use.round} • {use.progress}/{use.target} • {outcomeLabels[use.outcome] ?? use.outcome}</small>
      </li>)}</ul>}
    </Modal>}
  </section>;
}

// ---- Backups -----------------------------------------------------------------------------------
function BackupTab({ refresh, notify }: { refresh: () => Promise<void>; notify: Notify }) {
  const [list, setList] = useState<Backup[]>();
  const [restore, setRestore] = useState<{ name?: string; file?: File }>();
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api<Backup[]>('/api/admin/backups').then(setList).catch(issue => notify(message(issue), 'error')), [notify]);
  useEffect(() => { void load(); }, [load]);
  async function create() {
    setBusy(true);
    try { await api('/api/admin/backups', 'POST'); await load(); notify('أُنشئت نسخة احتياطية.'); }
    catch (issue) { notify(message(issue), 'error'); }
    finally { setBusy(false); }
  }
  async function confirmRestore() {
    const target = restore;
    setRestore(undefined);
    if (!target) return;
    setBusy(true);
    try {
      let result: { questions: number; matches: number };
      if (target.name) result = await api('/api/admin/restore', 'POST', { name: target.name });
      else {
        const response = await fetch('/api/admin/restore/upload', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: target.file });
        const data = await response.json();
        if (!response.ok) throw Error(data.error || 'تعذّرت الاستعادة.');
        result = data;
      }
      await load();
      await refresh();
      notify('تمت الاستعادة: ' + result.questions + ' سؤال و' + result.matches + ' مباراة.');
    } catch (issue) { notify(message(issue), 'error'); }
    finally { setBusy(false); }
  }
  return <section className="admin-card">
    <h2><Icon name="database" size={20} />النسخ الاحتياطي</h2>
    <p className="muted">تُحفظ النسخ في مجلد <code dir="ltr">data/backups</code> على هذا الجهاز. قبل أي استعادة تُنشأ نسخة تلقائية من الوضع الحالي.</p>
    <div className="toolbar">
      <button className="button primary" disabled={busy} onClick={() => void create()}>
        {busy ? <span className="spinner" aria-hidden="true" /> : <Icon name="plus" size={18} />}إنشاء نسخة احتياطية الآن</button>
      <label className="button subtle file-button"><Icon name="upload" size={18} />استعادة من ملف…
        <input type="file" accept=".sqlite,application/octet-stream" aria-label="اختيار ملف نسخة احتياطية" disabled={busy}
          onChange={event => { const file = event.target.files?.[0]; if (file) setRestore({ file }); event.target.value = ''; }} /></label>
    </div>
    {!list && <Skeletons count={2} />}
    {list?.length === 0 && <EmptyState icon="database" title="لا توجد نسخ احتياطية بعد">أنشئ نسخة قبل أي تغيير كبير، أو قبل استيراد بنك أسئلة جديد.</EmptyState>}
    {list && list.length > 0 && <table className="data-table">
      <thead><tr><th>النسخة</th><th>التاريخ</th><th>الحجم</th><th><span className="sr-only">إجراءات</span></th></tr></thead>
      <tbody>{list.map(item => <tr key={item.name}>
        <td className="primary-cell"><span dir="ltr" className="mono">{item.name}</span></td>
        <td data-label="التاريخ">{formatDate(item.createdAt)}</td>
        <td data-label="الحجم" dir="ltr" className="num-cell">{(item.size / 1024).toFixed(0)} KB</td>
        <td className="row-actions"><div>
          <a className="button ghost sm" href={'/api/admin/backups/' + encodeURIComponent(item.name)} download><Icon name="download" size={16} />تنزيل</a>
          <button className="button ghost sm danger-text" disabled={busy} onClick={() => setRestore({ name: item.name })}><Icon name="refresh" size={16} />استعادة</button>
        </div></td>
      </tr>)}</tbody>
    </table>}
    {restore && <Confirm title="استعادة نسخة احتياطية" label="استعادة" onCancel={() => setRestore(undefined)} onConfirm={() => void confirmRestore()}>
      ستُستبدل كل الأسئلة والمباريات الحالية بمحتوى «{restore.name ?? restore.file?.name}». تُحفظ نسخة من الوضع الحالي أولًا، وتعيد الشاشات المفتوحة الاتصال تلقائيًا.
    </Confirm>}
  </section>;
}
