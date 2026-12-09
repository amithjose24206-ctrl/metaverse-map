import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    port: 5186,
    strictPort: true,
    host: 'localhost',
  },
});
