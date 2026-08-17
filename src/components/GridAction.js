export default class GridAction {
  constructor(grid) {this.grid = grid}
  onStart(e) {}
  onMove(e)  {}
  onEnd(e)   {}

  // Esc: put back whatever the action changed live, leaving no history behind.
  // Nothing to do for an action that only previews action-local state.
  onCancel() {}
}