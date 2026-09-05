The face a component shows: what is on it, where each element sits, and which
edges it holds to when the component is resized.

- **Drag** an element to move it, its corner grip to resize it.
- **Drag** empty face to select a region, **Ctrl-click** to add or remove one.
- **Drag** a port or a control out of the graph below onto the face to add it.
- **Drag** the empty canvas below to pick several, **Ctrl-click** to toggle one; dragging any of them brings the lot, laid out as they sit.
- **Delete** removes the selected elements.

## tool.add-panel

A panel behind a group of elements.  It binds nothing -- it is there to say
which knobs belong together.

## tool.add-label

A word on the face.  Binds nothing either.

## tool.add-icon

A picture on the face.  Which one is picked in the inspector, by looking at
them rather than by naming one.  It fills its box, so drag it to the size it
should read at.

## tool.add-el

An element for one of this component's own ports, picked from a list of the
ones that have none yet.

## tool.arrange

Lays every element out from scratch, in port order.  A starting point for a
class that has no face yet, not a tidy-up: it replaces the layout.

## tool.in-face

Align and distribute within the FACE rather than within the selection -- so one
element can be centred on the component, and a row spread across its width.

## tool.align

Lines the selection up on one edge, or on its middle.

## tool.distribute

Even gaps between three or more elements, along one axis.

## tool.pack

The opposite of distribute: takes the gaps out, leaving the selection touching.

## tool.anchor

Which face edges the selection is attached to, which is what decides where it
goes when the component is resized.  One edge of an axis holds it there; both
make the span its size.

An element is attached to one edge of an axis or to two, never to none -- so
pressing the last one of an axis does nothing, and the icon stays lit to say
why.

## tool.order

A face draws in order, so where an element sits in it is whether it is behind
its group or over it.

## tool.remove

Removes the selected elements from the face.  On a compound the endpoint inside
is untouched -- what goes is the way to reach it from outside.
