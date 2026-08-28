// A resizable note on the patch: Markdown text in config.data.text, rendered on
// the face and edited in place with ctrl-click.  It has no ports and is not a
// sink, so the graph never reaches it and it never processes.
export default class Comment {
  static get config() {
    return {
      name:   'Comment',
      cat:    'utility',
      width:  2,
      height: 1,
      resize: {minX: 1, minY: 1, maxX: 32, maxY: 32},
      data:   {text: ''},
      state:  {note: {}},        // the element's name; the text itself is above
      ui:     [{state: 'note', ui: 'comment', l: 0, t: 0, r: 0, b: 0}],
    }
  }
}
