// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import Button from './Button.js'

// A button that is on only while it is held: press it and the output goes to
// 1, let go and it is 0 again.  A Button latches instead, which is what makes
// the two different components rather than a setting -- one is a switch you
// leave somewhere, this is one you lean on.
//
// Nothing about the press is persisted: it is sent straight to the worker (see
// ui/ButtonCtrl.vue, `hold`), so the port is where it started by the time the
// press is over and the undo history has nothing to say about it.
//
// What it is for is the things that take a gate: stepping an Input Select by
// hand, firing an envelope, starting a pattern.
export default class Momentary extends Button {
  static get config() {
    return {
      ...Button.config,

    }
  }
}
