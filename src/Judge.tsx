import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import {
  abilityInfo, abilityKinds, abilityUsed, DEFAULT_SECONDS, difficulties, kindLabels, MAX_TEAMS, MIN_TEAMS, noQuestionsMessage, teamName,
  type AbilityKind, type Action, type JudgeState, type Meta, type QuestionSummary, type Settings
} from '../shared/game';
import { Brand, Clock, Confirm, Message, Scoreboard, Spinner, Status, Stepper, Switch } from './components';
import { api, apiPath, judgeKey, useSession } from './connection';
import { Icon } from './icons';

const digits = (value: string) => value.replace(/[٠-٩۰-۹]/g, char => String(char.charCodeAt(0) & 15)).replace(/[^0-9]/g, '');
function PairPhone({ id, onPair, revoked }: { id: string; onPair: (token: string) => void; revoked?: boolean }) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const readInvite = () => new URLSearchParams(location.hash.slice(1)).get('invite');
  const [invite, setInvite] = useState(readInvite);
  useEffect(() => {
    const update = () => setInvite(readInvite());
    window.addEventListener('hashchange', update);
    update();
    return () => window.removeEventListener('hashchange', update);
  }, []);
  async function pair(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await api<{ token: string }>(apiPath(id) + '/pair', 'POST', { invite, pin });
      localStorage.setItem(judgeKey(id), result.token);
      history.replaceState(null, '', location.pathname);
      onPair(result.token);
    } catch (issue) { setError((issue as Error).message); }
    finally { setBusy(false); }
  }
  return <section className="judge-card pair-phone">
    <span className="empty-icon"><Icon name={revoked ? 'alert' : 'lock'} size={26} /></span>
    <h1>{revoked ? 'أُلغيت صلاحية الهاتف' : 'اقتران الهاتف'}</h1>
    {invite ? <form onSubmit={pair}>
      <p>اطلب من المضيف رمز الاقتران الخاص المكوّن من 8 أرقام. يظهر على شاشة اللابتوب.</p>
      <div className="field">
        <label htmlFor="pin">رمز الاقتران الخاص</label>
        <input id="pin" dir="ltr" inputMode="numeric" value={pin} maxLength={8} required autoComplete="one-time-code" placeholder="••••••••"
          aria-invalid={Boolean(error)} onChange={event => setPin(digits(event.target.value))} />
      </div>
      <button className="button primary lg wide" disabled={busy || pin.length !== 8}>
        {busy ? <><span className="spinner" aria-hidden="true" />جارٍ الربط…</> : <><Icon name="check" />ربط الهاتف</>}</button>
    </form> : <p>امسح رمز QR الجديد من شاشة المضيف لفتح رابط الاقتران.</p>}
    {error && <Message>{error}</Message>}
  </section>;
}

function Setup({ initial, online, submit, issue }: { initial: Settings; online: boolean; submit: (settings: Settings) => void; issue?: string }) {
  const [draft, setDraft] = useState(initial);
  const [meta, setMeta] = useState<Meta>();
  const [error, setError] = useState('');
  const starterId = useId();
  const difficultyId = useId();
  useEffect(() => {
    let current = true;
    api<Meta>('/api/meta').then(value => { if (current) setMeta(value); })
      .catch(() => { if (current) setError('تعذّر تحميل الفئات.'); });
    return () => { current = false; };
  }, []);
  function update<K extends keyof Settings>(key: K, value: Settings[K]) { setDraft(previous => ({ ...previous, [key]: value })); }
  function resize(count: number) {
    if (Number.isNaN(count)) return;
    setDraft(previous => ({
      ...previous, starter: Math.min(previous.starter, count - 1),
      teams: Array.from({ length: count }, (_, index) => previous.teams[index] ?? teamName(index))
    }));
  }
  const pool = meta?.categories.filter(category => !draft.categories.length || draft.categories.includes(category.id))
    .reduce((sum, category) => sum + category.available, 0) ?? 0;
  const names = draft.teams.map(name => name.trim());
  const duplicates = new Set(names).size !== names.length;
  return <form className="judge-card setup-card" onSubmit={event => { event.preventDefault(); submit(draft); }}>
    <p className="eyebrow">قبل الجولة الأولى</p>
    <h1>إعداد المباراة</h1>
    {meta && meta.total === 0 && <Message tone="warning">{noQuestionsMessage}</Message>}
    <fieldset className="form-section">
      <legend><Icon name="users" />الفرق</legend>
      <Stepper label="عدد الفرق" value={draft.teams.length} min={MIN_TEAMS} max={MAX_TEAMS} onChange={resize} suffix="فرق" />
      <div className="team-fields">
        {draft.teams.map((name, index) => <div key={index} className={'team-input team-' + index}>
          <span className="team-dot" aria-hidden="true" />
          <input required maxLength={35} value={name} aria-label={'اسم ' + teamName(index)}
            aria-invalid={duplicates && names.indexOf(name.trim()) !== index} onChange={event => {
              const teams = [...draft.teams]; teams[index] = event.target.value; update('teams', teams);
            }} />
        </div>)}
      </div>
      {duplicates && <p className="hint warn">أسماء الفرق يجب أن تكون مختلفة.</p>}
      <div className="field"><label htmlFor={starterId}>الفريق الذي يبدأ</label>
        <select id={starterId} value={draft.starter} onChange={event => update('starter', Number(event.target.value))}>
          {draft.teams.map((name, index) => <option value={index} key={index}>{name}</option>)}</select></div>
    </fieldset>
    <fieldset className="form-section">
      <legend><Icon name="list" />الجولات والأسئلة</legend>
      <Stepper label="عدد الجولات" value={draft.rounds} min={1} max={30} onChange={value => update('rounds', value)}
        hint={meta && pool < draft.rounds ? <span className="warn">الأسئلة المتاحة ({pool}) أقل من عدد الجولات.</span> : undefined} />
      <div className="field"><span className="field-label" id={difficultyId}>مستوى الصعوبة</span>
        <div className="segmented" role="radiogroup" aria-labelledby={difficultyId}>
          {(['الكل', ...difficulties] as Settings['difficulty'][]).map(value => <label key={value} className={draft.difficulty === value ? 'selected' : undefined}>
            <input type="radio" name="difficulty" checked={draft.difficulty === value} onChange={() => update('difficulty', value)} />{value}</label>)}
        </div></div>
      <div className="field"><span className="field-label">الفئات</span>
        <span className="hint">دون تحديد = كل الفئات. الرقم = الأسئلة المتاحة غير المستخدمة.</span>
        {!meta && !error && <div className="skeleton" />}
        <div className="chips">{meta?.categories.map(category => {
          const selected = draft.categories.includes(category.id);
          return <label className={'chip' + (selected ? ' selected' : '')} key={category.id}>
            <input type="checkbox" checked={selected} onChange={event => update('categories',
              event.target.checked ? [...draft.categories, category.id] : draft.categories.filter(value => value !== category.id))} />
            <Icon name="check" size={14} />{category.name} <bdi className="count">{category.available}</bdi>
          </label>;
        })}</div>
        {meta && <p className="pool-meter"><Icon name="database" size={16} />المتاح في الفئات المختارة: <b className={pool < draft.rounds ? 'warn' : ''}>{pool}</b></p>}
      </div>
    </fieldset>
    <fieldset className="form-section">
      <legend><Icon name="sliders" />خيارات</legend>
      <Switch label="مؤقت لكل محاولة" hint="يُحسب على الخادم. عند انتهائه ينتقل الدور بلا نقاط." checked={draft.timer} onChange={value => {
        update('timer', value);
        if (value && !draft.seconds) update('seconds', DEFAULT_SECONDS);
      }}>
        <Stepper label="ثواني كل محاولة" value={draft.seconds} min={5} max={600} onChange={value => update('seconds', value)} suffix="ثانية" />
      </Switch>
      <Switch label="الجولة الذهبية" hint="نقاط الجولة الأخيرة ×2" checked={draft.golden} onChange={value => update('golden', value)} />
      <Switch label="مؤثرات صوتية" hint="تُسمع على شاشة العرض" checked={draft.sound} onChange={value => update('sound', value)} />
    </fieldset>
    {error && <Message>{error}</Message>}
    <div className="judge-dock"><div className="dock-inner">
      {issue && <Message>{issue}</Message>}
      <button className="button primary big wide" disabled={!online || duplicates || meta?.total === 0}><Icon name="play" />بدء المباراة</button>
    </div></div>
  </form>;
}

function QuestionPicker({ id, token, version, selected, setSelected }: {
  id: string; token: string; version: number; selected: string; setSelected: (value: string) => void;
}) {
  const [questions, setQuestions] = useState<QuestionSummary[]>();
  const fieldId = useId();
  useEffect(() => {
    let current = true;
    api<QuestionSummary[]>(apiPath(id) + '/pool', 'GET', undefined, token)
      .then(list => { if (current) setQuestions(list); }).catch(() => { if (current) setQuestions([]); });
    return () => { current = false; };
  }, [id, token, version]);
  const groups = new Map<string, QuestionSummary[]>();
  for (const question of questions ?? []) groups.set(question.category, [...(groups.get(question.category) ?? []), question]);
  return <div className="field question-picker">
    <label htmlFor={fieldId}>تغيير السؤال (اختياري)</label>
    <select id={fieldId} value={selected} onChange={event => setSelected(event.target.value)}>
      <option value="">{questions ? 'السؤال المختار عشوائيًا (' + questions.length + ' متاح)' : 'جارٍ التحميل…'}</option>
      {[...groups].map(([category, list]) => <optgroup key={category} label={category}>
        {list.map(question => <option key={question.id} value={question.id}>{question.text}</option>)}
      </optgroup>)}
    </select>
  </div>;
}

type Confirmation = { title: string; description: string; action: Action; label?: string; danger?: boolean };
const finishPrompt: Confirmation = { title: 'إنهاء المباراة', description: 'ستظهر النتيجة النهائية بالنقاط الحالية، وتُحفظ المباراة في الأرشيف.', action: { type: 'finish' }, label: 'إنهاء المباراة' };
const endPrompt: Confirmation = { title: 'إنهاء الجولة', description: 'ستظهر الإجابات المتبقية على الشاشة دون إضافة نقاط.', action: { type: 'endRound' } };
type Feedback = { text: string; tone: 'success' | 'error' };

export function Judge({ id }: { id: string }) {
  const [token, setToken] = useState(localStorage.getItem(judgeKey(id)) ?? undefined);
  const { state, error, online, revoked, offset, send } = useSession<JudgeState>(id, token, Boolean(token));
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const [confirm, setConfirm] = useState<Confirmation>();
  const [feedback, setFeedback] = useState<Feedback>();
  useEffect(() => {
    if (revoked) localStorage.removeItem(judgeKey(id));
  }, [id, revoked]);
  useEffect(() => { setPick(''); }, [state?.phase, state?.privateQuestion?.id]);
  async function execute(actions: Action[], message = '') {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setFeedback(undefined);
    setConfirm(undefined);
    try {
      for (const action of actions) await send(action);
      if (message) setFeedback({ text: message, tone: 'success' });
    } catch (err) { setFeedback({ text: (err as Error).message, tone: 'error' }); }
    finally { sending.current = false; setBusy(false); }
  }
  const run = (action: Action, message = '') => void execute([action], message);
  const allowed = online && !busy;
  const active = state?.phase === 'active';
  const ready = state?.phase === 'ready';
  const roundEnd = state?.phase === 'roundEnd';
  const question = state?.privateQuestion;
  const turn = state ? state.teams[state.active]?.name : '';
  const moreRounds = state ? state.round < state.total : false;
  const abilityAllowed = (kind: AbilityKind) => Boolean(state && (active || ready) && !state.ability &&
    !abilityUsed(state.abilities, kind, state.active) && (kind !== 'sweep' || state.found === 0));
  const hint = active ? state.found + '/10 مكتشفة • ' + state.misses + ' محاولات خاطئة' : ready ? 'راجع السؤال ثم ابدأ الجولة.' : roundEnd ? 'اختر السؤال التالي أو أنهِ المباراة.' : '';
  return <main className="judge">
    <header className="site-header"><Brand /><Status live={online}>{online ? 'الحكم متصل' : 'غير متصل'}</Status></header>
    {(!token || revoked) ? <PairPhone id={id} onPair={setToken} revoked={revoked} /> : <>
      {error && <Message>{error}</Message>}
      {!state && !error && <Spinner label="جارٍ الاتصال بالمباراة…" />}
      {state && !online && !error && <Message tone="warning">انقطع اتصال الهاتف. جارٍ إعادة الاتصال…</Message>}
      {state?.phase === 'setup' && <div className="judge-stack"><Setup initial={state.settings} online={allowed}
        issue={feedback?.tone === 'error' ? feedback.text : undefined}
        submit={settings => void execute([{ type: 'configure', settings }, { type: 'begin' }])} /></div>}
      {state && (ready || active || roundEnd) && <>
        <div className="judge-stack">
          <section className="judge-card judge-round" aria-label="السؤال">
            <div className="question-meta">
              <span className="pill">الجولة {state.round} من {state.total}</span>
              {question && <span className="pill gold">{question.category}</span>}
              {question && <span className="pill">{kindLabels[question.kind]}</span>}
              {state.golden && <span className="pill golden"><Icon name="star" size={12} />ذهبية ×2</span>}
            </div>
            <h1>{question?.text}</h1>
            {question?.criterion && <p className="criterion"><b>معيار الترتيب:</b> {question.criterion}</p>}
            {(ready || (roundEnd && moreRounds)) && token && <QuestionPicker id={id} token={token}
              version={state.round * 1000 + state.completed} selected={pick} setSelected={setPick} />}
          </section>
          <section className="judge-card private-board" aria-labelledby="answers-title">
            <div className="panel-heading"><h2 id="answers-title">{active ? 'اضغط الإجابة الصحيحة' : ready ? 'الإجابات بعد بدء الجولة' : 'نتيجة الجولة'}</h2>
              <span className="count-badge"><bdi>{state.found} / 10</bdi></span></div>
            <div className="judge-answers">
              {question?.answers.map(answer => {
                const owner = state.slots.find(entry => entry.id === answer.id)?.owner;
                const marked = owner !== undefined;
                const points = answer.points * (state.golden ? 2 : 1);
                const detail = marked ? '✓ ' + state.teams[owner]?.name : [answer.aliases.join(' / '), answer.note].filter(Boolean).join(' · ');
                return <button className={'judge-answer' + (marked ? ' marked team-' + owner : '')}
                  key={answer.id} disabled={!active || !allowed || marked}
                  onClick={() => run({ type: 'correct', answerId: answer.id }, 'كُشفت «' + answer.text + '» +' + points + ' لـ ' + turn)}>
                  <span className="ja-top"><b className="rank">{answer.rank}</b><strong>{answer.text}</strong></span>
                  <span className="ja-bottom"><small>{detail}</small><b className="answer-points">{points}</b></span>
                </button>;
              })}
            </div>
            {question && (question.reason || question.sources.length > 0) && <details className="source">
              <summary><Icon name="chevron" size={16} />سبب الترتيب والمصادر</summary>
              {question.reason && <p>{question.reason}</p>}
              {question.sources.map((source, index) => <p key={index}>{source.url
                ? <a href={source.url} target="_blank" rel="noreferrer">{source.title || source.url}</a> : source.title}</p>)}
            </details>}
          </section>
          <section className="judge-card" aria-labelledby="abilities-title">
            <h2 id="abilities-title">ميزات {turn} <small>كل فريق يستخدم كل ميزة مرة واحدة في المباراة</small></h2>
            <div className="ability-grid">
              {abilityKinds.map(kind => {
                const used = abilityUsed(state.abilities, kind, state.active);
                const live = state.ability?.kind === kind;
                return <button key={kind} className={'ability-button' + (live ? ' live' : used ? ' used' : '')}
                  disabled={!allowed || !abilityAllowed(kind)} onClick={() => setConfirm({
                    title: 'تفعيل «' + abilityInfo[kind].label + '» لـ ' + turn, label: 'تفعيل', danger: false,
                    description: abilityInfo[kind].rule + ' بعد التفعيل لا يستطيع ' + turn + ' استخدامها مرة أخرى في هذه المباراة.',
                    action: { type: 'ability', ability: kind }
                  })}>
                  <Icon name="bolt" size={18} />
                  <strong>{abilityInfo[kind].label}</strong>
                  <small>{live ? 'نشطة ' + state.ability!.count + '/' + state.ability!.limit + (state.ability!.team !== state.active ? ' — ' + state.teams[state.ability!.team]?.name : '')
                    : used ? 'استخدمها ' + turn : state.ability ? 'ميزة أخرى نشطة' : kind === 'sweep' && state.found > 0 ? 'قبل كشف أي إجابة' : 'متاحة'}</small>
                </button>;
              })}
            </div>
          </section>
          <section className="judge-card" aria-labelledby="teams-title">
            <h2 id="teams-title">الفرق {(active || ready) && <small>اضغط فريقًا لتحويل الدور إليه</small>}</h2>
            <Scoreboard state={state} variant="compact" onPick={(active || ready) && allowed
              ? team => run({ type: 'switch', team }, 'انتقل الدور إلى ' + state.teams[team].name) : undefined} />
          </section>
          <section className="judge-card management" aria-labelledby="manage-title">
            <h2 id="manage-title">إدارة الجولة والمباراة</h2>
            <div className="actions">
              {active && state.timer && <button className="button subtle" disabled={!allowed} onClick={() => run({ type: 'restartTimer' }, 'أُعيد تشغيل المؤقت.')}><Icon name="refresh" size={18} />إعادة المؤقت</button>}
              {active && <button className="button subtle" disabled={!allowed} onClick={() => setConfirm(endPrompt)}><Icon name="flag" size={18} />إنهاء الجولة</button>}
              {(active || roundEnd) && <button className="button subtle" disabled={!allowed} onClick={() => setConfirm({
                title: 'إعادة الجولة', description: 'ستُحذف نقاط هذه الجولة وتُخفى إجاباتها، وتعود الميزات المستخدمة فيها.', action: { type: 'restartRound' }
              })}><Icon name="undo" size={18} />إعادة الجولة</button>}
              <button className="button subtle" disabled={!allowed} onClick={() => run({ type: 'sound', enabled: !state.sound })}>
                <Icon name={state.sound ? 'mute' : 'volume'} size={18} />{state.sound ? 'كتم المؤثرات' : 'تشغيل المؤثرات'}</button>
              <button className="button danger-outline" disabled={!allowed} onClick={() => setConfirm(finishPrompt)}><Icon name="trophy" size={18} />إنهاء المباراة</button>
            </div>
          </section>
        </div>
        <div className="judge-dock" role="region" aria-label="التحكم السريع">
          <div className="dock-inner">
            <div className="dock-status">
              <span className={'dock-turn team-' + state.active}>
                {roundEnd ? <><Icon name="flag" size={16} /><span>انتهت الجولة</span><b className="num">{state.found}/10</b></>
                  : <><span className="team-dot" aria-hidden="true" /><span>{ready ? 'يبدأ' : 'الدور'}</span><b>{turn}</b></>}
              </span>
              {state.ability && <span className="dock-ability" role="status" title={abilityInfo[state.ability.kind].label}
                aria-label={abilityInfo[state.ability.kind].label + ' ' + state.ability.count + ' من ' + state.ability.limit}>
                <Icon name="bolt" size={14} /><bdi>{state.ability.count}/{state.ability.limit}</bdi></span>}
              {active && state.timer && <Clock timer={state.timer} offset={offset} />}
            </div>
            <p className={'dock-feedback' + (feedback ? ' ' + feedback.tone : '')} aria-live="polite">
              {feedback && <Icon name={feedback.tone === 'success' ? 'check' : 'alert'} size={16} />}
              <span>{feedback?.text ?? hint}</span>
            </p>
            <div className="verdicts">
              {ready && <button className="button primary grow" disabled={!allowed} onClick={() => void execute(pick
                ? [{ type: 'choose', questionId: pick }, { type: 'start' }] : [{ type: 'start' }])}><Icon name="play" />بدء الجولة</button>}
              {active && <button className="button danger grow" disabled={!allowed} onClick={() => run({ type: 'wrong' }, 'إجابة خاطئة. انتقل الدور.')}><Icon name="x" />غلط</button>}
              {active && state.timer && <button className="button subtle square" disabled={!allowed}
                onClick={() => run({ type: state.timer?.endsAt == null ? 'resume' : 'pause' })}>
                <Icon name={state.timer.endsAt == null ? 'play' : 'pause'} />{state.timer.endsAt == null ? 'تشغيل' : 'إيقاف'}</button>}
              {roundEnd && moreRounds && <button className="button primary grow" disabled={!allowed} onClick={() => run({ type: 'next', questionId: pick || undefined })}>
                السؤال التالي<Icon name="forward" /></button>}
              {roundEnd && !moreRounds && <button className="button primary grow" disabled={!allowed} onClick={() => run({ type: 'finish' })}><Icon name="trophy" />عرض النتيجة النهائية</button>}
              <button className="button subtle square" disabled={!allowed || !state.canUndo} onClick={() => run({ type: 'undo' }, 'تم التراجع عن آخر حركة.')}>
                <Icon name="undo" />تراجع</button>
            </div>
          </div>
        </div>
      </>}
      {state?.phase === 'final' && <div className="judge-stack"><section className="judge-card judge-final">
        <span className="final-trophy" aria-hidden="true"><Icon name="trophy" /></span>
        <p className="eyebrow">النتيجة النهائية</p>
        <h1>{state.winner === 'tie' ? 'تعادل في الصدارة!' : 'الفائز: ' + state.teams[state.winner ?? 0]?.name}</h1>
        <Scoreboard state={state} variant="final" />
        <p className="muted">الجولات المكتملة: {state.completed} من {state.total}</p>
        {feedback?.tone === 'error' && <Message>{feedback.text}</Message>}
        <div className="actions">
          <button className="button primary" disabled={!allowed} onClick={() => setConfirm({
            title: 'بدء مباراة جديدة', description: 'تُحفظ هذه المباراة في الأرشيف، وتبدأ مباراة جديدة بالفرق نفسها مع بقاء الهاتف مقترنًا.',
            action: { type: 'newGame' }, label: 'مباراة جديدة', danger: false
          })}><Icon name="plus" />مباراة جديدة</button>
          <button className="button subtle" disabled={!allowed || !state.canUndo} onClick={() => run({ type: 'undo' })}><Icon name="undo" />التراجع عن الإنهاء</button>
        </div>
      </section></div>}
      {confirm && <Confirm title={confirm.title} label={confirm.label} danger={confirm.danger ?? true}
        onCancel={() => setConfirm(undefined)} onConfirm={() => run(confirm.action)}>{confirm.description}</Confirm>}
    </>}
  </main>;
}
