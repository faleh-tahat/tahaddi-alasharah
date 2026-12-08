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
      <div>
        <p className="eyebrow">لعبة معلومات عامة جماعية</p>
        <h1>تحدّي <span>العشرة</span></h1>
        <p className="lead">سؤال واحد وعشر إجابات. من فريقين إلى ثمانية فرق، على شاشة واحدة للجمهور، والحكم يدير اللعبة من هاتفه.</p>
        <ol className="steps" aria-label="طريقة اللعب">
          <li><div><b>اعرض المباراة</b><span>افتحها على التلفزيون أو البروجيكتور.</span></div></li>
          <li><div><b>اربط هاتف الحكم</b><span>امسح رمز QR وأدخل الرمز الخاص المكوّن من 8 أرقام.</span></div></li>
          <li><div><b>ابدأ التحدّي</b><span>بعد كل إجابة ينتقل الدور إلى الفريق التالي.</span></div></li>
        </ol>
      </div>
      <aside className="start-card" aria-labelledby="start-title">
        <h2 id="start-title">ابدأ اللعب</h2>
        {meta && <div className="bank-status">
          <Icon name="database" size={22} />
          <div><b className="num">{meta.available}</b><span>سؤال متاح في {meta.categories.length} فئة</span></div>
          {host && <a className="link-button" href="/admin">إدارة الأسئلة</a>}
        </div>}
        {empty && <Message tone="warning">{noQuestionsMessage}</Message>}
        <button className="button primary lg wide" onClick={() => void create()} disabled={Boolean(busy)}>
          {busy === 'new' ? <><span className="spinner" aria-hidden="true" />جارٍ إنشاء المباراة…</> : <><Icon name="plus" />مباراة جديدة</>}
        </button>
        {error && <Message>{error}</Message>}
        {open.length > 0 && <div className="resume">
          <h3>استكمال مباراة متوقفة</h3>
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
