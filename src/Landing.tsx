import { useEffect, useState } from 'react';
import { noQuestionsMessage, type Meta } from '../shared/game';
import { Brand, formatDate, Message } from './components';
import { api, displayPath, hostKey } from './connection';
import { Icon } from './icons';

type OpenMatch = { id: string; number: number; status: string; phase: string; updatedAt: number; teams: { name: string; score: number }[]; rounds: number };

/** Opens a match on this laptop as host, minting a host token if this browser does not have one. */
export async function openAsHost(id: string) {
  if (!localStorage.getItem(hostKey(id))) {
    const { hostToken } = await api<{ hostToken: string }>('/api/admin/matches/' + id + '/host', 'POST');
    localStorage.setItem(hostKey(id), hostToken);
  }
  localStorage.setItem('tahaddi.recent', id);
  location.assign(displayPath(id));
}

export function Landing() {
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState('');
  const [meta, setMeta] = useState<Meta>();
  const [open, setOpen] = useState<OpenMatch[]>([]);
  const [host, setHost] = useState(false);
  useEffect(() => {
    api<Meta>('/api/meta').then(setMeta).catch(issue => setError(issue.message));
    api<OpenMatch[]>('/api/admin/matches').then(list => {
      setHost(true);
      setOpen(list.filter(match => match.status === 'open' && match.phase !== 'waiting').slice(0, 4));
    }).catch(() => setHost(false));
  }, []);
  async function create() {
    setBusy('new');
    setError('');
    try {
      const { id, hostToken } = await api<{ id: string; hostToken: string }>('/api/matches', 'POST');
      localStorage.setItem(hostKey(id), hostToken);
      localStorage.setItem('tahaddi.recent', id);
      location.assign(displayPath(id));
    } catch (issue) {
      setError((issue as Error).message);
      setBusy(undefined);
    }
  }
  async function resume(id: string) {
    setBusy(id);
    try { await openAsHost(id); } catch (issue) { setError((issue as Error).message); setBusy(undefined); }
  }
  const empty = meta?.total === 0;
  return <main className="landing">
    <header className="site-header"><Brand />
      {host && <a className="button ghost" href="/admin"><Icon name="sliders" size={18} />لوحة الإدارة</a>}
    </header>
    <section className="hero">
      <div className="hero-copy">
        <p className="eyebrow">مسابقة معلومات عامة مباشرة</p>
        <h1>تحدّي <span>العشرة</span><small>كل إجابة تصنع الفارق.</small></h1>
        <p className="lead">اكشفوا الإجابات، اجمعوا النقاط، وتنافسوا جولةً بعد جولة. شاشة واحدة للجميع، وتحكّم سهل من الهاتف.</p>
        <ul className="hero-highlights" aria-label="مميزات اللعبة">
          <li><span className="highlight-icon"><Icon name="users" size={18} /></span><span><b>2–8 فرق</b><small>العبوا كفريق</small></span></li>
          <li><span className="highlight-icon"><Icon name="list" size={18} /></span><span><b>10 إجابات</b><small>في كل سؤال</small></span></li>
          <li><span className="highlight-icon"><Icon name="phone" size={18} /></span><span><b>حكم من الهاتف</b><small>إدارة بلا تعقيد</small></span></li>
        </ul>
        <div className="hero-footnote"><span className="live-mark" />تجربة جماعية على التلفزيون أو البروجيكتور</div>
      </div>
      <aside className="start-card" aria-labelledby="start-title">
        <div className="start-card-head">
          <div><p className="start-kicker">جاهزون للتحدّي؟</p><h2 id="start-title">ابدأ المباراة</h2><p>جهّز الشاشة، واربط هاتف الحكم، ثم انطلق.</p></div>
          <span className="start-emblem" aria-hidden="true"><Icon name="play" size={25} /></span>
        </div>
        {meta && <div className="bank-status">
          <Icon name="database" size={22} />
          <div><b className="num">{meta.available}</b><span>سؤال متاح للعب</span></div>
          <span className="bank-categories">{meta.categories.length} فئات</span>
          {host && <a className="link-button" href="/admin">إدارة الأسئلة</a>}
        </div>}
        {empty && <Message tone="warning">{noQuestionsMessage}</Message>}
        <button className="button primary lg wide start-button" onClick={() => void create()} disabled={Boolean(busy)}>
          {busy === 'new' ? <><span className="spinner" aria-hidden="true" />جارٍ إنشاء المباراة…</> : <><Icon name="plus" />مباراة جديدة</>}
        </button>
        <div className="start-steps" aria-label="خطوات اللعب">
          <span><b>١</b> افتح شاشة العرض</span><i aria-hidden="true" />
          <span><b>٢</b> امسح رمز الحكم</span><i aria-hidden="true" />
          <span><b>٣</b> ابدأ الجولة</span>
        </div>
        {error && <Message>{error}</Message>}
        {open.length > 0 && <div className="resume">
          <div className="resume-heading"><h3>تابع من حيث توقفت</h3><span>{open.length} مباريات</span></div>
          <ul>{open.map(match => <li key={match.id}>
            <span className="resume-copy"><b>مباراة #{match.number}</b>
              <span>{match.teams.map(team => team.name + ' ' + team.score).join(' • ')}</span>
              <small>{formatDate(match.updatedAt)}</small></span>
            <button className="button subtle sm" disabled={Boolean(busy)} onClick={() => void resume(match.id)}>
              {busy === match.id ? <span className="spinner" aria-hidden="true" /> : <Icon name="play" size={14} />}استكمال</button>
          </li>)}</ul>
        </div>}
      </aside>
    </section>
  </main>;
}
