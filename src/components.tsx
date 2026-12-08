import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { abilityInfo, abilityKinds, abilityUsed, type PublicState, type Timer } from '../shared/game';
import { Icon, type IconName } from './icons';

export function Brand() {
  return <a className="brand" href="/" aria-label="تحدّي العشرة، الصفحة الرئيسية">
    <span className="brand-icon" dir="ltr">10</span><span className="brand-name">تحدّي <b>العشرة</b></span>
  </a>;
}
export function Status({ children, live = false }: { children: ReactNode; live?: boolean }) {
  return <span className={'status' + (live ? ' is-live' : '')} role="status"><i aria-hidden="true" />{children}</span>;
}
const recent = (state: PublicState, window = 1600) => Boolean(state.effect && state.now - state.effect.at < window);

/** Team scores. `stage` is the TV column, `compact` the judge/lobby grid, `final` the ranked result. */
export function Scoreboard({ state, variant = 'stage', onPick }: {
  state: PublicState; variant?: 'stage' | 'compact' | 'final'; onPick?: (team: number) => void;
}) {
  const showTurn = state.phase === 'active' || state.phase === 'ready';
  const order = variant === 'final'
    ? state.teams.map((_, team) => team).sort((a, b) => state.teams[a].standing - state.teams[b].standing)
    : state.teams.map((_, team) => team);
  return <ol className={'scores ' + variant + (state.teams.length > 4 ? ' many' : '')} aria-label="نتائج الفرق">
    {order.map(team => {
      const entry = state.teams[team];
      const current = showTurn && state.active === team;
      const gain = state.effect?.kind === 'correct' && state.effect.team === team && recent(state);
      const content = <>
        {variant === 'final' && <b className="standing" dir="ltr">{entry.standing === 1 ? <Icon name="trophy" size={18} /> : entry.standing}</b>}
        <span className="team-dot" aria-hidden="true" />
        <span className="score-name">{entry.name}{current && <small className="turn-label">الدور</small>}
          {variant !== 'final' && <AbilityPips state={state} team={team} />}</span>
        <span className="score-value">
          <bdi key={entry.score} className={gain ? 'score-pop' : ''}>{entry.score}</bdi>
          {gain && <span className="gain" key={state.effect?.version} dir="ltr">+{state.effect?.points}</span>}
        </span>
        {variant === 'stage' && state.phase === 'roundEnd' && <small className="round-points">+{entry.roundPoints} في هذه الجولة</small>}
      </>;
      return <li key={team} className={'score team-' + team + (onPick ? ' pickable' : '') + (current ? ' current' : '') + (variant === 'final' && entry.standing === 1 ? ' leader' : '')}
        aria-current={current ? 'true' : undefined}>
        {onPick ? <button type="button" className="score-button" onClick={() => onPick(team)} disabled={current}
          aria-label={current ? entry.name + '، الدور الحالي' : 'تحويل الدور إلى ' + entry.name}>{content}</button> : content}
      </li>;
    })}
  </ol>;
}
/** Three dots per team: which of its abilities are still available (each team uses each ability once). */
export function AbilityPips({ state, team }: { state: PublicState; team: number }) {
  const left = abilityKinds.filter(kind => !abilityUsed(state.abilities, kind, team));
  const label = left.length ? 'ميزات متبقية: ' + left.map(kind => abilityInfo[kind].label).join('، ') : 'استُخدمت كل الميزات';
  return <span className="ability-pips" role="img" aria-label={label} title={label}>
    {abilityKinds.map(kind => {
      const live = state.ability?.kind === kind && state.ability.team === team;
      return <i key={kind} className={live ? 'live' : abilityUsed(state.abilities, kind, team) ? 'used' : ''} />;
    })}
  </span>;
}
/** The abilities of the team whose turn it is. */
export function AbilityChips({ state }: { state: PublicState }) {
  const team = state.active;
  return <ul className="ability-chips" aria-label={'ميزات ' + (state.teams[team]?.name ?? '')}>
    <li className="ability-chips-label">ميزات {state.teams[team]?.name}:</li>
    {abilityKinds.map(kind => {
      const used = abilityUsed(state.abilities, kind, team);
      const live = state.ability?.kind === kind && state.ability.team === team;
      return <li key={kind} className={'ability-chip' + (live ? ' live' : used ? ' used' : '')}>
        <Icon name="bolt" size={14} /><b>{abilityInfo[kind].label}</b>
        <small>{live ? 'نشطة' : used ? 'استُخدمت' : 'متاحة'}</small>
      </li>;
    })}
  </ul>;
}
export function AbilityBanner({ state, compact = false }: { state: PublicState; compact?: boolean }) {
  const ability = state.ability;
  if (!ability) return null;
  return <div className={'ability-banner team-' + ability.team + (compact ? ' compact' : '')} role="status">
    <span className="ability-icon"><Icon name="bolt" size={compact ? 16 : 22} /></span>
    <span className="ability-copy"><strong>{abilityInfo[ability.kind].label}</strong>
      <span className="ability-team">{state.teams[ability.team]?.name}</span></span>
    <b className="ability-progress" dir="ltr" aria-label={'التقدم ' + ability.count + ' من ' + ability.limit}>{ability.count} / {ability.limit}</b>
  </div>;
}
export function Clock({ timer, offset }: { timer: Timer; offset: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (timer.endsAt === null) return;
    setNow(Date.now());
    const timerId = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timerId);
  }, [timer.endsAt]);
  const left = timer.endsAt === null ? timer.remaining : timer.endsAt - now - offset;
  const seconds = Math.ceil(Math.max(0, left) / 1000);
  const ratio = Math.max(0, Math.min(1, left / timer.duration));
  const paused = timer.endsAt === null;
  return <span className={'clock' + (seconds <= 5 && !paused ? ' hurry' : '') + (paused ? ' paused' : '')}
    dir="ltr" role="timer" aria-label={'الوقت المتبقي ' + seconds + ' ثانية' + (paused ? '، متوقف' : '')}
    style={{ '--ratio': ratio } as React.CSSProperties}>
    <Icon name={paused ? 'pause' : 'clock'} size={16} /><bdi>{seconds}</bdi>
  </span>;
}
const toneIcon: Record<string, IconName> = { error: 'alert', info: 'info', success: 'check', warning: 'alert' };
export function Message({ children, tone = 'error', action }: { children: ReactNode; tone?: 'error' | 'info' | 'success' | 'warning'; action?: ReactNode }) {
  return <div className={'notice ' + tone} role={tone === 'error' ? 'alert' : 'status'}>
    <Icon name={toneIcon[tone]} size={18} /><div className="notice-body">{children}</div>{action}
  </div>;
}
export function Spinner({ label = 'جارٍ التحميل…' }: { label?: string }) {
  return <p className="loading" role="status"><span className="spinner" aria-hidden="true" />{label}</p>;
}
export function EmptyState({ icon, title, children, action }: { icon: IconName; title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="empty-state">
    <span className="empty-icon"><Icon name={icon} size={26} /></span>
    <h3>{title}</h3>{children && <p>{children}</p>}{action}
  </div>;
}

/** Accessible modal on the native <dialog>: focus trap, Escape to close, labelled title, single close control. */
export function Modal({ title, children, footer, onClose, wide = false }: {
  title: ReactNode; children: ReactNode; footer?: ReactNode; onClose: () => void; wide?: boolean;
}) {
  const id = useId();
  // Remember what opened the dialog (captured before it takes focus) and return focus there when it closes.
  const [trigger] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => () => { if (trigger?.isConnected) trigger.focus(); }, [trigger]);
  const cancel = (event: React.SyntheticEvent<HTMLDialogElement>) => { event.preventDefault(); onClose(); };
  return <dialog ref={node => { if (node && !node.open) node.showModal(); }} onCancel={cancel} aria-labelledby={id}
    className={'dialog' + (wide ? ' wide' : '')} onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="dialog-head"><h2 id={id}>{title}</h2>
      <button type="button" className="icon-button ghost" aria-label="إغلاق" onClick={onClose}><Icon name="x" /></button></div>
    <div className="dialog-body">{children}</div>
    {footer && <div className="dialog-foot">{footer}</div>}
  </dialog>;
}
export function Confirm({ title, children, onCancel, onConfirm, label = 'تأكيد', danger = true }: {
  title: string; children: ReactNode; onCancel: () => void; onConfirm: () => void; label?: string; danger?: boolean;
}) {
  return <Modal title={title} onClose={onCancel} footer={<>
    <button className={'button ' + (danger ? 'danger' : 'primary')} onClick={onConfirm}>{label}</button>
    <button autoFocus className="button subtle" onClick={onCancel}>إلغاء</button>
  </>}>{children}</Modal>;
}

/** Number field with large − / + buttons for touch. */
export function Stepper({ label, value, min, max, onChange, suffix, hint }: {
  label: string; value: number; min: number; max: number; onChange: (value: number) => void; suffix?: string; hint?: ReactNode;
}) {
  const id = useId();
  const clamp = (next: number) => Math.min(max, Math.max(min, next));
  return <div className="field">
    <label htmlFor={id}>{label}</label>
    <div className="stepper">
      <button type="button" className="stepper-button" aria-label={'إنقاص ' + label} disabled={value <= min} onClick={() => onChange(clamp(value - 1))}><Icon name="minus" /></button>
      <span className="stepper-value">
        <input id={id} type="number" inputMode="numeric" min={min} max={max} required value={Number.isNaN(value) ? '' : value}
          onChange={event => onChange(event.target.valueAsNumber)} onBlur={() => onChange(clamp(Number.isNaN(value) ? min : value))} />
        {suffix && <small aria-hidden="true">{suffix}</small>}
      </span>
      <button type="button" className="stepper-button" aria-label={'زيادة ' + label} disabled={value >= max} onClick={() => onChange(clamp((Number.isNaN(value) ? min : value) + 1))}><Icon name="plus" /></button>
    </div>
    {hint && <small className="hint">{hint}</small>}
  </div>;
}
export function Switch({ checked, onChange, label, hint, children }: {
  checked: boolean; onChange: (value: boolean) => void; label: string; hint?: string; children?: ReactNode;
}) {
  return <div className="switch-row">
    <label className="switch">
      <span className="switch-copy"><b>{label}</b>{hint && <small>{hint}</small>}</span>
      <input type="checkbox" role="switch" checked={checked} onChange={event => onChange(event.target.checked)} />
      <span className="switch-track" aria-hidden="true"><span /></span>
    </label>
    {checked && children}
  </div>;
}

export type Toast = { id: number; text: string; tone: 'success' | 'error' | 'info' };
/** Feedback that appears where the user is looking (bottom of the viewport), not at the top of a long page. */
export function useToasts() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const next = useRef(0);
  const dismiss = useCallback((id: number) => setToasts(list => list.filter(toast => toast.id !== id)), []);
  const push = useCallback((text: string, tone: Toast['tone'] = 'success') => {
    const id = ++next.current;
    setToasts(list => [...list.slice(-2), { id, text, tone }]);
    if (tone !== 'error') window.setTimeout(() => dismiss(id), 4200);
  }, [dismiss]);
  return { toasts, push, dismiss };
}
export function Toasts({ toasts, dismiss }: { toasts: Toast[]; dismiss: (id: number) => void }) {
  return <div className="toasts" aria-live="polite">
    {toasts.map(toast => <div key={toast.id} className={'toast ' + toast.tone} role={toast.tone === 'error' ? 'alert' : 'status'}>
      <Icon name={toast.tone === 'success' ? 'check' : toast.tone === 'error' ? 'alert' : 'info'} size={18} />
      <span>{toast.text}</span>
      <button type="button" className="icon-button ghost sm" aria-label="إخفاء الرسالة" onClick={() => dismiss(toast.id)}><Icon name="x" size={16} /></button>
    </div>)}
  </div>;
}
export const formatDate = (value: number) => new Date(value).toLocaleString('ar', { dateStyle: 'medium', timeStyle: 'short' });
