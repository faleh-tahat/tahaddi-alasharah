import { lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/cairo';
import { Landing } from './Landing';
import { Display } from './Display';
import { Judge } from './Judge';
import './style.css';

// The admin panel is only loaded on the laptop when opened, keeping the display and judge screens light.
const Admin = lazy(() => import('./Admin'));
const [, view, id] = location.pathname.split('/');
createRoot(document.getElementById('root')!).render(
  view === 'display' && id ? <Display id={id} />
    : view === 'judge' && id ? <Judge id={id} />
    : view === 'admin' ? <Suspense fallback={<p className="loading">جارٍ التحميل…</p>}><Admin /></Suspense>
    : <Landing />
);
