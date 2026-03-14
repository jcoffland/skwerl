import 'font-awesome/css/font-awesome.min.css'
import {createApp} from 'vue'
import App         from './App.vue'
import format      from './format.js'
import parse       from './parse.js'
import icons       from './icons.js'


const main = async () => {
  const app   = createApp(App)
  const ctx   = app.config.globalProperties
  ctx.$format = format
  ctx.$parse  = parse

  icons(app)
  app.mount('#app')
}


if (self.crossOriginIsolated)
  console.log('High-precision timers and SharedArrayBuffer enabled')

main()
