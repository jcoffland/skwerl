const components = import.meta.glob('../audio/*.js', {eager: true})

const ComponentRegistry = {}

for (const path in components) {
  const name  = path.split('/').pop().replace('.js', '')
  const klass = components[path].default
  ComponentRegistry[name] = klass
}

export default ComponentRegistry
