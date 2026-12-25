// What the web preview and the render check load in place of a package that needs native code: they can't run it,
// and failing there would stop the model from using a package the person asked for (it ships in the store build).
// Every export is the same stand-in, and it has to survive being handed to real React:
// - rendered as a component (React calls it as fn(props, undefined)) it shows its children, or nothing;
// - called any other way (Toast.show(...), useThing()) it returns another stand-in, so chains and destructuring don't throw;
// - the statics React looks for on a component (childContextTypes, getDerivedStateFromProps ...) are left undefined, or
//   React reports a legacy component, and `then` is undefined so an awaited call doesn't hang.
export const NATIVE_STUB = `
var NOT_THERE = { then: 1, prototype: 1, isReactComponent: 1, "$$typeof": 1, type: 1, render: 1, defaultProps: 1, propTypes: 1, contextType: 1, contextTypes: 1, childContextTypes: 1, getDerivedStateFromProps: 1, getDerivedStateFromError: 1 };
function make() {
  return new Proxy(function (props) {
    if (arguments.length === 2 && arguments[1] === undefined && props && typeof props === "object" && !Array.isArray(props)) {
      var children = props.children;
      if (Array.isArray(children)) return children.filter(function (c) { return typeof c !== "function"; });
      return typeof children === "function" || children === undefined ? null : children;
    }
    return make();
  }, {
    get: function (_, key) {
      if (key === "__esModule") return true;
      if (key === "displayName") return "NativeOnly";
      if (typeof key === "symbol" || key in NOT_THERE) return undefined;
      return make();
    },
    construct: function () { return make(); },
  });
}
module.exports = make();
`

/**
 * What the phone loads for a package Expo Go carries: the real module, and the stand-in if this preview app turns out
 * not to have it (the Tendril app lacks most of them, and a catalog entry could be wrong), so the app opens either way.
 */
export const guardedLoader = (spec: string) => `try {
  module.exports = require(${JSON.stringify(spec)});
} catch (error) {
  console.warn(${JSON.stringify(`[tendril] ${spec} isn't in this preview app, a stand-in runs instead:`)}, error && error.message);
${NATIVE_STUB}}
`
