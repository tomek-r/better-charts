// jsdom draws nothing: it answers `getContext` with null and prints a notice each time. This keeps the answer
// without the notice; drawing itself is checked by the browser tests.
if (typeof HTMLCanvasElement !== 'undefined') {
  HTMLCanvasElement.prototype.getContext = () => null;
}
