export default class AudioSink {
  static get config() {
    return {
      name:   'Sink',
      cat:    'i/o',
      sink:   true,
      width:  1,
      height: 1,
      inputs: {audio: {type: 'audio'}},
      ui: [{ui: 'icon', name: 'Volume2'}],
    }
  }


  process(inputs, outputs, ctx) {}
}
