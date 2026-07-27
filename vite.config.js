import {defineConfig} from 'vite'
import vue from '@vitejs/plugin-vue'
import mediaServer from './tools/MediaServer.js'


export default defineConfig({
  define: {
    _BLOCK_: 128,
    _CHS_:   2,
  },
  server: {
    port: 5183,
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    },
  },
  plugins: [vue({}), mediaServer()]
})
