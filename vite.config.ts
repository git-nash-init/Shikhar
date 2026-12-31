import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

// Relative base so the same build works inside the Android app (file-like
// origin) and under a sub-path on the web demo.
// The owner's own test build (ads removed, everything unlocked). Never set for a release.
const ownerPreview = process.env.VITE_OWNER_PREVIEW === '1';

export default defineConfig({
  base: './',
  // The version shown in the game comes from package.json.
  define: { __APP_VERSION__: JSON.stringify(ownerPreview ? `${version} premium preview` : version) },
  plugins: [
    {
      // Marks a preview build so the Android release build can refuse to package it.
      name: 'owner-preview-marker',
      generateBundle() {
        if (ownerPreview) {
          this.emitFile({ type: 'asset', fileName: 'owner-preview.txt', source: 'Owner preview build. Not for release.\n' });
        }
      },
    },
  ],
  build: {
    target: 'es2020',
    outDir: 'dist',
    chunkSizeWarningLimit: 1500,
  },
  server: { host: '127.0.0.1' },
  test: {
    include: ['tests/**/*.test.ts', 'src/**/*.test.ts'],
    environment: 'node',
  },
});
