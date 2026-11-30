// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import 'font-awesome/css/font-awesome.min.css'
import {createApp} from 'vue'
import App         from './App.vue'
import formatters  from './formatters.js'
import icons       from './icons.js'
import vHelp       from './help/vHelp.js'
import {applyTheme} from './ui/theme.js'


const main = async () => {
  applyTheme()                     // the colours, for CSS too (see ui/theme.js)
  const app = createApp(App)
  const ctx = app.config.globalProperties
  ctx.$fmts = formatters

  icons(app)
  app.directive('help', vHelp)     // where a thing's help lives (see help/)
  app.mount('#app')
}


if (self.crossOriginIsolated)
  console.log('High-precision timers and SharedArrayBuffer enabled')

main()
