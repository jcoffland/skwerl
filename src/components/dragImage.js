// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The browser's own drag image is a snapshot of the dragged element composited
// onto an opaque surface, so a transparent element comes out with a white box
// behind it.  Hide it with a 1x1 transparent GIF and let the drop target draw
// the preview itself (Grid does it for palette drops, FaceEditor for face
// elements), which also previews at the size and scale the drop will land at.
const transparentImg = new Image()
transparentImg.src = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///' +
  'yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'


export const hideDragImage = e => e.dataTransfer.setDragImage(transparentImg, 0, 0)
