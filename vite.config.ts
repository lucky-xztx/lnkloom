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
        manualChunks(id) {
          if (!id.includes('/node_modules/')) return;
          if (/\/(react|react-dom|scheduler)\//.test(id)) return 'vendor-react';
          if (/\/(?:@tiptap\/|prosemirror-[^/]+\/)/.test(id)) return 'vendor-tiptap';
          if (/\/(marked|turndown)\//.test(id)) return 'vendor-markdown';
          if (id.includes('/lucide-react/')) return 'vendor-icons';
        },
      },
    },
  },
  test: { environment: 'jsdom' },
});
