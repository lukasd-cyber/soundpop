import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
const build = new Date().toISOString();
export default defineConfig({
  base: './', define: { __BUILD__: JSON.stringify(build) }, worker: { format: 'es' },
  plugins: [react(), { name: 'version', generateBundle() { this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ build }) }); } }],
  build: { target: 'es2022', chunkSizeWarningLimit: 900, assetsInlineLimit: 0 },
});
