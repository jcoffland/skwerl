A Convolution Reverb at panel size: the impulse it plays with the region that
trims it, Open, and the reverb's controls.

## part.banks

Which impulse is on show, and how many there are.  Each bank is an impulse
response of its own: Open loads into the one on show, and the plot shows it.
Unwired, the bank on show is what plays, so switching is an edit and it undoes
like one; `bank` picks one while the patch runs, read from its first voice --
one impulse for the whole reverb, which changes over without a click.

**+** adds an empty bank, **⧉** a copy of the one on show, and **✕** deletes
the one on show -- the last one is reset instead -- and the bin deletes them
all, after asking.

**▦** opens every impulse in a dialog, to pick, add, delete, reorder and save
several at once as one `.skwerl-samp`.  A file of several opened or dropped
goes in after the last bank.
