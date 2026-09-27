// Which of a file's saved versions to keep: every one from the last hour, then
// the newest of each hour for a day, of each day for a month, and of each month
// after that (see docs/Undo_and_Versions.md).
//
// Bucketed by the calendar, not by age, so a version kept once stays kept as
// it gets older: the newest of its hour is also the newest of its hour's day.
const HOUR  = 3600e3
const DAY   = 24 * HOUR
const MONTH = 30 * DAY


export function thin(stamps, now = Date.now()) {
  const seen = new Set

  return [...stamps].sort((a, b) => b - a).filter(t => {
    const age = now - t
    if (age < HOUR) return true

    const d = new Date(t)
    const y = d.getFullYear(), m = d.getMonth(), day = d.getDate()
    const key = (age < DAY ? [y, m, day, d.getHours()] :
      age < MONTH ? [y, m, day] : [y, m]).join('-')

    return !seen.has(key) && seen.add(key)
  })
}
