// The app's React, which activate() sets before anything renders. The JSX of this plugin
// compiles to React.createElement and imports React from here, so components and hooks run
// in the app's own React rather than a copy.
import type * as ReactNS from "react";

export let React: typeof ReactNS;

export function setReact(react: typeof ReactNS) {
  React = react;
}
