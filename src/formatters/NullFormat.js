// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import Formatter from './Formatter.js'


export default class NullFormat extends Formatter {
  format(value) {return value}
  parse(s)      {return s}
  valid()       {return true}
}