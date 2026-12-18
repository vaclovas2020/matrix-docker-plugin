// The Docker plugin for Matrix: a Docker view in the sidebar with the containers, images,
// volumes and networks of the machine where the workspace is.
import { DockerPanel } from "./DockerPanel";
import { ICONS } from "./icons";
import type { MatrixPluginAPI } from "./matrix";
import { React, setReact } from "./react";

// What the app's Tailwind build lacks.
const CSS = `
.mdk-actions:focus-within { visibility: visible; }
.mdk-count { font-weight: 400; }
`;

export function activate(api: MatrixPluginAPI) {
  setReact(api.React);
  const style = document.createElement("style");
  style.dataset.plugin = api.pluginId;
  style.textContent = CSS;
  document.head.append(style);
  api.sidebar.registerView({
    id: "docker",
    title: "Docker",
    icon: ICONS.docker,
    render: () => <DockerPanel api={api} />,
  });
  return () => style.remove();
}
