import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), ''), ...process.env };
  return {
    plugins: [react()],
    server: {
      fs: {
        deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/server/**', '**/data/**', '**/scripts/**', '**/tests/**']
      },
      allowedHosts: env.DEV_ALLOWED_HOSTS?.split(',').filter(Boolean),
      proxy: Object.fromEntries(['/api', '/socket.io'].map(path => [
        path, { target: 'http://127.0.0.1:' + (env.PORT || 3000), ws: true, xfwd: true }
      ]))
    }
  };
});
