// What the library holds, and in what order.
//
// Its own module because every STORE needs it: the shipped one to say which of
// these it carries, and the registry to name them.  Putting it in MediaRegistry
// made that a cycle -- the registry reads each store's default export as it
// evaluates, so a store importing back from it would find nothing there (the
// same reason mediaPath.js exists).

// Whether anything else holds the ADDRESS of an item of this kind.
//
// Everything but a project.  A project stores the uri of the sample it plays,
// the wavetable it scans, the curve it draws -- so moving or renaming one of
// those leaves the project finding nothing there, silently, until it is loaded
// again.  The error panel's Locate… can put a reference back, but having to is
// the thing this avoids.
//
// A project is the one thing nothing points at, so it is the one kind the
// library lets you reorganise (Joseph, 2026-09-19).
export const isReferenced = kind => kind != 'project'


// `text` kinds are stored and returned as strings; the rest are bytes.  `exts`
// is what an imported file is recognised by -- .wav belongs to two kinds, which
// is why importing has to look inside one (see mediaImport.js).
//
// THE ORDER IS THE ORDER THEY ARE SHOWN IN, everywhere: the tree, the gallery
// and the icon strip all walk this (Joseph, 2026-09-13).  Biggest first -- a
// project holds libraries, a library holds the rest -- then what a patch is
// made of, then the settings, then what the recorder leaves behind.
export const KINDS = {
  project:   {label: 'Projects',   disk: true,  exts: ['.skwerl'],
    icon: 'fa-sitemap', text: true},
  library:   {label: 'Libraries',  disk: true,  exts: ['.skwerl-lib'],
    icon: 'fa-book', text: true},
  // Every container the app can decode, not just the one it writes.  A `.wav`
  // is what a sample is SAVED as, but an mp3 dropped in from the desktop is a
  // sample too.  A wav and a flac are read here, whole or a frame at a time
  // (see algo/audioFile.js, engine/audioSource.js); the other four are demuxed
  // and go through the browser's decoders (see engine/demux.js).  Turning any
  // of them into a wav is Transcode (see mediaTranscode.js).
  // `.skwerl-samp` is here for the same reason `.skwerl-wt` is under wavetable:
  // it is the same thing to go looking for.  It holds no audio -- it names a
  // file and says which stretches of it to play (see engine/sampDoc.js).
  sample:    {label: 'Samples',    disk: true,
    exts: ['.wav', '.flac', '.mp3', '.m4a', '.mp4', '.ogg', '.oga', '.webm',
      '.skwerl-samp'],
    icon: 'fa-file-audio-o'},
  midi:      {label: 'MIDI',       disk: true,  exts: ['.mid', '.midi'],
    icon: 'fa-music'},
  // Two formats in one bucket, because they are the same thing to look for: a
  // `.wav` of raw samples (Serum's, import/export only) and a `.skwerl-wt` frame
  // document, which is what a shape is KEPT as (see engine/frameDoc.js).  A
  // reader tells them apart by the extension, not by the kind.
  wavetable: {label: 'Wavetables', disk: true,  exts: ['.wav', '.skwerl-wt'],
    icon: 'fa-area-chart'},
  // Two files live here: one curve, and a whole Automation -- every lane and
  // every clip on it.  The same arrangement a wavetable and a .wav have: they
  // are the same thing to go looking for, and only a reader cares which it got
  // (see engine/mediaSave.js, MediaRegistry.isAuto).
  curve:     {label: 'Curves',     disk: true,
    exts: ['.skwerl-curve', '.skwerl-auto'],
    icon: 'fa-line-chart', text: true},
  seq:       {label: 'Sequences',  disk: true,  exts: ['.skwerl-seq'],
    icon: 'fa-th', text: true},
  // No shipped side: what would be in one is the EQ's built-in presets, and
  // those are a module rather than files (see ui/eqPresets.js)
  eq:        {label: 'EQ Settings', disk: false, exts: ['.skwerl-eq'],
    icon: 'fa-sliders', text: true},
  recording: {label: 'Recordings', disk: false, exts: [],
    icon: 'fa-microphone'},
}
