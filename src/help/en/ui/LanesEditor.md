A stack of lanes, each a stretch of the arrangement with curve **clips** on it.
Several to a lane, never overlapping, each as long as it was made -- and a
clip's length lives in the clip, not in the song: a two-bar shape stays two bars
long whatever the song does around it.

- **Double-click** empty lane space to make a clip there.  It takes the room up to the next one, and starts flat at whatever the lane is already holding.
- **Drag** a clip's name strip to move it, along the lane or onto another one.
- **Drag** either end to change how long it runs.  Past the end of its curve the shape repeats, and a dashed line marks every repeat.
- Both snap to the grid AND to the edges of every other clip, on every lane.  **Alt** ignores the snap for one gesture.
- **Double-click** a clip's name strip to open it full size.  A note pattern or a sample opens wherever it is double-clicked; on a curve that adds a point, and on a sequence it resets a step.
- A sequence's steps are edited right on the lane, as a curve's points are.  The letter on its name strip says what they show; **click** it to switch.
- **Click** a clip to select it, **Ctrl-click** to add or remove one -- across lanes as well, the same rules the graph uses.  A drag on any selected clip moves all of them.
- **Right-click** a clip for its menu: edit its curve full size, open one into it, save it, rename, clear, chop to size, cut, copy, paste, delete.  Over a point it removes that point instead, and over a sequence's steps it erases them: there the menu is on the name strip.
- **Save clip** on a sample writes its `.skwerl-samp`: the file it names and the regions it plays of it, as a page of JSON.  No audio goes into it.
- **Active**, in a clip's menu, switches that clip off and on -- the selected ones with it.  Off, it is greyed and the lane plays past it as it plays any gap.
- **Active**, in the menu on empty lane space, switches the whole **lane** off and on -- every picked lane with it.  Off, every one of its ports is zero, it is greyed on the face and here, and nothing on it can be moved or edited until it is switched back on from the same menu.
- **Fit to length** makes a clip exactly one time round of what it plays: as long as its loop, starting at the loop's start.  Every kind -- a curve's window, a pattern, a sequence, a sample's loop.  A clip that grows overwrites what it grows onto, as any placement does; with several clips selected it fits them all.
- **Bounce** renders a sample -- one time round of its loop, regions and effects and all -- to a `.wav`, and points the clip at that file with nothing done to it.  The lane plays exactly what it played before; what is gone is the editing, which is the point.
- **Delete** removes every selected clip, or the selected points where points are what is selected.
- Between clips the lane holds the last value it put out, drawn as the flat dashed line it is.  Before the first clip it puts out zero.

A clip dropped on another **overwrites** what it lands on -- and one dropped
into the middle of another splits it in two.  Making a clip is the exception: it
never overwrites, it only takes the room that is free.

The bar acts on the SELECTED clip -- click one to select it.

## part.tool

What the left button does on a lane: **Pointer** selects, moves and resizes;
**Time** spans time; **Draw** writes a clip; **Erase** deletes the one under it;
**Cut** splits one, showing the line it would cut on.  Draw drags a clip out to
the length you want.  **Time** slides a clip's PHASE -- the curve moves inside
it and the clip itself does not move at all.  `1`-`5` pick them, the same digits
the piano roll uses for the same five.

## part.steps

- **Click** a step to set it to the height clicked, and **drag** up or down to change it.  A drag stays on the step it started on; a run or a slope across steps is drawn in the editor, with its Sweep mode.
- **Right-click** to erase a step: a rest in Velocity, a whole step in Length.
- **Double-click** a step to put it back.
- Every repeat shows the same sequence, so editing any of them edits them all.
- **Double-click** the name strip for the full step editor.
- Its ends are taken on the name strip: below it, the steps take every press.

## part.mode

What the clip's steps show and edit: **V** velocity, **L** length.  **Click** to
switch.  How the clip is looked at, so there is nothing to undo.

## part.label

What this LANE is called -- a clip has a name of its own, which its strip shows
and its menu changes.  It is the name its output port takes, so naming a
lane names the wire that comes off it.

- **Click** it to pick the lane, **Ctrl-click** to add it to the picked lanes or take it out, **Shift-drag** down the labels to add every lane it passes over.
- **Drag** it to move the lane -- every picked lane, where it is one of them, which close up together where they land.  Only where they are drawn changes: a lane keeps its ports and every wire on them.
- Dropped among a group's lanes, a lane joins the group.  Just below a group's last lane it joins when the pointer is over the indent and stays out of it left of that; over a group's band it goes above the group.
- **Ctrl-drag** COPIES the lane instead, into the place it is shown: a new lane holding everything this one does, with ports of its own and no wires yet.
- **Esc** cancels any of these.
- **Right-click** it for the lane's menu -- every picked lane's, where it is one of them.  **Edit lane…** renames and colors it (several lanes get a color only), **Group lanes…** makes a group of them, **Remove from group** takes them out of theirs, and **Active** and **Delete** do what they say, all as one step to undo.

A lane's color tints this label and the name strip of every clip on it; **No
color** leaves it grey.

Here and nowhere else: the face shows the name but does not take one, and
shows what the lane DRIVES where it has not been given one.

## part.group

A GROUP of lanes: its name, in its color, over the lanes in it and down their
left side -- they are indented onto it.  Down the side is the group too.

- **Click** the box to fold the group down to this band, which then shows its lanes in little -- a line per clip -- and again to open it.  Folding changes only how the stack is drawn, so there is nothing to undo.
- **Click** the band to pick every lane in the group; **Ctrl-click** adds them to the picked lanes or takes them out.
- **Drag** it to move the whole group.  It goes between other lanes and groups, never into one: past one once its leading edge is past that one's middle.
- **Right-click** it for the group's menu.  **Active** switches the whole group off and on -- each lane in it keeps its own Active, which counts again once the group is back on.  **Edit group…** names it and sets its color, which colors every lane in it too.  **Ungroup** leaves the lanes where they are, in no group; **Delete group** removes the lanes with it, their ports and their wires.

A group is made from the lane menu (**Group lanes…**) and goes when its last
lane leaves it.

## tool.snap

Points, the play head and the loop region all land on the grid beside it.
**Alt** ignores it for one gesture, wherever it is dragged.

## part.snap

What that grid is: the bar, or a note division of it.

## tool.fit

Shows the Lanes from its start to the end of its last clip, and sizes the lanes
so all of them are in the window.  Zooming out reaches as far again past the
end, for room to drag a clip into; it does not make the Lanes any longer.

## tool.zoom

Taller or shorter lanes.  **Ctrl-Shift-wheel** does the same.

## part.readout

Where the pointer is, and what the lane under it is worth there.

## part.fold

**Click** it to fold the lane down to a thin row of its clips' name strips, and
again to open it.  A folded lane's clips can still be picked and moved by their
strips; what is in them is edited once the lane is open again.  Folding changes
only how the stack is drawn, so there is nothing to undo.

## part.add

Adds a lane at the bottom.  The component grows to fit it, pushing whatever is
below it out of the way -- or, where nothing can move, says there is no room.
A lane is deleted from its menu.

## part.all

The two boxes above the labels: **−** folds every lane and every group, **+**
opens them all again.
Like folding one, it changes only how the stack is drawn, so there is nothing
to undo.

## tool.kind

What the **Draw** tool makes: a curve, a sequence, a note pattern or a sample.
It is on the toolbar while Draw is the tool.

The clip menu on empty lane offers all four by name as well, which is the way
round that does not need this set first.

A lane takes all four and may hold more than one kind at once, so this is not a
setting on the LANE -- it is what the next clip you draw will be.

Dropping a file on a lane ignores it: what lands is a clip of whatever kind the
file is.
