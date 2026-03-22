export default class AudioHandler {
  constructor() {
    this.inputs  = new Map()
    this.outputs = new Map()
    this.stream  = null
  }


  async init() {
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({audio: true})
      navigator.mediaDevices.ondevicechange = () => this.scan()
      await this.scan()

    } catch (e) {console.error('Audio denied:', e)}
  }


  get devices() {
    return {
      inputs:  [...this.inputs.values()],
      outputs: [...this.outputs.values()],
    }
  }


  async scan() {
    const devices = await navigator.mediaDevices.enumerateDevices()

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
