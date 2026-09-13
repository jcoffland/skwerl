// What a beat is made of, and the one place the shape it used to have is
// understood.
//
// A Beat Seq is a stack of LANES, each a step pattern of its own length, and a
// bank is one whole stack -- switch it and every lane changes together.  Before
// lanes it was a single pattern per bank:
//
//   {patterns: [{steps, vels, lens}], pattern, div}         // was
//   {lanes, labels, div, bank, banks: [{seqs: [{...}]}]}    // is
//
// so a bank's list of patterns became a list of banks each holding one lane.
// The upgrade is here rather than in the component because the UI holds the
// same bag the DSP does: a project is fixed on the way in (see fixBeatSeqs) so
// both sides see one shape, and the component only falls back on this for data
// arriving from somewhere else entirely.

export const BLANK_SEQ = () => ({steps: 16, vels: [], lens: []})

// The value arrays a lane carries, and how each is drawn.  Velocity comes
// first, so it is what gates the rest: a step with no velocity is a rest, and a
// rest has no length.
export const SEQ_MODES = [
  {key: 'vels', label: 'Velocity', default: 0,
    color: '#4a9eff', cap: '#cfe6ff'},
  {key: 'lens', label: 'Length',   default: 1,
    color: '#4ad07a', cap: '#d2f0dd'},
]


// The bank on show, and its lanes.  Never undefined: a bag with nothing in it
// still has one blank lane, which is what an empty component draws.
export function bankOf(data) {
  const banks = data?.banks
  const bank  = banks?.[data?.bank] ?? banks?.[0]

  return bank?.seqs?.length ? bank : {seqs: [BLANK_SEQ()]}
}


export const laneCount = data => Math.max(1, Math.round(data?.lanes ?? 1))


// One lane of the bank on show, defaulted -- a lane whose bag was never written
// is a blank pattern, not a hole
export const seqOf = (data, i) => bankOf(data).seqs[i] ?? BLANK_SEQ()


// The old shape read as the new one, or null when it already is the new one.
// `patterns` is what says: banks of one lane each.
export function upgradeSeqData(data) {
  if (!data || data.banks || !Array.isArray(data.patterns)) return null

  const patterns = data.patterns.length ? data.patterns : [BLANK_SEQ()]
  const {pattern, patterns: _, ...rest} = data

  return {
    ...rest,
    lanes:    1,
    labels:   [],
    bank:     Math.max(0, Math.min(patterns.length - 1, Math.round(pattern || 0))),
    banks:    patterns.map(p => ({seqs: [{steps: p.steps, vels: p.vels ?? [],
      lens: p.lens ?? []}]})),
  }
}


// A project's Beat Seqs, brought to the lane model on the way in: the data, and
// the wires, which named the outputs it had when there was only ever one lane.
// `rate` went with the knob -- a step rate is what the phase input is for -- so
// anything patched into it is dropped rather than left pointing at nothing.
//
// Walks compounds, since a Beat Seq inside one is a Beat Seq (see
// engine/transport.js, fixLaneBars, which runs over the same tree).
export function fixBeatSeqs(graph) {
  if (!graph) return

  const renamed = new Set()

  for (const [id, config] of Object.entries(graph.components || {})) {
    fixBeatSeqs(config.data?.graph)
    if (config.type != 'BeatSeq') continue

    const next = upgradeSeqData(config.data)
    if (!next) continue

    config.data = next
    renamed.add(id)
  }

  if (!renamed.size) return

  // A lane's gate and velocity are one `note` port now, so the two wires that
  // named them land on the same one -- and the second would replace the first,
  // so the duplicate is dropped rather than kept (see engine/note.js).
  const PORT = {gate: 'note0', vel: 'note0'}
  const seen = new Set()

  graph.connections = (graph.connections || []).filter(con => {
    if (renamed.has(con.dstID) && con.dstPort == 'rate') return false
    if (renamed.has(con.srcID)) con.srcPort = PORT[con.srcPort] ?? con.srcPort

    const key = `${con.srcID}.${con.srcPort}>${con.dstID}.${con.dstPort}`
    if (seen.has(key)) return false
    seen.add(key)

    return true
  })
}
