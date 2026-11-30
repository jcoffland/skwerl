// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Lane GROUPS on a Lanes.  A lane names the group it is in, `lanes[slot].group`,
// and the group's own settings are `data.groups[id]`: {name, color, disabled,
// folded}.  A group is a fact about ROWS, so its members sit next to each other
// in `order` and every writer keeps them there (see docs/Lanes.md).  Worker-safe:
// the DSP asks whether a lane is off the same way the face and the editor do.


// The group lane `lane` is in, or undefined
export const groupOf = (data, lane) =>
  lane?.group == undefined ? undefined : data?.groups?.[lane.group]


// Whether a lane plays: not where it, or the group it is in, is switched off.
// Two flags and not one written down the group, so switching a group back on
// leaves each lane as it was.
export const laneOff = (data, lane) =>
  !!(lane?.disabled || groupOf(data, lane)?.disabled)


// `order` with each group's members pulled together, at the row of its first
export function groupOrder(order, lanes) {
  const out  = []
  const done = new Set

  for (const s of order) {
    const g = lanes[s]?.group

    if (g == undefined) out.push(s)
    else if (!done.has(g)) {
      done.add(g)
      out.push(...order.filter(t => lanes[t]?.group == g))
    }
  }

  return out
}
