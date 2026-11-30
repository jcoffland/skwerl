// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// A resizable note on the patch: Markdown text in config.data.text, rendered on
// the face and edited in place with ctrl-click.  It has no ports and is not a
// sink, so the graph never reaches it and it never processes.
export default class Comment {
  static get config() {
    return {
      data:   {text: ''},
      state:  {note: {}},        // the element's name; the text itself is above

    }
  }
}
