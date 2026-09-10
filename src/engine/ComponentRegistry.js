const components = import.meta.glob('../audio/*.js', {eager: true})

const ComponentRegistry = {}

for (const path in components) {
  const name  = path.split('/').pop().replace('.js', '')
  const klass = components[path].default
  ComponentRegistry[name] = klass
}

export default ComponentRegistry


// The classes a user may PLACE: everything but the ones the engine makes for
// itself.  A `PortProxy` is the only one so far -- the worker puts one in
// front of a face port and takes it away again -- and it has no face, no
// category and nothing to set, so it appeared in the palette as an empty box
// nobody could use (see audio/PortProxy.js, AudioGraph._proxyFace).
//
// Read from the CLASS rather than from a built config: what a component is
// for is the class's to say, and this is asked once, at startup.
export const placeableTypes = () => Object.keys(ComponentRegistry)
  .filter(type => !ComponentRegistry[type]?.config?.internal)
