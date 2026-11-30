// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import Port             from './Port.vue'
import Icon             from './Icon.vue'
import Label            from './Label.vue'
import TextCtrl         from './TextCtrl.vue'
import Panel            from './Panel.vue'
import KnobCtrl         from './KnobCtrl.vue'
import FaderCtrl        from './FaderCtrl.vue'
import ButtonCtrl       from './ButtonCtrl.vue'
import NumberCtrl       from './NumberCtrl.vue'
import Meter            from './Meter.vue'
import BarMeter         from './BarMeter.vue'
import SelectCtrl       from './SelectCtrl.vue'
import SignalPlot       from './SignalPlot.vue'
import ScopePlot        from './ScopePlot.vue'
import SpectrumAnalyzer from './SpectrumAnalyzer.vue'
import SampleFace       from './kinds/sample/SampleFace.vue'
import ScopeView        from './ScopeView.vue'
import CompressorView   from './CompressorView.vue'
import Goniometer       from './Goniometer.vue'
import Envelope         from './Envelope.vue'
import ValueDisplay     from './ValueDisplay.vue'
import NoteFace         from './kinds/note/NoteFace.vue'
import PitchTrace       from './PitchTrace.vue'
import NoteMask         from './NoteMask.vue'
import ChordGrid        from './ChordGrid.vue'
import ChordBars        from './ChordBars.vue'
import SeqFace          from './kinds/seq/SeqFace.js'
import VoiceSpread      from './VoiceSpread.vue'
import PortLED          from './PortLED.vue'
import CurveFace        from './kinds/curve/CurveFace.vue'
import LanesFace        from './lanes/LanesFace.vue'
import Harmonics        from './Harmonics.vue'
import HarmBars         from './HarmBars.vue'
import XferView         from './XferView.vue'
import FrameDoc         from './FrameDoc.vue'
import FrameCurve       from './FrameCurve.vue'
import FrameSpline      from './FrameSpline.vue'
import FrameHarm        from './FrameHarm.vue'
import FilterView       from './FilterView.vue'
import FormantView      from './FormantView.vue'
import EQView           from './EQView.vue'
import WidthView        from './WidthView.vue'
import XYPad            from './XYPad.vue'
import Wavetable3D      from './Wavetable3D.vue'
import Pm6Face          from './Pm6Face.vue'
import NesFace          from './NesFace.vue'
import Comment          from './Comment.vue'
import Missing          from './Missing.vue'


// Every kind of face element there is, by the name a class calls it: what `ui`
// on a face entry names.  One list, because a face element is drawn in more
// than one place -- on the grid (UIView), and in the bottom panel, where a
// component's panel puts the same element at a size a grid cell cannot give it
// (see PanelView.vue).
//
// Components rather than names, so a place that draws one needs no registration
// of its own -- `:is` takes what is here.
export default {
  port:       Port,
  led:        PortLED,
  sigplot:    SignalPlot,
  scope:      ScopePlot,
  scopeview:  ScopeView,
  fft:        SpectrumAnalyzer,
  waveform:   SampleFace,
  compressor: CompressorView,
  goniometer: Goniometer,
  knob:       KnobCtrl,
  fader:      FaderCtrl,
  number:     NumberCtrl,
  button:     ButtonCtrl,
  select:     SelectCtrl,
  meter:      Meter,
  barMeter:   BarMeter,
  icon:       Icon,
  label:      Label,
  text:       TextCtrl,
  panel:      Panel,
  envelope:   Envelope,
  value:      ValueDisplay,
  pianoroll:  NoteFace,
  pitchtrace: PitchTrace,
  notemask:   NoteMask,
  chordgrid:  ChordGrid,
  chordbars:  ChordBars,
  beatseq:    SeqFace,
  spread:     VoiceSpread,
  curve:      CurveFace,
  lanes:      LanesFace,
  harmonics:  Harmonics,
  harmbars:   HarmBars,
  harmbins:   FrameHarm,
  xfer:       XferView,
  framedoc:   FrameDoc,
  framecurve: FrameCurve,
  spline:     FrameSpline,
  filterview: FilterView,
  formant:    FormantView,
  eq:         EQView,
  widthview:  WidthView,
  xypad:      XYPad,
  wavetable:  Wavetable3D,
  pm6:        Pm6Face,
  nes:        NesFace,
  comment:    Comment,
}


// What a kind of element takes from the library, for the kinds that take
// anything (see components/mediaTarget.js).  It follows the kind of element and
// not the class: a curve takes a curve whether it is drawn on a Curve or a
// Map.  A class may still name `media` on the entry to narrow it, but it does
// not have to -- and a COMPOUND's face cannot, since the FaceEditor writes the
// entry and has no field for it, which is why a table dropped on a library
// Wavetable Osc used to be refused.
export const MEDIA = {
  curve:     ['curve'],
  // A bar row IS a curve, only stored as the harmonics it comes to: a curve
  // file dropped on one is analyzed into them (see ui/HarmBars.vue)
  harmbars:  ['curve'],
  // ...and a DRAWN frame is one outright, stored as the same list a curve file
  // holds, so that drop keeps the shape exactly (see ui/FrameSpline.vue)
  spline:    ['curve'],
  eq:        ['eq'],
  spread:    ['spread', 'seq'],
  beatseq:   ['seq'],
  pianoroll: ['midi'],
  wavetable: ['wavetable'],
  waveform:  ['sample', 'recording'],
  pm6:       ['pm6'],
  nes:       ['nes'],
}


// What is drawn in place of a kind nothing here answers to: a project saved by
// a newer build, or a class renamed under one.  Named rather than left blank,
// so the face says what is missing instead of showing a hole.
export {Missing}
