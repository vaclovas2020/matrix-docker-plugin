// The Docker plugin for Matrix: a Docker view in the sidebar with the containers, images,
// volumes and networks of the machine where the workspace is.
import { DockerPanel } from "./DockerPanel";
import { ICONS } from "./icons";
import type { MatrixPluginAPI } from "./matrix";
import { React, setReact } from "./react";

/** The plugin's Tailwind build of src/styles.css, put in by scripts/build.mjs. */
declare const MDK_CSS: string;

export function activate(api: MatrixPluginAPI) {
  setReact(api.React);
  const style = document.createElement("style");
  style.dataset.plugin = api.pluginId;
  style.textContent = MDK_CSS;
  document.head.append(style);
  api.sidebar.registerView({
    id: "docker",
    title: "Docker",
    icon: ICONS.docker,
    render: () => <DockerPanel api={api} />,
  });
  return () => style.remove();
}
