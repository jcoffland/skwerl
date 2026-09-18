What mode the graph is in, and what becomes of it.  Only inside a compound or
while editing a library component -- at the top of a project there is no face to
lay out.

The pencil turns **Edit UI** on.  With it off the face is the live component:
its knobs work and the sound follows them.  With it on the same knobs are things
to move -- drag them around the face, drag more in from the graph, and set them
up in the inspector beside it.

Editing a library component adds a save and a close.  Save writes the entry back
to its library and closes the editor; close asks first if there is unsaved work,
since closing and discarding are not the same decision.

It sits over the graph rather than in the face panel because the mode is about
the graph: the panel can be scrolled away or left on another tab, and the mode
would still be on.
