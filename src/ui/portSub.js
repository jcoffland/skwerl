// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// What a view listens to, named by what it IS rather than by the number the
// transport happens to address it with.
//
// A subscription has to FOLLOW its subject.  Message indices are reallocated by
// a load, and a face element re-pointed at another leaf changes which one it
// means, so a view holding the old number listens to whatever now sits there.
//
// It also has to be GIVEN UP when the view goes.  A listener left behind keeps
// its mailbox's count off zero, and `AudioEngine.subscribe` sends its SUB only
// when that count is zero -- so one leaked listener silently stops the next
// real subscriber from ever being fed.  That is what a modulated knob did on
// every mount, and why its voice bars stopped moving (see BaseCtrl).
//
// Nineteen views did those three lines by hand once; `stateSub` and
// `liveInputs` each fixed it for their own half and this is the two of them
// with one implementation between them, so the next kind of subject -- what an
// output is connected to (see docs/Port_Metadata.md) -- arrives as a caller and
// not as a third copy.
//
// Two transports, one door.  `live` picks the refcounted pair, where the worker
// is told to start and stop publishing, over the plain pair, where a component
// is already sending and a listener is only reading (see AudioEngine).
//
// The bookkeeping is a class of its own so it can be exercised without mounting
// anything (test/portsub.js); `portSub` below is the whole of the Vue half.
export class PortSub {
  // `engine` is a getter, not the engine: a view can mount before it is up.
  // `message(key, msg)` is what arrives; `drop(key)` is a subject given up,
  // which is where a view forgets what it was showing for it.
  constructor(engine, {message, drop, live} = {}) {
    this.engine  = engine
    this.message = message
    this.drop    = drop
    this.live    = live
    this.subs    = []
  }


  // What this should be listening to now, as `{key, index}`.  Whatever it was
  // listening to and no longer should be is given up; whatever it already has
  // is left alone, so an unrelated change does not cost the far end an UNSUB
  // and a SUB -- which on the refcounted pair also drops the mailbox, and with
  // it the cached message a late listener would have been replayed.
  update(subjects = []) {
    const want = new Map()

    for (const {key, index} of subjects)
      // Not an index means the audio thread never registered the port.  Dropped
      // here rather than passed on: keyed by `undefined` a mailbox would be
      // re-armed as index 0 on the next rebuild (see AudioEngine)
      if (Number.isInteger(index) && 1 <= index)
        want.set(`${index}:${key}`, {key, index})

    this.subs = this.subs.filter(sub => {
      if (want.has(sub.id)) return true
      this._call(this.live ? 'unsubscribe' : 'removeMsgListener', sub)
      this.drop?.(sub.key)
      return false
    })

    const have = new Set(this.subs.map(sub => sub.id))

    for (const [id, {key, index}] of want) {
      if (have.has(id)) continue

      const sub = {id, key, index, cb: msg => this.message?.(key, msg)}
      this._call(this.live ? 'subscribe' : 'addMsgListener', sub)
      this.subs.push(sub)
    }
  }


  stop() {this.update()}


  _call(name, {index, cb}) {this.engine()?.[name](index, cb)}
}


// The Vue half: follow `subjects` for as long as the view is mounted.  Returns
// the teardown, which the caller keeps and calls from `unmounted`.
//
// A function rather than a mixin, so a view can hold SEVERAL -- a wave plot
// listens to a state payload and to its ports, and two mixins declaring one
// `subjects` computed between them would have merged into one.
//
// Watched as a STRING and not as the list: the list is rebuilt on every
// evaluation, so comparing it by identity would resubscribe on every render.
export function portSub(vm, subjects, opts) {
  const sub  = new PortSub(() => vm.$root.engine, opts)
  const key  = () => subjects().map(s => `${s.index}:${s.key}`).join()
  const stop = vm.$watch(key, () => sub.update(subjects()), {immediate: true})

  return () => {stop(); sub.stop()}
}
