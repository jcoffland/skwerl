The transport, the tempo, and what applies to the whole project.

## part.menu

The project's own file: new, open, save, and the workspace as a whole.

## tool.new-project

An empty project.  Anything unsaved is asked about first.

## tool.open-project

A project from the library, in place of the one loaded.

## tool.recover-project

Work no tab has open: a project left unsaved when its tab or the browser was
closed.  Pick one to carry on where it was left, undo and all.

## tool.save-project

Saves back over the project you opened, with no questions asked -- it is the
one you are working on.  A project that has never been saved asks where to put
it, once.  Each save is kept as a version (**History**).  A project opened
from someone's link is saved as your own copy of it: a remix.  **Ctrl-S**.

## tool.save-project-as

Saves under another name, or somewhere else, in the media browser.  From then
on that is the project Save writes to.  **Ctrl-Shift-S**.

Getting a `.skwerl` on or off the disk is Import and Export in that same
browser.

## tool.revert-project

Throws away everything since the last save and opens the project as it was
saved.  Asked about first.

## tool.upgrade-all

A component placed from a library is a copy of it, and stays as it was when
placed: a library changing never changes your song.  This brings every copy in
the graph you are looking at up to its library entry as it is now, keeping
what you set on each.  One step, so Undo takes it back.  Only those copies --
not what is inside them.

## tool.compact-project

Deletes the project's undo history and every saved version of it but the last,
for good.

## tool.import-project

Loads a `.skwerl` from disk in place of the project loaded.  It is not put in
the library, so it starts out unsaved: the first Save asks where it goes.

## tool.export-project

Writes the project loaded to a `.skwerl` on disk, with every sample and table
it uses, so it opens anywhere.

## tool.export-space

Writes everything -- projects, libraries, media, recordings -- to one file, to
move to another machine or keep as a backup.

## tool.import-space

Reads one back.  The dialog offers what the file holds, so a workspace can be
brought in whole or a part at a time.

## tool.render-song

Renders the song faster than real time and puts the result in the library.  Use
`length` and `loop` in the Project tab to say where it ends.

## tool.open-settings

Audio device, buffer size, MIDI, and the rest of what is not a project setting.

## tool.sign-in

Signs in to the Skwerl server with an account you already have elsewhere, such
as Google.  Only there when a server is.

## part.account

The account you are signed in as.  Its menu says who that is, shows how much
of its room is used and what you have shared (**Storage…**), and signs out.
While you are signed in, your library is kept in step with the account's, on
every browser you sign in to.

## tool.open-about

Version and credits.

## tool.clear-history

Throws away the undo and redo stacks.  The project itself is untouched, and the
step that emptied them cannot be undone.

## tool.play-pause

Plays, or pauses without giving up what the patch has built up -- an envelope
mid-release, a delay line, a reverb tail.  **Space** does the same from
anywhere.

A recording spans one play-to-stop session, so pausing holds the take open and
resumes with none of the pause in it.

## tool.stop-audio

Stops and rewinds to the start.  The graph gives up everything it was holding,
which is also what makes this the way out of a patch that has run away with
itself.

Once stopped it is the rewind alone, live again as soon as the transport is
scrubbed away from the top.

## part.level

How much of each audio block the engine is using.  Near the top means dropouts
are close: what does not finish inside a block is a gap in the sound.

## part.bpm

Tempo, in beats per minute.  A BPM Out component can own it instead, in which
case this follows the graph.

## part.timesig

Beats to the bar, and what a beat is.  It decides where a bar line falls in
every ruler, lane and sequencer.

## part.record

How long the current take is.  Recording runs whenever the engine does, so every
session is captured and kept in Recordings -- nothing has to be armed.

## tool.undo

Steps the project's own history: components, wires, values, faces.  **Ctrl-Z**.

An editor -- the piano roll, the wave editor -- takes the keyboard while it is
being worked in, so Ctrl-Z there steps only its own changes.  From here,
everything done in one visit to an editor is one step.

## tool.redo

Forward again, until the next edit replaces what was undone.  **Ctrl-Y**.

## tool.snap

Zooms the graph to fit everything in it.  **Ctrl-0**.

## tool.toggle-profile

Measures what each component costs and shows it in the Inspector, with a ring
round the ones that spike.  Measuring is not free -- leave it off unless a
reading is what you are after.

## part.project

The loaded project's name.  The Save button beside undo is lit while there are
changes not written to the library yet.

A project opened from a link says who shared it.  It plays and can be changed
like any other, but it is not yours: nothing of it goes into your library, and
opening anything else leaves it.  **Save** on it is **Remix**, signed in: the
project becomes yours, with your changes, and what it uses of the sharer's is
kept for it in your account -- counted against your space, and there for it
even if the sharer deletes theirs.
