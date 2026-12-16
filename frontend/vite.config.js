import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Relative paths so the built dist/index.html's <script>/<link> tags resolve
  // correctly when Electron loads it via file:// (an absolute "/assets/..."
  // path there resolves against the filesystem root, not the dist folder —
  // which is why the exe showed a blank window while the browser-served URL
  // worked fine). Safe for the web/XAMPP deployment too; only affects how the
  // production build's own asset URLs are written.
  base: './',
  server: {
    port: 5173,
  },
});
