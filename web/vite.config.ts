import { defineConfig } from 'vite';

// GitHub Pages serves the site from /<repo-name>/.
export default defineConfig({
  base: '/Ip-tv-Collection/',
  build: {
    target: 'es2022',
    cssCodeSplit: false,
    reportCompressedSize: true,
  },
});
