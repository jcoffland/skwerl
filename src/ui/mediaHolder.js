import MediaGallery  from '../components/MediaGallery.vue'
import {saveMedia}   from '../engine/mediaSave.js'
import {parse, baseName} from '../engine/MediaRegistry.js'
import {elConfig, elValue, elPath} from '../components/uiElement.js'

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


  data() {return {browsing: false}},


  // Not reactive: which keys an audition replaced, or false
  created() {this.auditioning = false},


  // A dialog torn down mid-browse must not leave the preview playing
  unmounted() {this.revertMedia()},


  computed: {
    mediaKind() {return this.$options.mediaKind},


    // What this element holds, for the SAVABLE table: what the view declares
    // (`mediaType`) where it holds the same thing on any component -- a curve
    // is a curve whether it sits on a Curve or on an Automation lane -- else
    // the leaf's kind where a compound's face publishes one (see hoistFace),
    // else the component's own.
    elKind() {
      return this.$options.mediaType ??
        elConfig(this.comp, this.ui)?.type ?? this.comp.type
    },
  },


  methods: {
    // What gets saved: the element's own kind and bag, which is the component's
    // own on a class component and the leaf's where a compound's face publishes
    // it (see CompoundMap.hoistFace).  Overridden where the display is computed
    // rather than stored, so there is more on screen than in `data` (see
    // ui/VoiceSpread.vue).
    mediaComp() {return {type: this.elKind, data: elValue(this.comp, this.ui)}},


    // Saved through mediaSave's SAVABLE table, so the library gets exactly what
    // the component's context-menu Save writes
    async saveToLibrary() {
      const name = await this.$root.prompt({title: 'Save to Library',
        value: this.comp.name || this.comp.type})
      if (!name) return

      try {
        const uri = await saveMedia(this.mediaComp(), name)
        this.$root.message(`Saved ${baseName(parse(uri).path)}`)

      } catch (e) {
        this.$root.message(`Could not save: ${e.message}`)
      }
    },


    // --- Loading -------------------------------------------------------------
    async loadMedia(uri) {
      const next = await this.mediaData(uri)
      if (!next) return

      this.auditioning = false          // the commit supersedes the preview
      const bag = elValue(this.comp, this.ui)
      const d   = bag ?? {}
      const at  = this.dataPath()
      const patch = [], inverse = []

      // The subtree may not be there at all -- an Automation lane that has
      // never been drawn on has no bag -- and a patch op cannot create one on
      // the way past (see engine/Patch.js), so the first op lays it down.
      if (bag == undefined) {
        patch.push(['set', at, {}])
        inverse.push(['set', at, undefined])
      }

      for (const [key, value] of Object.entries(next)) {
        patch.push(['set', [...at, key], value])
        inverse.push(['set', [...at, key], raw(d[key])])
      }

      this.$root.command('edit', {id: this.compID, port: this.port,
        patch, inverse, desc: `load ${this.mediaKind}`})
    },


    onPickMedia(file) {
      this.browsing = false
      this.loadMedia(file.uri)
    },


    // --- Auditioning ---------------------------------------------------------
    async onAuditionMedia(file) {
      const next = await this.mediaData(file.uri)
      if (!next) return

      this.auditioning = Object.keys(next)
      this.previewMedia(next)
    },


    // Back to what is committed.  These kinds live inline in config.data rather
    // than being fetched from it, so MediaResolve has nothing to put back --
    // the values the UI still holds are the ones to send.
    revertMedia() {
      const keys = this.auditioning
      if (!keys) return
      this.auditioning = false

      const d = elValue(this.comp, this.ui) ?? {}
      this.previewMedia(Object.fromEntries(keys.map(k => [k, raw(d[k])])))
    },


    previewMedia(data) {
      const at    = this.dataPath()
      const patch = Object.entries(data).map(([k, v]) => ['set', [...at, k], v])

      // Lay the subtree down first where there is none, exactly as loadMedia
      // does -- auditioning onto an empty lane reaches through it too
      if (elValue(this.comp, this.ui) == undefined) patch.unshift(['set', at, {}])

      this.$root.engine?.previewEdit(this.compID, patch, this.port)
    },


    // Where this element's settings live in config.data (see elPath): the bag
    // itself, or one entry of it -- a single lane of an Automation
    dataPath() {return ['data', ...elPath(this.ui)]},


    onCloseBrowser() {
      this.browsing = false
      this.revertMedia()
    },
  },
}
