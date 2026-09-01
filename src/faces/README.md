Faces the editor wrote.

One `<Class>.json` per component whose layout was DESIGNED rather than
declared -- `{width, height, ui: [...]}`, in the shape a class's own `ui` has.
A file here wins over what the class says (see src/engine/faces.js).

Machine-written: opening the face editor on a component and saving replaces the
whole file, so anything hand-added to one is lost on the next save.  What a
class still owns -- its ports, its state, its `controls`, its strips -- stays in
the class.
