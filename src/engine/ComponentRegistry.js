// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

const components = import.meta.glob('../audio/*.js', {eager: true})

const ComponentRegistry = {}

for (const path in components) {
  const name  = path.split('/').pop().replace('.js', '')
  const klass = components[path].default
  ComponentRegistry[name] = klass
}

export default ComponentRegistry


// The classes a user may PLACE: everything but the ones the engine makes for
// itself, which say so with `internal`, and the ones on their way OUT, which
// say `retired`.
//
// Two different claims.  `internal` is a class the engine builds and the user
// never names -- there are none at present, the last being the component the
// worker put in front of a compound's face port, and a face port is a layer on
// the wire now (see AudioComponent.connect).  `retired` is a class no project
// can hold any more, because loading one converts it (see upgrade.RETIRED); it
// is in the tree only until whatever still refers to it stops.
//
// Either way a class with no face, no category and nothing to set draws as an
// empty box in the palette and in the replace menu, so the rule stays where it
// is declared.
//
// Read from the CLASS rather than from a built config: what a component is
// for is the class's to say, and this is asked once, at startup.
export const placeableTypes = () => Object.keys(ComponentRegistry)
  .filter(type => {
    const c = ComponentRegistry[type]?.config
    return !c?.internal && !c?.retired
  })
