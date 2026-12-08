import { useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import type { Action, PublicState, Result } from '../shared/game';

export const hostKey = (id: string) => 'tahaddi.host.' + id;
export const judgeKey = (id: string) => 'tahaddi.judge.' + id;
export const displayPath = (id: string) => '/display/' + id;
export const apiPath = (id: string) => '/api/matches/' + id;
export async function api<T>(url: string, method = 'GET', body?: unknown, token?: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      method, headers: {
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(token ? { Authorization: 'Bearer ' + token } : {})
      }, body: body === undefined ? undefined : JSON.stringify(body)
    });
  } catch {
    throw Error('تعذّر الاتصال بالخادم. تأكد أن اللعبة تعمل على جهاز المضيف.');
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Error(data.error || 'تعذّر تنفيذ الطلب.');
  return data;
}
function uuid() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}
/** When the judge starts a new match, both screens follow it and keep their access tokens. */
function follow(from: string, to: string) {
  for (const key of [hostKey, judgeKey]) {
    const value = localStorage.getItem(key(from));
    if (value) localStorage.setItem(key(to), value);
  }
  if (localStorage.getItem('tahaddi.recent') === from) localStorage.setItem('tahaddi.recent', to);
  location.replace(location.pathname.replace(from, to));
}
export function useSession<T extends PublicState>(id: string, token?: string, enabled = true) {
  const [state, setState] = useState<T>();
  const [online, setOnline] = useState(false);
  const [error, setError] = useState('');
  const [revoked, setRevoked] = useState(false);
  const [offset, setOffset] = useState(0);
  const socketRef = useRef<Socket | null>(null);
  const stateRef = useRef<T | undefined>(undefined);
  useEffect(() => {
    if (!enabled) return;
    setRevoked(false);
    const socket = io({ auth: { id, ...(token ? { token } : {}) }, retries: 1, ackTimeout: 3500, timeout: 5000 });
    socketRef.current = socket;
    let retry: number | undefined;
    socket.on('state', (incoming: T) => {
      setOffset(incoming.now - Date.now());
      stateRef.current = incoming;
      setState(incoming);
      setOnline(true);
      setError('');
    });
    socket.on('disconnect', reason => {
      setOnline(false);
      // The server closes sockets after restoring a backup; reconnect to load the restored state.
      if (reason === 'io server disconnect') retry = window.setTimeout(() => socket.connect(), 800);
    });
    socket.on('connect_error', (issue: Error) => {
      setError(socket.active ? 'تعذّر الاتصال. جارٍ إعادة المحاولة…' : issue.message);
      if (!socket.active && token) setRevoked(true);
    });
    socket.on('moved', ({ id: next }: { id: string }) => follow(id, next));
    socket.on('revoked', () => {
      socket.disconnect();
      stateRef.current = undefined;
      setState(undefined);
      setRevoked(true);
      setError('ألغى المضيف صلاحية هذا الجهاز.');
    });
    return () => {
      window.clearTimeout(retry);
      socket.removeAllListeners();
      socket.disconnect();
      socketRef.current = null;
    };
  }, [id, token, enabled]);
  async function send(action: Action) {
    const socket = socketRef.current;
    const current = stateRef.current;
    if (!socket?.connected || !current) throw Error('انتظر عودة الاتصال.');
    let result: Result;
    try {
      result = await socket.emitWithAck('command', { action, version: current.version, id: uuid() });
    } catch {
      throw Error('تعذّر تأكيد الإجراء. راجع الحالة بعد عودة الاتصال.');
    }
    if (!result.ok) throw Error(result.error);
  }
  return { state, online, error, revoked, offset, send };
}
