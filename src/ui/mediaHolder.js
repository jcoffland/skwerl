// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import MediaGallery  from '../components/MediaGallery.vue'
import editHost       from './editHost.js'
import {saveMediaTo} from '../engine/mediaSave.js'
import {parse, baseName} from '../engine/MediaRegistry.js'
import {elConfig, elValue, elDataPath} from '../components/uiElement.js'

// Detached from Vue's proxies before it goes to the worker
const raw = o => o === undefined ? undefined : JSON.parse(JSON.stringify(o))

// The browse/save pair an editor puts in its dialog header, and what selecting
// in the gallery does: the item is previewed in the component itself, worker
// only, so a beat or a curve is heard in the patch before anything is committed
// -- picking is what commits.  Closing without picking puts the component back.
//
// A component supplies `mediaKind` and `mediaData(uri)`, which reduces a library
// item to the config.data keys it replaces.  The commit, the audition and the
// revert all move that one set of keys, so they cannot drift apart.
export default {
  components: {MediaGallery},
  // A load is an edit, and where an edit goes is the host's (see ui/editHost.js)
  mixins:     [editHost],


  // The gallery's mode while it is up, or null: Open and Save are the same
  // dialog and only one of them is ever on screen (see docs/Media_Library.md)
  data() {return {browsing: null}},


  // Not reactive: what an audition replaced, to put back -- or null
  created() {this.auditioning = null},


  // A dialog torn down mid-browse must not leave the preview playing
  unmounted() {this.revertMedia()},


  computed: {
    mediaKind() {return this.$options.mediaKind},


    // The element whose bag a file goes into and comes out of: the view's own,
    // unless the view holds BANKS and points this at the one it shows (see
    // ui/XferView.vue)
    mediaUi() {return this.ui},


    // What this browser is FOR.  A view declares one where its kind is not the
    // whole answer -- a Distortion's tables are a folder of the wavetables (see
    // engine/mediaPlaces.js) -- and otherwise the kind IS the place.
    mediaPlace() {return this.$options.mediaPlace ?? this.mediaKind},


    // What a save is called before anything is typed: what the component is
    // called, which is what the old name prompt offered too
    mediaName() {return this.comp?.name || this.comp?.type || ''},


    // Which FORM a save writes, for a kind that holds more than one.  Null
    // leaves the dialog to choose, which is right wherever there is only one
    // (see components/MediaGallery.format).
    mediaFormat() {return this.$options.mediaFormat ?? null},


    // What this element holds, for the SAVABLE table: what the view declares
    // (`mediaType`) where it holds the same thing on any component -- a curve
    // is a curve whether it sits on a Curve or in a clip on a lane -- else
    // the leaf's kind where a compound's face publishes one (see hoistFace),
    // else the component's own.
    elKind() {
      return this.$options.mediaType ??
        elConfig(this.comp, this.mediaUi)?.type ?? this.comp.type
    },
  },


  methods: {
    // What gets saved: the element's own kind and bag, which is the component's
    // own on a class component and the leaf's where a compound's face publishes
    // it (see CompoundMap.hoistFace).  Overridden where the display is computed
    // rather than stored, so there is more on screen than in `data` (see
    // ui/VoiceSpread.vue).
    mediaComp() {
      return {type: this.elKind, data: elValue(this.comp, this.mediaUi)}
    },


    // The same browser Open uses, in save mode: where a thing comes from and
    // where it goes are the same question, so they are the same dialog and it
    // opens in the same place (Joseph, 2026-09-13).  It used to be a one-line
    // name prompt with no folder and no sight of what was already there.
    saveToLibrary() {this.browsing = 'save'},


    // Written through mediaSave's SAVABLE table, so the library gets exactly
    // what the component's context-menu Save writes
    async onSaveMedia(dest) {
      this.browsing = null

      try {
        const uri = await saveMediaTo(this.mediaComp(), dest)
        this.$root.message(`Saved ${baseName(parse(uri).path)}`)

      } catch (e) {
        this.$root.message(`Could not save: ${e.message}`)
      }
    },


    // --- Loading -------------------------------------------------------------
    // One item, into this element, as one undo step
    async loadMedia(uri) {
      // Named for what was opened, not for what this holds: a lane holds curves,
      // sequences and samples, and every one of them was "load curve"
      const desc = `load ${parse(uri)?.kind ?? this.mediaKind}`

      const next = await this.mediaData(uri)
      if (!next) return

      const patch = [], inverse = []
      this.mediaOps(this.mediaUi, next, patch, inverse, uri)

      if (patch.length) {
        this.auditioning = null         // the commit supersedes the preview
        this.hostEdit(patch, inverse, desc)
      }
    },


    // Ops that put `next` where the element at `ui` keeps its bag, and the
    // inverse.  The subtree may not be there at all -- a lane that has never
    // been drawn on has no bag -- and a patch op cannot create one on
    // the way past (see engine/Patch.js), so the first op lays it down.
    mediaOps(ui, next, patch, inverse, uri) {
      const bag = elValue(this.comp, ui)
      const d   = bag ?? {}
      const at  = elDataPath(this.comp, ui)

      if (bag == undefined) {
        patch.push(['set', at, {}])
        inverse.push(['set', at, undefined])
      }

      for (const [key, value] of Object.entries(next)) {
        patch.push(['set', [...at, key], value])
        inverse.push(['set', [...at, key], raw(d[key])])
      }

      // Anything else the load sets: a lane's clip is named for its file, and a
      // curve file holds no name, so the bag ops above cannot say it.  Part of
      // the same edit, so it is one undo step.
      this.mediaAlso?.(ui, uri, patch, inverse)
    },


    // A drop from the library (see UIView): the same commit with no browser
    // open, of the first item dropped
    onMediaDrop(uri) {return this.loadMedia(uri)},


    onPickMedia(files) {
      this.browsing = null
      if (files[0]) this.loadMedia(files[0].uri)
    },


    // --- Auditioning ---------------------------------------------------------
    // Heard in the patch as the selection moves, and put back if nothing is
    // picked.  What to put back is captured before the FIRST audition of this
    // browse and kept: a preview may reach the local config as well as the
    // worker -- the frame editor's does, so every view of the document follows
    // it -- and reading the values back later would then read the audition
    // itself and "restore" it (see ui/FrameEditor.hostPreview).
    async onAuditionMedia(file) {
      const next = await this.mediaData(file.uri)
      if (!next) return

      const d = elValue(this.comp, this.mediaUi) ?? {}
      this.auditioning ??= Object.fromEntries(
        Object.keys(next).map(k => [k, raw(d[k])]))

      this.previewMedia(next)
    },


    // Back to what is committed.  These kinds live inline in config.data rather
    // than being fetched from it, so MediaResolve has nothing to put back --
    // the values captured above are the ones to send.
    revertMedia() {
      const was = this.auditioning
      if (!was) return
      this.auditioning = null

      this.previewMedia(was)
    },


    previewMedia(data) {
      const at    = this.dataPath()
      const patch = Object.entries(data).map(([k, v]) => ['set', [...at, k], v])

      // Lay the subtree down first where there is none, exactly as loadMedia
      // does -- auditioning onto an empty lane reaches through it too
      if (elValue(this.comp, this.mediaUi) == undefined)
        patch.unshift(['set', at, {}])

      this.hostPreview(patch)
    },


    // Where this element's settings live in config.data: the bag itself, or one
    // entry of it -- a single clip on a lane (see elDataPath)
    dataPath() {return elDataPath(this.comp, this.mediaUi)},


    onCloseBrowser() {
      this.browsing = null
      this.revertMedia()
    },
  },
}
