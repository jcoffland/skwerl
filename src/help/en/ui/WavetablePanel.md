A Wavetable at panel size: the table on show, Open, the pencil that edits it,
and the oscillator's knobs.

## part.banks

Which bank is on show, and how many there are.  Each bank is a table of its
own: Open loads into the one on show and the pencil edits it.  Unwired, the
bank on show is what plays, so switching is an edit and it undoes like one;
`bank` picks one per voice while the patch runs.

**+** adds a bank of the default table, **⧉** a copy of the one on show, and
**✕** deletes the one on show -- the last one is reset instead -- and the
bin deletes them all, after asking.
