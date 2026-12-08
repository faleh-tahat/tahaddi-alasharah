import { defineConfig } from '@playwright/test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Each run uses a fresh temporary database so test questions never touch data/game.sqlite.
const database = join(tmpdir(), 'tahaddi-e2e-' + Date.now() + '.sqlite');

export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.ts',
  use: { baseURL: 'http://localhost:4173', browserName: 'chromium' },
  webServer: {
    command: 'npm run start',
    url: 'http://localhost:4173',
    env: { PORT: '4173', HOST: '0.0.0.0', DB_PATH: database }
  }
});
