export default class AudioHandler {
  constructor() {
    this.inputs  = new Map()
    this.outputs = new Map()
    this.stream  = null
  }


  // Listen and scan even when the request fails.  Denial only costs the device
  // labels, and a browser whose audio service has lost its devices -- while the
  // system still has them -- recovers on the next devicechange rather than a
  // reload.  Never throws: the engine runs fine with no audio input.
  async init() {
    // Absent unless the page is secure: https or localhost
    if (!navigator.mediaDevices) return console.error('No audio device access')

    navigator.mediaDevices.ondevicechange = () => this.scan()

    try {this.stream = await navigator.mediaDevices.getUserMedia({audio: true})}
    catch (e) {console.error('Audio denied:', e)}

    await this.scan()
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


  close() {
    if (this.stream) {
      this.stream.getTracks().forEach(track => track.stop())
      this.stream = null
    }
  }
}
