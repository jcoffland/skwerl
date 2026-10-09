A stack of lanes, each a stretch of the arrangement with **clips** on it.
Several to a lane, each as long as it was made -- and a clip's length lives in
the clip, not in the song: a two-bar shape stays two bars long whatever the song
does around it.

- **Double-click** empty lane space to make a clip there.  It takes the room up to the next one, and starts flat at whatever the lane is already holding.
- **Drag** a clip's name strip to move it, along the lane or onto another one.
- **Drag** either end to change how long it runs.  Past the end of its curve the shape repeats, and a dashed line marks every repeat.
- Both snap to the grid AND to the edges of every other clip, on every lane.  **Alt** ignores the snap for one gesture.
- **Double-click** a clip's name strip to open it full size.  A sample opens wherever it is double-clicked; on a curve, a pattern or a sequence it writes a point, a note or an event.
- A curve's points, a pattern's notes and a sequence's events are edited right on the lane, with their editor's own gestures: **drag** one to move it, an end to resize it, **Shift** and **Ctrl** as there.  A sequence's events are as tall as they are struck.
- **Click** a clip to select it, **Ctrl-click** to add or remove one -- across lanes as well, the same rules the graph uses.  A drag on any selected clip moves all of them.  **Ctrl-click** on a point, a note or an event picks that instead and leaves the clips selected as they were.
- **Left** and **Right** move the selected clips one grid step, **Shift** one bar.
- **Ctrl-C**, **Ctrl-X** and **Ctrl-V** copy, cut and paste the selected clips.  A paste follows the pointer, the clips keeping their places against each other, until a click puts it down; **Esc** lets go of it.
- **Right-click** a clip for its menu: edit its curve full size, open one into it, save it, rename, clear, chop to size, cut, copy, paste, delete.  Over a point, a note or an event it removes that instead.  **New** and **Paste** from a menu follow the pointer as a paste does.
- **Save clip** on a sample writes its `.skwerl-samp`: the file it names and the regions it plays of it, as a page of JSON.  No audio goes into it.
- **Active**, in a clip's menu, switches that clip off and on -- the selected ones with it.  Off, it is greyed and the lane plays past it as it plays any gap.
- **Active**, in the menu on empty lane space, switches the whole **lane** off and on -- every picked lane with it.  Off, every one of its ports is zero, it is greyed on the face and here, and nothing on it can be moved or edited until it is switched back on from the same menu.
- **Fit to length** makes a clip exactly one time round of what it plays: as long as its loop, starting at the loop's start.  Every kind -- a curve's window, a pattern, a sequence, a sample's loop.  A clip that grows goes over what it grows onto, as any placement does; with several clips selected it fits them all.
- **Bounce** renders a sample -- one time round of its loop, regions and effects and all -- to a `.wav`, and points the clip at that file with nothing done to it.  The lane plays exactly what it played before; what is gone is the editing, which is the point.
- **Delete** removes every selected clip, or the selected points, notes or events where those are what is selected.
- Between clips the lane holds the last value it put out, drawn as the flat dashed line it is.  Before the first clip it puts out zero.

Clips may **overlap**: one moved, pasted or dropped onto another goes over it
and nothing under it is cut.  Where two overlap, the one that starts later is
the one heard and the one a click takes -- of two starting together, the one put
there last -- and an earlier one carries on past a shorter one on top of it.
Move the top one away and the other is whole again.  A header is lighter for
every clip stacked under it, and a clip being dragged is drawn over everything.
A clip made by a double-click only takes the room that is free.

The bar acts on the SELECTED clip -- click one to select it.

## part.tool

What the left button does on a lane: **Pointer** selects, moves and resizes;
**Time** spans time; **Draw** writes a clip; **Erase** deletes the one under it;
**Cut** splits one, showing the line it would cut on.  Draw drags a clip out to
the length you want.  **Time** slides a clip's PHASE -- the curve moves inside
it and the clip itself does not move at all.  `1`-`5` pick them, the same digits
the piano roll uses for the same five.

## part.label

What this LANE is called -- a clip has a name of its own, which its strip shows
and its menu changes.  It is the name its output port takes, so naming a
lane names the wire that comes off it.

- **Click** it to pick the lane, **Ctrl-click** to add it to the picked lanes or take it out, **Shift-drag** down the labels to add every lane it passes over.
- **Drag** it to move the lane -- every picked lane, where it is one of them, which close up together where they land.  Only where they are drawn changes: a lane keeps its ports and every wire on them.
- Dropped among a group's lanes, a lane joins the group.  Just below a group's last lane it joins when the pointer is over the indent and stays out of it left of that; over a group's band it goes above the group.
- **Ctrl-drag** COPIES the lane instead, into the place it is shown: a new lane holding everything this one does, with ports of its own and no wires yet.
- **Esc** cancels any of these.
- **Right-click** it for the lane's menu -- every picked lane's, where it is one of them; a lane that is not is picked first.  **Edit lane…** renames and colors it and sets how many notes its note clips may sound at once (several lanes get a color only), **Group lanes…** makes a group of them, **Remove from group** takes them out of theirs, and **Active** and **Delete** do what they say, all as one step to undo.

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
- **Right-click** it for the group's menu, picking the group first where it is not picked.  **Active** switches the whole group off and on -- each lane in it keeps its own Active, which counts again once the group is back on.  **Edit group…** names it and sets its color, which colors every lane in it too.  **Ungroup** leaves the lanes where they are, in no group; **Delete group** removes the lanes with it, their ports and their wires -- and every picked lane, where more are picked than the group.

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

## part.ruler

The song, in bars.  The strip along the top is the loop; the rest of it is the
play head and the view.

- **Click** below the strip to move the play head.
- **Drag** below the strip to move the view: up zooms in, down zooms out, and sideways scrolls -- what you grabbed stays under the pointer.
- **Double-click** to play from there.
- **Drag** in the strip to mark a loop region.
- **Drag** a region's end to move it, or its middle to move the whole loop.
- **Alt** ignores the snap for the gesture.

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
