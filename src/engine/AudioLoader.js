import AudioCopyWorkerURL from './AudioCopyWorker.js?worker&url'


export default class AudioLoader {
  constructor(channels = 2, sampleRate = 48000,
      workerUrl = AudioCopyWorkerURL) {
    this.channels   = channels
    this.sampleRate = sampleRate
    this.workerUrl  = workerUrl
    this.worker     = new Worker(workerUrl, {type: 'module'})

    if (this.worker)
      this.worker.onmessage = ({data}) => {
        switch (data.status) {
        case 'complete':
          this.emit('done')
          this.resolve(data.buffer)
          break

        case 'progress':
          this.emit('processing', data.progress)
          break

        case 'failed':
          this.emit('failed', data.error)
          this.reject()
          break
        }
      }
  }


  emit(type, ...args) {
    console.log(type, ...args)
  }


  async load(url) {
    return new Promise(async (resolve, reject) => {
      this.resolve = resolve
      this.reject  = reject

      try {
        this.emit('fetching')
        const buffer = url ? await this.fetch(url) : await this.prompt()

        this.emit('decoding', 0)
        const decoded = await this.decode(buffer)

        this.emit('resampling', 0)
        const normalized = await this.resample(decoded)

        this.emit('processing', 0)
        this.process(normalized)

      } catch (err) {
        this.emit('error', err.message)
        reject(err)
      }
    })
  }


  async fetch(url) {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`Fetch failed: ${res.status}`)
    return await res.arrayBuffer()
  }


  async prompt() {
    return new Promise((resolve, reject) => {
      const el     = document.createElement('input')
      el.type      = 'file'
      el.accept    = 'audio/*'
      el.onchange  = () => {
        const reader   = new FileReader()
        reader.onload  = () => resolve(reader.result)
        reader.onerror = () => reject(new Error('File read failed'))
        reader.readAsArrayBuffer(el.files[0])
      }
      el.click()
    })
  }


  async decode(buffer) {
    const ctx = new (window.AudioContext || window.webkitAudioContext)()
    try {
      return await ctx.decodeAudioData(buffer)
    } catch (e) {
      throw new Error('Unsupported or corrupt audio format')
    } finally {
      await ctx.close()
    }
  }


  async resample(source) {
    if (source.sampleRate === this.sampleRate &&
        source.numberOfChannels === this.channels) return source

    const duration = source.duration
    const offline = new OfflineAudioContext(
      this.channels, Math.ceil(duration * this.sampleRate), this.sampleRate)

    // Schedule suspensions to track progress
    const steps = 20 // 5% increments
    for (let i = 1; i < steps; i++)
      offline.suspend((duration / steps) * i).then(() => {
        this.emit('resampling', offline.currentTime / duration)
        offline.resume()
      })

    const src  = offline.createBufferSource()
    src.buffer = source
    src.connect(offline.destination)
    src.start()

    return await offline.startRendering()
  }


  process(audio) {
    const channelData  = []
    const transferList = []

    for (let ch = 0; ch < this.channels; ch++) {
      const data = audio.getChannelData(ch)
      channelData.push(data)
      transferList.push(data.buffer) // Transfer the underlying ArrayBuffer
    }

    this.worker.postMessage({
      channels:   this.channels,
      length:     audio.length,
      channelData
    }, transferList)
  }
}
