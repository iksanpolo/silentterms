import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: {
    rolldownOptions: {
      input: ['index.html', 'SilentTerms-demo.html', 'setup-testnet.html', 'testnet.html'],
    },
  },
});
