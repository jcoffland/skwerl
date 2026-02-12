const modules = import.meta.glob('./audio/*.js', {eager: true})

const ComponentRegistry = {}

for (const path in modules) {
  const name  = path.split('/').pop().replace('.js', '')
  const klass = modules[path].default
  ComponentRegistry[name] = klass
}

export default ComponentRegistry
