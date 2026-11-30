// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import NumberFormat from './NumberFormat.js'


export default class SemitonesFormat extends NumberFormat {
  constructor() {super(true, true, 'st')}
}