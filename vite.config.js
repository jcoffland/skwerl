// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {defineConfig} from 'vite'
import vue from '@vitejs/plugin-vue'
import mediaServer from './src/server/MediaServer.js'
import mediaBuild  from './src/server/BuildMedia.js'
import faceServer  from './src/server/FaceServer.js'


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
    // The face editor writes these and has already moved what is loaded to
    // match, and reads them back over HTTP at startup (see src/server/FaceServer.js).
    // Nothing here is a source change the page has to be reloaded for.
    watch: {ignored: ['**/src/faces/*.json']},
    // The server's API (see api/README.md), passed through so its session
    // cookie is the page's own -- and S3, which the browser uploads to and
    // reads from by URLs signed for this host (see api/sign.js)
    proxy: {
      '/api': 'http://127.0.0.1:7000',
      '/s3':  {target: 'http://127.0.0.1:9000',
        rewrite: path => path.replace(/^\/s3/, '')},
    },
  },
  plugins: [vue({}), mediaServer(), mediaBuild(), faceServer()]
})
