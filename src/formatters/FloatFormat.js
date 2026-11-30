// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import NumberFormat from './NumberFormat.js'


export default class FloatFormat extends NumberFormat {
  constructor() {super(true)}
  format(value) {return value.toFixed(2)}
}