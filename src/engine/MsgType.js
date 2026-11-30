// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

const MsgType = Object.freeze({
  VALUE: 0,
  BLOCK: 1,
  PULSE: 2,
  SUB:   3,
  UNSUB: 4,
  // Every index renumbered: what the UI holds for one belongs to whatever had
  // that number before (see AudioProcessor.renumber)
  RESET: 5,
})

// For naming one in a log: what was dropped says as much as where it was going
export const typeName = type =>
  Object.keys(MsgType).find(k => MsgType[k] == type) ?? `type ${type}`

export default MsgType