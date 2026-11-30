// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import Formatter from './Formatter.js'


export default class TimeSigFormat extends Formatter {
  static re = /\d+\s*\/\s*\d+/

  format(value) {return value}
  parse(s)      {return s}
  valid(s)      {return TimeSigFormat.re.test(String(s).trim())}
}