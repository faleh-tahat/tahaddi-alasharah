import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { kindLabels } from '../shared/game';
import { AbilityBanner, AbilityChips, Brand, Clock, Confirm, Message, Scoreboard, Spinner, Status } from './components';
import { api, apiPath, hostKey, useSession } from './connection';
import { Icon } from './icons';
import { useStageSound } from './sound';

type Invite = { invite: string | null; expires: number; publicUrl?: string; lanHost?: string };
function Pairing({ id, token, show }: { id: string; token: string; show: boolean }) {
  const [invite, setInvite] = useState<Invite>();
  const [png, setPng] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const endpoint = apiPath(id);
  useEffect(() => {
    let active = true;
    api<Invite>(endpoint + '/invite', 'GET', undefined, token).then(result => {
      if (active) setInvite(result);
    }).catch(issue => { if (active) setError(issue.message); });
    return () => { active = false; };
  }, [endpoint, token, show]);
  // The phone needs the laptop's LAN address, never localhost.
  const local = /^(localhost|127\.|0\.0\.0\.0$|\[::1\]$)/i.test(location.hostname);
  const base = invite?.publicUrl || (local
    ? invite?.lanHost && location.protocol + '//' + invite.lanHost + (location.port ? ':' + location.port : '')
    : location.origin);
  const url = base && invite?.invite ? new URL('/judge/' + id + '#invite=' + invite.invite, base).href : '';
  useEffect(() => {
    let active = true;
    if (!url) return;
    QRCode.toDataURL(url, { width: 360, margin: 2, errorCorrectionLevel: 'M', color: { dark: '#0b1530', light: '#ffffff' } })
      .then(image => { if (active) setPng(image); })
      .catch(() => { if (active) setError('تعذّر إنشاء رمز QR.'); });
    return () => { active = false; };
  }, [url]);
  async function change(reissue = false) {
    setConfirm(false);
    setBusy(true);
    setError('');
    try {
      if (reissue) {
        const result = await api<Invite>(endpoint + '/invite', 'POST', undefined, token);
        setPng('');
        setPin('');
        setInvite(result);
      } else if (pin) {
        setPin('');
      } else {
        const result = await api<{ pin: string }>(endpoint + '/pin', 'GET', undefined, token);
        setPin(result.pin);
      }
    } catch (issue) { setError((issue as Error).message); }
    finally { setBusy(false); }
  }
  return <div className="pair-box">
    {url && png && <img className="qr" src={png} width="260" height="260" alt="رمز QR لفتح لوحة الحكم" />}
    {invite?.invite && !png && !error && url && <div className="skeleton" style={{ width: 260, height: 260 }} />}
    {url && <a className="link-button" href={url} target="_blank" rel="noreferrer"><Icon name="link" size={16} />فتح رابط الحكم</a>}
    {invite?.invite && !url && <Message>تعذّر تحديد عنوان الشبكة. اضبط LAN_HOST أو افتح العرض من عنوان الجهاز على الشبكة.</Message>}
    {invite?.invite && <button className="button subtle wide" disabled={busy} onClick={() => void change()}>
      <Icon name={pin ? 'eye' : 'lock'} size={18} />{pin ? 'إخفاء الرمز الخاص' : 'إظهار الرمز الخاص للمضيف'}</button>}
    {pin && invite?.invite && <div className="pin"><b dir="ltr">{pin}</b><span>شارك الرمز مع الحكم وحده، ثم أخفِه.</span></div>}
    <button className="link-button" disabled={busy || !invite} onClick={() => invite?.invite ? void change(true) : setConfirm(true)}>
      <Icon name="refresh" size={16} />{invite?.invite ? 'تجديد رمز الاقتران' : 'إلغاء وصول الهاتف وإعادة الاقتران'}
    </button>
    {error && <Message>{error}</Message>}
    {confirm && <Confirm title="إلغاء وصول هاتف الحكم" onCancel={() => setConfirm(false)} onConfirm={() => void change(true)}>
      سيتوقف الهاتف المرتبط عن التحكم في هذه المباراة، ويظهر رمز اقتران جديد.
    </Confirm>}
  </div>;
}

export function Display({ id }: { id: string }) {
  const { state, online, error, offset } = useSession(id);
  const hostToken = localStorage.getItem(hostKey(id));
  const [access, setAccess] = useState(false);
  const [displayError, setDisplayError] = useState('');
  const [flashDone, setFlashDone] = useState<number>();
  const sound = useStageSound(state);
  const effect = state?.effect;
  const flash = state && effect && (effect.kind === 'wrong' || effect.kind === 'timeout') && state.now - effect.at < 1500 ? effect.version : undefined;
  useEffect(() => {
    if (flash === undefined) return;
    const timer = setTimeout(() => setFlashDone(flash), 950);
    return () => clearTimeout(timer);
  }, [flash]);
  async function fullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch { setDisplayError('ملء الشاشة غير متاح على هذا الجهاز.'); }
  }
  const onBoard = state?.phase === 'active' || state?.phase === 'roundEnd';
  const judgeOnline = state?.connected;
  const starter = state ? state.teams[state.active] : undefined;
  return <main className="display">
    <header className="site-header">
      <Brand />
      <div className="header-tools">
        {state && <span className="pill">مباراة <bdi>#{state.number}</bdi></span>}
        <Status live={online && judgeOnline}>{!online ? 'الاتصال بالخادم' : judgeOnline ? 'الحكم متصل' : 'في انتظار اتصال الحكم'}</Status>
        {hostToken && state && state.phase !== 'waiting' && <button className="icon-button" aria-label="إدارة اقتران الحكم" title="إدارة اقتران الحكم"
          aria-expanded={access} onClick={() => setAccess(!access)}><Icon name="qr" /></button>}
        <button className="icon-button" aria-label={sound.unlocked ? 'كتم صوت العرض' : 'تفعيل صوت العرض'} title={sound.unlocked ? 'كتم صوت العرض' : 'تفعيل صوت العرض'}
          aria-pressed={sound.unlocked} onClick={() => void sound.toggle()}><Icon name={sound.unlocked ? 'volume' : 'mute'} /></button>
        <button className="icon-button" aria-label="ملء الشاشة" title="ملء الشاشة" onClick={() => void fullscreen()}><Icon name="expand" /></button>
      </div>
    </header>
    {(error || displayError || (!online && state)) && <Message>{error || displayError || 'انقطع اتصال العرض. جارٍ إعادة الاتصال…'}</Message>}
    {access && hostToken && state?.phase !== 'waiting' && <aside className="access-panel" aria-label="إدارة الاقتران">
      <div className="panel-heading"><h2>اقتران الحكم</h2>
        <button className="icon-button ghost sm" aria-label="إغلاق" onClick={() => setAccess(false)}><Icon name="x" size={18} /></button></div>
      <Pairing id={id} token={hostToken} show={Boolean(judgeOnline)} />
    </aside>}

    {state?.phase === 'waiting' && <section className="pairing">
      <div>
        <p className="eyebrow">مباراة جديدة</p>
        <h1>اربط هاتف الحكم</h1>
        <p className="lead">يدير الحكم اللعبة من هاتفه. الهاتف والجهاز يجب أن يكونا على شبكة Wi‑Fi نفسها.</p>
        <ol className="steps">
          <li><div><b>امسح رمز QR</b><span>بكاميرا هاتف الحكم.</span></div></li>
          <li><div><b>أدخل الرمز الخاص</b><span>{hostToken ? 'اضغط «إظهار الرمز الخاص للمضيف» عندما لا يراه الجمهور.' : 'الرمز متاح على شاشة المضيف.'}</span></div></li>
          <li><div><b>جهّز المباراة</b><span>يختار الحكم الفرق والجولات من هاتفه.</span></div></li>
        </ol>
      </div>
      {hostToken ? <Pairing id={id} token={hostToken} show /> : <Message tone="info">رمز الاقتران متاح على شاشة المضيف.</Message>}
    </section>}

    {state?.phase === 'setup' && <section className="scene">
      <span className="waiting-dots" aria-hidden="true"><i /><i /><i /></span>
      <h1>الحكم يجهّز المباراة</h1>
      <p className="lead">ستظهر الفرق والجولة الأولى بعد اختيار الإعدادات.</p>
    </section>}

    {state?.phase === 'ready' && <section className="scene">
      <p className="eyebrow">الجولة {state.round} من {state.total}</p>
      {state.golden && <span className="pill golden"><Icon name="star" size={14} />الجولة الذهبية — النقاط ×2</span>}
      <h1>استعدّوا للجولة</h1>
      {starter && <span className={'starter team-' + state.active}><span className="team-dot" aria-hidden="true" />يبدأ <b>{starter.name}</b></span>}
      <p className="lead">تظهر لوحة الإجابات عندما يبدأ الحكم الجولة.</p>
      <AbilityBanner state={state} />
      <Scoreboard state={state} variant="compact" />
    </section>}

    {state && onBoard && state.question && <section className="stage">
      <div className="stage-grid">
        <aside className="stage-side" aria-label="الفرق">
          <AbilityBanner state={state} />
          <Scoreboard state={state} />
        </aside>
        <div className="question-header">
          <div className="question-meta">
            <span className="pill">الجولة {state.round} من {state.total}</span>
            <span className="pill gold">{state.question.category}</span>
            <span className="pill">{kindLabels[state.question.kind]}</span>
            {state.golden && <span className="pill golden"><Icon name="star" size={14} />الجولة الذهبية ×2</span>}
            {state.phase === 'roundEnd' && <span className="pill"><Icon name="flag" size={14} />انتهت الجولة</span>}
          </div>
          <h1>{state.question.text}</h1>
        </div>
        <div className="board" aria-label="لوحة الإجابات">
          {state.slots.map(slot => {
            const fresh = effect?.kind === 'correct' && effect.rank === slot.rank && state.now - effect.at < 1800;
            return <div className={'answer-row' + (slot.text ? ' revealed' : '') + (slot.owner === undefined ? '' : ' owned team-' + slot.owner) + (fresh ? ' fresh' : '')}
              key={state.round + ':' + slot.id} aria-label={'المركز ' + slot.rank + '، ' + (slot.text ?? 'إجابة مخفية')}>
              <b className="rank">{slot.rank}</b>
              <span className="answer-text">{slot.text ?? <span className="answer-mask" aria-hidden="true" />}
                {slot.owner !== undefined && <small className="answer-owner">{state.teams[slot.owner]?.name}</small>}
              </span>
              <b className="answer-points">{slot.points}</b>
            </div>;
          })}
        </div>
      </div>
      <footer className="stage-footer">
        <div className="progress"><span><bdi>{state.found} / 10</bdi> إجابات مكتشفة</span>
          <span className="meter" role="progressbar" aria-valuemin={0} aria-valuemax={10} aria-valuenow={state.found}><i style={{ width: state.found * 10 + '%' }} /></span></div>
        {state.phase === 'active' && <span className={'turn-now team-' + state.active}><span className="team-dot" aria-hidden="true" />الدور: <b>{state.teams[state.active]?.name}</b></span>}
        {state.phase === 'active' && <AbilityChips state={state} />}
        {state.phase === 'active' && state.timer && <Clock timer={state.timer} offset={offset} />}
      </footer>
      {flash !== undefined && flash !== flashDone && <div className="wrong-flash" key={flash} aria-live="assertive">
        <b aria-hidden="true"><Icon name={effect?.kind === 'timeout' ? 'clock' : 'x'} /></b>
        <strong>{effect?.kind === 'timeout' ? 'انتهى الوقت' : 'إجابة خاطئة'}</strong>
        <span>الدور الآن لـ {state.teams[state.active]?.name}</span>
      </div>}
    </section>}

    {state?.phase === 'final' && <section className="scene final">
      <span className="final-trophy" aria-hidden="true"><Icon name="trophy" /></span>
      <p className="eyebrow">النتيجة النهائية</p>
      <h1>{state.winner === 'tie' ? 'تعادل في الصدارة!' : 'الفائز: ' + state.teams[state.winner ?? 0]?.name}</h1>
      <Scoreboard state={state} variant="final" />
      <p className="final-meta">الجولات المكتملة: {state.completed} من {state.total} • يمكن للحكم بدء مباراة جديدة من هاتفه.</p>
    </section>}
    {!state && !error && <Spinner label="جارٍ تحميل المباراة…" />}
  </main>;
}
