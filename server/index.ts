import { existsSync } from 'node:fs';
import { createApp, detectLanHost } from './app';

if (existsSync('.env')) process.loadEnvFile('.env');
const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? '0.0.0.0';
const publicUrl = process.env.PUBLIC_URL;
if (publicUrl) {
  const url = new URL(publicUrl);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      url.pathname !== '/' || url.search || url.hash) throw new Error('PUBLIC_URL must be an HTTP(S) origin.');
}
const app = createApp({
  database: process.env.DB_PATH ?? 'data/game.sqlite', lanHost: process.env.LAN_HOST, publicUrl, serveClient: true
});
app.http.listen(port, host, () => {
  const lan = process.env.LAN_HOST ?? detectLanHost();
  console.log('');
  console.log('  تحدّي العشرة | Top 10 Challenge');
  console.log('  شاشة العرض ولوحة الإدارة (على هذا الجهاز):  http://localhost:' + port);
  console.log('  عنوان الهاتف في رمز QR:                    ' + (lan ? 'http://' + lan + ':' + port : 'غير متاح — اضبط LAN_HOST في ملف .env'));
  console.log('  أغلق هذه النافذة لإيقاف اللعبة.');
  console.log('');
});
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => void app.close().then(() => process.exit(0)));
