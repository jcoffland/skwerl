Where a component's layout lives.

One `<Class>.json` per component -- `{name, cat, width, height, resize,
controls, ui}`, the same shape a class's own `face` key holds.  A class
declares what it IS (ports, state, data, strip count); this is everything
about how it LOOKS and what it is called (see src/engine/faces.js).

The two MERGE, key by key, with the file on top.  A file holds what the editor
writes -- the elements, the size, the resize range -- and the class goes on
owning what the editor cannot change, so a file that says nothing about
`controls` is not giving them up.

Machine-written: opening the face editor on a component and saving replaces the
whole file, so anything hand-added to one is lost on the next save.  What the
editor does not itself change it writes back as it found it.

No STRIP component has a file here, and none can: a strip's layout is a function
of the index and the count (`t: (i, n) => ...`), which data cannot hold.  Those
six keep a `face` key in the class, and the editor is not offered on one (see
App.canEditFace).

`width` and `height` are the size a NEW component of the type is given.  One
already on the grid keeps what it was dragged to -- laying its face out again
must not undo a resize (see faces.faceSize).

`ui: []` means nothing was designed: the ports get laid out automatically (see
autoFace).
