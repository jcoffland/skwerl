// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import * as lucide from '@lucide/vue'
const icons = import.meta.glob('./icons/*.vue', {eager: true})

// The app's own icons, by the name they are registered under less the `Icon`
const ownNames =
  Object.keys(icons).map(p => p.split('/').pop().replace(/Icon\.vue$/, ''))

// Every Lucide icon, by its plain name.  The library exports each one three
// times -- `Activity`, `ActivityIcon` and `LucideActivity` -- so only the bare
// name is taken; the other two are the same component under another label, and
// registering them would treble a list that is already ~1950 long.
//
// All of them rather than a hand-picked few: which icon says "ring modulator"
// is a decision made while looking at a face, not one to come back and add a
// name to a list for (see components/IconPicker.vue).
//
// Minus the ones the app draws itself: Lucide has an `AlignLeft` and so do we,
// and registering a name twice is a warning and the wrong picture.
//
// It costs bundle: the whole set is imported rather than tree-shaken to what
// the app names, because what it names is now a runtime choice.
const lucideNames = Object.keys(lucide).filter(k =>
  /^[A-Z]/.test(k) && !k.endsWith('Icon') && !k.startsWith('Lucide') &&
  typeof lucide[k] == 'function' && !ownNames.includes(k))

const aliases = {
  midi: 'KeyboardMusic',
  sum:  'Sigma',
}


// What a face element may name in `icon`, for the picker to show.  The
// component's own name less the `Icon` it is registered under -- which is
// exactly what ui/Icon.vue puts back.
//
// Font Awesome is not in here: Icon falls back to `fa-<name>` for anything it
// cannot resolve, and that set is open-ended, so it is typed rather than picked.
const ALL = [...lucideNames, ...ownNames, ...Object.keys(aliases)]
  .sort((a, b) => a.localeCompare(b))

export const iconNames = () => ALL


// Whether anything is registered under that name.  What tells ui/Icon.vue that
// a name is one of these rather than a Font Awesome class -- a plain lookup,
// because that question is asked while rendering and `resolveDynamicComponent`
// may only be asked inside a render.
const HAVE = new Set(ALL)

export const hasIcon = name => HAVE.has(name)


export default app => {
  for (const name of lucideNames)
    app.component(`${name}Icon`, lucide[name])

  for (const path in icons) {
    const name = path.split('/').pop().replace('.vue', '')
    app.component(name, icons[path].default)
  }

  for (const [alias, name] of Object.entries(aliases))
    app.component(`${alias}Icon`, app.component(`${name}Icon`))
}
