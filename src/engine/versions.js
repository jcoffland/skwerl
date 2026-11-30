// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Which of a document's saved versions to keep: the newest `keep`, every one
// from the hour before the last save, then the newest of each hour for a day,
// of each day for a month, and of each month after that (see docs/Storage.md,
// Versions).  Measured back from the last save, not from now, so a document
// left alone never thins.  The app's alone: what is thinned here goes from the
// account as a deletion (see LibraryStore.bury).
//
// Bucketed by the calendar, not by age, so a version kept once stays kept as
// it gets older: the newest of its hour is also the newest of its hour's day.
const HOUR  = 3600e3
const DAY   = 24 * HOUR
const MONTH = 30 * DAY


export function thin(stamps, keep = 10) {
  const seen = new Set
  const all  = [...stamps].sort((a, b) => b - a)

  return all.filter((t, i) => {
    const age = all[0] - t
    if (age < HOUR) return true

    const d = new Date(t)
    const y = d.getFullYear(), m = d.getMonth(), day = d.getDate()
    const key = (age < DAY ? [y, m, day, d.getHours()] :
      age < MONTH ? [y, m, day] : [y, m]).join('-')

    const first = !seen.has(key)
    seen.add(key)
    return first || i < keep
  })
}
