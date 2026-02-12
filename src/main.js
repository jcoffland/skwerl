import {createApp} from 'vue'
import App         from './App.vue'
import format      from './format.js'


async function main() {
  const app = createApp(App)
  const ctx = app.config.globalProperties
  ctx.$fmt  = format
  app.mount('#app')
}


main()
