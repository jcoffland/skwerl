A Harmonic Distortion at panel size: its document of curves, the editor for
them, and the controls that say how they are read.

## part.banks

Which document is on show, and how many there are.  Each bank is a document of
curves of its own: Open loads into the one on show, and the editor edits it.
Unwired, the bank on show is what plays, so switching is an edit and it undoes
like one; `bank` picks one while the patch runs, read from its first voice --
one document for the whole distortion, which changes over in a few
milliseconds' crossfade.

**+** adds a bank of one blank curve, **⧉** a copy of the one on show, and
**✕** deletes the one on show -- the last one is reset instead -- and the
bin deletes them all, after asking.

**▦** opens every document in a dialog, to pick, add, delete, reorder and
save several at once as one `.skwerl-wt`.  A file of several opened or dropped
goes in after the last bank.
