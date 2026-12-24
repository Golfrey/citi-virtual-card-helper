import { fileURLToPath, URL } from 'node:url';

import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';
import solidPlugin from 'vite-plugin-solid';
import monkey from 'vite-plugin-monkey';

export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  plugins: [
    tailwindcss(),
    solidPlugin(),
    monkey({
      entry: 'src/index.tsx',
      userscript: {
        name: 'Citi Virtual Card Helper',
        icon: 'https://vitejs.dev/logo.svg',
        namespace: 'https://github.com/Golfrey/citi-virtual-card-helper',
        match: ['https://online.citi.com/*'],
        noframes: true,
        'run-at': 'document-end',
        downloadURL:
          'https://github.com/Golfrey/citi-virtual-card-helper/releases/latest/download/citi-virtual-card-helper.user.js',
        updateURL:
          'https://github.com/Golfrey/citi-virtual-card-helper/releases/latest/download/citi-virtual-card-helper.user.js',
      },
    }),
  ],
});
