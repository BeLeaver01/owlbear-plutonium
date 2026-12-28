import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import fs from 'node:fs';
import path from 'node:path';

function normalizeBase(raw?: string): string {
  if (!raw || raw === '/') return '/';
  const withStart = raw.startsWith('/') ? raw : `/${raw}`;
  return withStart.endsWith('/') ? withStart : `${withStart}/`;
}

export default defineConfig(() => {
  const base = normalizeBase(process.env.VITE_BASE_PATH);

  return {
    base,
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'rewrite-manifest-base-path',
        apply: 'build',
        closeBundle() {
          const distManifest = path.resolve(__dirname, 'dist/manifest.json');
          if (!fs.existsSync(distManifest)) return;
          const raw = fs.readFileSync(distManifest, 'utf-8');
          const parsed = JSON.parse(raw);
          const prefix = base === '/' ? '' : base.slice(0, -1);
          parsed.icon = `${prefix}/icon.svg`;
          parsed.background_url = `${prefix}/#/background`;
          if (parsed.action) {
            parsed.action.icon = `${prefix}/icon.svg`;
            parsed.action.popover = `${prefix}/#/popover`;
          }
          fs.writeFileSync(distManifest, JSON.stringify(parsed, null, 2));
        },
      },
    ],
    server: {
      port: 5173,
      cors: true,
      headers: {
        'Access-Control-Allow-Origin': '*',
      },
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks: {
            'vendor-react': ['react', 'react-dom', 'zustand'],
            'vendor-dexie': ['dexie'],
            'vendor-obr': ['@owlbear-rodeo/sdk'],
            'vendor-icons': ['lucide-react'],
          },
        },
      },
    },
    test: {
      environment: 'jsdom',
      globals: true,
      setupFiles: ['./src/test/setup.ts'],
    },
  };
});
