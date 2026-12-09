import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  plugins: [{
    name: 'station-content-policy',
    apply: 'build',
    transformIndexHtml() {
      return [{tag:'meta',injectTo:'head-prepend',attrs:{
        'http-equiv':'Content-Security-Policy',
        content:"default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; media-src 'self' blob:; worker-src 'self' blob:; connect-src 'self' https://huggingface.co https://*.huggingface.co https://*.hf.co; object-src 'none'; base-uri 'self'; form-action 'none'"
      }}];
    }
  }],
  worker: { format: 'es' },
  build: { target: ['es2022', 'safari16.4', 'firefox115'] }
});
