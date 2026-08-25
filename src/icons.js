import * as lucide from 'lucide-vue-next'
const icons = import.meta.glob('./icons/*.vue', {eager: true})

const lucideIcons =
  'ArrowUp10 Volume Volume2 VolumeOff Mic Ban Merge Snowflake RotateCcw ' +
  'Check ChevronLeft ChevronRight Search X KeyboardMusic Sigma AudioWaveform ' +
  'RectangleHorizontal Type SendToBack BringToFront Trash2'

const aliases = {
  midi: 'KeyboardMusic',
  sum:  'Sigma',
}


export default app => {
  for (const name of lucideIcons.split(' '))
    app.component(`${name}Icon`, lucide[name])

  for (const path in icons) {
    const name = path.split('/').pop().replace('.vue', '')
    app.component(name, icons[path].default)
  }

  for (const [alias, name] of Object.entries(aliases))
    app.component(`${alias}Icon`, app.component(`${name}Icon`))
}