A PM-6 at panel size: the preset the bank on show plays -- its algorithm, a
strip per operator with what it plays, how loud and its envelope drawn as it
plays, the selected operator's other settings, the LFO and the pitch envelope
-- with Open, the pencil that edits it, the banks and `bright`.  Values are in
dB, ms, Hz and cents, times at middle C; hover one for the DX7's own number.

## part.banks

Which bank is on show, and how many there are.  Each bank plays one preset:
Open loads into the one on show and the pencil edits it.  Unwired, the bank on
show is what plays, so switching is an edit and it undoes like one; `bank`
picks one per note while the patch runs.

**+** adds a bank of INIT VOICE, **⧉** a copy of the one on show, and **✕**
deletes the one on show -- the last one is reset instead -- and the bin
deletes them all, after asking.

**▦** opens every preset in a dialog, to pick, add, delete, reorder and save
several at once.  What is saved is the presets themselves, one `.skwerl-pm6`
-- which Export can write as a DX7 `.syx` -- and opened again, its banks
point into it.  A file of several presets, or several files picked or dropped
together, go in after the last bank, each named as its preset is.

## tool.edit

Edits the preset on show.  Every change is heard on this PM-6 as it is made,
on a held note too; nothing goes into the project until it is saved.
