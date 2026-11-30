// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

export default class AudioHandler {
  constructor() {
    this.inputs  = new Map()
    this.outputs = new Map()
  }


  // Listen and scan even when the request fails.  Denial only costs the device
  // labels, and a browser whose audio service has lost its devices -- while the
  // system still has them -- recovers on the next devicechange rather than a
  // reload.  Never throws: the engine runs fine with no audio input.
  //
  // The stream is handed straight back.  It exists only to unlock the device
  // labels for enumerateDevices(); left open it holds the default device
  // captured, and Chrome then serves every later request out of that same
  // source -- so picking an input device did nothing at all.
  async init() {
    // Absent unless the page is secure: https or localhost
    if (!navigator.mediaDevices) return console.error('No audio device access')

    navigator.mediaDevices.ondevicechange = () => this.scan()

    let stream
    try {stream = await navigator.mediaDevices.getUserMedia({audio: true})}
    catch (e) {console.error('Audio denied:', e)}

    await this.scan()
    stream?.getTracks().forEach(track => track.stop())
  }


  get devices() {
    return {
      inputs:  [...this.inputs.values()],
      outputs: [...this.outputs.values()],
    }
  }


  async scan() {
    let devices
    try {devices = await navigator.mediaDevices.enumerateDevices()}
    catch (e) {return console.error('Enumerating audio devices:', e)}

    this.inputs.clear()
    this.outputs.clear()

    for (const dev of devices) {
      const id = dev.deviceId
      dev.id = id
      if (dev.kind === 'audioinput')  this.inputs.set (id, dev)
      if (dev.kind === 'audiooutput') this.outputs.set(id, dev)
    }
  }
}
