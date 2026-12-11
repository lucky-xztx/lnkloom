import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  build: {
    rollupOptions: {
      output: {
        onlyExplicitManualChunks: true,
        manualChunks(id) {
          if (!id.includes('/node_modules/')) return;
          if (/\/(?:@tiptap\/|prosemirror-[^/]+\/)/.test(id)) return 'vendor-tiptap';
          if (/\/(react|react-dom|scheduler)\//.test(id)) return 'vendor-react';
          if (/\/(marked|turndown)\//.test(id)) return 'vendor-markdown';
          if (/\/(lowlight|highlight\.js)\//.test(id)) return 'vendor-highlight';
          if (id.includes('/lucide-react/')) return 'vendor-icons';
        },
      },
    },
  },
  test: { environment: 'jsdom' },
});
