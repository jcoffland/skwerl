// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

const imports = import.meta.glob('./formatters/*.js', {eager: true})

const registry = {}

for (const path in imports) {
  let name = path.split('/').pop().replace('.js', '')
  if (!name.endsWith('Format')) continue
  name = name.slice(0, -6).toLowerCase()
  registry[name] = new imports[path].default
}

export default registry