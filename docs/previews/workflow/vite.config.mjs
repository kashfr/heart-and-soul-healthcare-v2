import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
const local = (name) => fileURLToPath(new URL(name, import.meta.url));
export default defineConfig({
  root: local('./'),
  publicDir: false,
  envDir: false,
  plugins: [{
    name: 'preview-healthcare-plan-checklist',
    enforce: 'pre',
    resolveId(id) {
      if(id === './HealthcarePlansPanel') return local('./healthcare-panel.jsx');
    },
  }],
  cacheDir: local('../../../node_modules/.cache/hshc-preview/vite'),
  resolve: { alias: [
    ...['mar', 'careTasks', 'authedFetch'].map(name => ({ find: '@/lib/' + name, replacement: local('./sample-services.js') })),
    { find: '@', replacement: local('../../../src') },
  ] },
  build: { outDir: local('../../../node_modules/.cache/hshc-preview/dist'), emptyOutDir: true },
  preview: { host: '127.0.0.1', port: 4877, strictPort: true },
});
