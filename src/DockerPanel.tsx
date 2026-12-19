import type { ReactNode } from "react";
import {
  BUILTIN_NETWORKS,
  containerArgs,
  containersArgs,
  docker,
  groupContainers,
  imageRemoveArgs,
  loadSnapshot,
  logsCommand,
  networkRemoveArgs,
  projectLogsCommand,
  shellCommand,
  shortId,
  volumeRemoveArgs,
  type ComposeProject,
  type Container,
  type ContainerAction,
  type ImageGroup,
  type Listed,
  type Network,
  type Snapshot,
  type Volume,
} from "./docker";
import { ICONS } from "./icons";
import type { MatrixPluginAPI } from "./matrix";
import { React } from "./react";

/** How often the view lists everything again while it is shown. */
export const REFRESH_MS = 5000;

const STORE_KEY = "matrix-docker";

type SectionId = "containers" | "images" | "volumes" | "networks";

interface Prefs {
  collapsed: Partial<Record<SectionId, boolean>>;
  /** Compose projects folded in the Containers section, by name. */
  collapsedProjects: Record<string, boolean>;
  showStopped: boolean;
}

function readPrefs(): Prefs {
  try {
    const p = JSON.parse(localStorage.getItem(STORE_KEY) ?? "{}");
    return { collapsed: p.collapsed ?? {}, collapsedProjects: p.collapsedProjects ?? {}, showStopped: !!p.showStopped };
  } catch {
    return { collapsed: {}, collapsedProjects: {}, showStopped: false };
  }
}

/** The Docker view: what Docker has where the workspace is, and buttons to act on it. */
export function DockerPanel({ api }: { api: MatrixPluginAPI }) {
  const { SectionHeader, IconButton, Button } = api.ui;
  const { connId, where } = api.useWorkspace();
  // What the last listing gave, and for which connection.
  const [result, setResult] = React.useState<{ key: string; snapshot?: Snapshot; error?: string } | null>(null);
  const [prefs, setPrefs] = React.useState(readPrefs);
  // What is being done to, by key, so its buttons wait.
  const [busy, setBusy] = React.useState<Set<string>>(() => new Set());
  const requestRef = React.useRef(0);

  const load = React.useCallback(async () => {
    const n = ++requestRef.current;
    if (!connId) return;
    let next: NonNullable<typeof result>;
    try {
      next = { key: connId, snapshot: await loadSnapshot(api, where) };
    } catch (e) {
      next = { key: connId, error: e instanceof Error ? e.message : String(e) };
    }
    // A later listing, or another connection's, replaces this one.
    if (n === requestRef.current) setResult(next);
  }, [api, connId, where]);

  React.useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  const updatePrefs = (change: (p: Prefs) => Prefs) =>
    setPrefs((p) => {
      const next = change(p);
      localStorage.setItem(STORE_KEY, JSON.stringify(next));
      return next;
    });
  const toggle = (id: SectionId) => updatePrefs((p) => ({ ...p, collapsed: { ...p.collapsed, [id]: !p.collapsed[id] } }));
  const toggleProject = (name: string) =>
    updatePrefs((p) => ({ ...p, collapsedProjects: { ...p.collapsedProjects, [name]: !p.collapsedProjects[name] } }));

  /** Runs docker for the item with key, then lists everything again. */
  const act = async (key: string, args: string[]) => {
    setBusy((b) => new Set(b).add(key));
    try {
      await docker(api, args);
    } catch (e) {
      api.toast(e instanceof Error ? e.message : String(e), true);
    } finally {
      setBusy((b) => {
        const next = new Set(b);
        next.delete(key);
        return next;
      });
      void load();
    }
  };

  /** Asks first, then removes. */
  const remove = async (key: string, title: string, message: string, args: string[]) => {
    const choice = await api.confirm(title, message, [
      { id: "remove", label: "Remove", danger: true },
      { id: "cancel", label: "Cancel", primary: true },
    ]);
    if (choice === "remove") await act(key, args);
  };

  const containerAction = (c: Container, action: ContainerAction) => {
    const args = containerArgs(action, c.id);
    if (action !== "remove") return void act(`c:${c.id}`, args);
    const running = c.state === "running" || c.state === "paused" || c.state === "restarting";
    void remove(`c:${c.id}`, `Remove container ${c.name}?`, running ? "It is running: it will be stopped first." : "Its file changes are lost.", args);
  };

  /** Acts on every container of a project, the hidden stopped ones too. */
  const projectAction = (p: ComposeProject, action: ContainerAction) => {
    const args = containersArgs(action, p.containers.map((c) => c.id));
    if (action !== "remove") return void act(`p:${p.name}`, args);
    const n = p.containers.length;
    void remove(
      `p:${p.name}`,
      `Remove project ${p.name}?`,
      `${n === 1 ? "Its container is" : `Its ${n} containers are`} removed; running ones are stopped first. Its volumes and networks are kept.`,
      args,
    );
  };

  const openProjectLogs = (p: ComposeProject) =>
    void api.terminals.open({ command: projectLogsCommand(p.name), title: `${p.name} logs`, place: "editor", icon: "fileText", tag: "docker" });

  const openTerminal = (c: Container, kind: "logs" | "shell") =>
    void api.terminals.open({
      command: kind === "logs" ? logsCommand(c) : shellCommand(c),
      title: `${c.name} ${kind}`,
      place: "editor",
      icon: kind === "logs" ? "fileText" : "terminal",
      tag: "docker",
    });

  const current = result?.key === connId ? result : null;
  const snapshot = current?.snapshot;

  const section = <T,>(id: SectionId, title: string, listedItems: Listed<T> | undefined, body: (items: T[]) => ReactNode, count?: number, actions?: ReactNode) => {
    const collapsed = !!prefs.collapsed[id];
    const n = count ?? listedItems?.items?.length;
    return (
      <section key={id} aria-label={title}>
        <SectionHeader actions={!collapsed && actions}>
          <button type="button" className="mdk:flex mdk:items-center mdk:gap-1 mdk:uppercase" aria-expanded={!collapsed} onClick={() => toggle(id)}>
            <api.ui.Icon name={collapsed ? "chevronRight" : "chevronDown"} className="mdk:size-3" />
            {title}
            {n !== undefined && <span className="mdk:font-normal">({n})</span>}
          </button>
        </SectionHeader>
        {!collapsed &&
          (listedItems?.error ? (
            <p className="mdk:px-3 mdk:pb-2 mdk:text-danger mdk:select-text">{listedItems.error}</p>
          ) : listedItems?.items?.length ? (
            <ul className="mdk:pb-2">{body(listedItems.items)}</ul>
          ) : (
            <p className="mdk:px-3 mdk:pb-2 mdk:text-fg-muted">{id === "containers" && !prefs.showStopped ? "No running containers." : `No ${id}.`}</p>
          ))}
      </section>
    );
  };

  const containers = snapshot?.containers;
  const shownContainers: Listed<Container> | undefined =
    containers?.items && !prefs.showStopped ? { items: containers.items.filter((c) => c.state === "running" || c.state === "restarting" || c.state === "paused") } : containers;

  return (
    <div className="mdk:flex mdk:min-h-0 mdk:flex-1 mdk:flex-col">
      <SectionHeader actions={<IconButton icon="refresh" title="Refresh" onClick={() => void load()} disabled={!connId} />}>Docker on {where}</SectionHeader>
      {!connId ? (
        <p className="mdk:px-3 mdk:text-fg-muted">Open a folder to see Docker where it is.</p>
      ) : current?.error ? (
        <div className="mdk:mx-3 mdk:flex mdk:flex-col mdk:items-start mdk:gap-2">
          <p className="mdk:text-danger mdk:select-text">{current.error}</p>
          <Button onClick={() => void load()}>Retry</Button>
        </div>
      ) : !snapshot ? (
        <p className="mdk:px-3 mdk:text-fg-muted">Loading…</p>
      ) : (
        <div className="mdk:min-h-0 mdk:flex-1 mdk:overflow-auto mdk:pb-2">
          {section(
            "containers",
            "Containers",
            shownContainers,
            (items) => {
              const { projects, loose } = groupContainers(items);
              // A project's buttons act on all its containers, not only the ones shown.
              const all = new Map(groupContainers(containers?.items ?? []).projects.map((p) => [p.name, p]));
              const row = (c: Container, inProject?: boolean) => (
                <ContainerRow
                  key={c.id}
                  api={api}
                  c={c}
                  label={inProject ? c.service || c.name : undefined}
                  indent={inProject}
                  busy={busy.has(`c:${c.id}`) || (!!c.project && busy.has(`p:${c.project}`))}
                  onAction={containerAction}
                  onTerminal={openTerminal}
                />
              );
              return [
                ...projects.map((shown) => (
                  <ProjectRow
                    key={`p:${shown.name}`}
                    api={api}
                    project={all.get(shown.name) ?? shown}
                    collapsed={!!prefs.collapsedProjects[shown.name]}
                    busy={busy.has(`p:${shown.name}`)}
                    onToggle={() => toggleProject(shown.name)}
                    onAction={projectAction}
                    onLogs={openProjectLogs}
                  >
                    {shown.containers.map((c) => row(c, true))}
                  </ProjectRow>
                )),
                ...loose.map((c) => row(c)),
              ];
            },
            undefined,
            <IconButton
              icon={prefs.showStopped ? ICONS.eyeOff : ICONS.eye}
              title={prefs.showStopped ? "Hide stopped containers" : "Show stopped containers"}
              aria-pressed={prefs.showStopped}
              onClick={() => updatePrefs((p) => ({ ...p, showStopped: !p.showStopped }))}
            />,
          )}
          {section(
            "images",
            "Images",
            snapshot.images,
            (groups) => groups.map((g) => <ImageRow key={g.repository} api={api} group={g} busy={busy} onRemove={(ref, label) => void remove(`i:${ref}`, `Remove image ${label}?`, "Containers that use it must be removed first.", imageRemoveArgs(ref))} />),
            snapshot.images.items?.reduce((n, g) => n + g.tags.length, 0),
          )}
          {section("volumes", "Volumes", snapshot.volumes, (items) =>
            items.map((v) => (
              <VolumeRow key={v.name} api={api} v={v} busy={busy.has(`v:${v.name}`)} onRemove={() => void remove(`v:${v.name}`, `Remove volume ${v.name}?`, "Its data is lost.", volumeRemoveArgs(v.name))} />
            )),
          )}
          {section("networks", "Networks", snapshot.networks, (items) =>
            items.map((n) => (
              <NetworkRow key={n.id || n.name} api={api} n={n} busy={busy.has(`n:${n.name}`)} onRemove={() => void remove(`n:${n.name}`, `Remove network ${n.name}?`, "Containers still connected to it must be disconnected first.", networkRemoveArgs(n.name))} />
            )),
          )}
        </div>
      )}
    </div>
  );
}

const STATE_COLOURS: Record<string, string> = { running: "#3fb950", restarting: "#d29922", paused: "#d29922" };

const rowBase = "mdk:group mdk:flex mdk:items-center mdk:gap-2 mdk:py-1 mdk:pr-1 mdk:hover:bg-hover";
const rowClass = `${rowBase} mdk:pl-3`;
const actionsClass = "mdk:invisible mdk:flex mdk:shrink-0 mdk:items-center mdk:group-hover:visible mdk:focus-within:visible";

function ProjectRow({
  api,
  project,
  collapsed,
  busy,
  onToggle,
  onAction,
  onLogs,
  children,
}: {
  api: MatrixPluginAPI;
  /** The project with all its containers, the hidden ones too. */
  project: ComposeProject;
  collapsed: boolean;
  busy: boolean;
  onToggle: () => void;
  onAction: (p: ComposeProject, action: ContainerAction) => void;
  onLogs: (p: ComposeProject) => void;
  children: ReactNode;
}) {
  const { Icon, IconButton } = api.ui;
  const total = project.containers.length;
  const running = project.containers.filter((c) => c.state === "running").length;
  return (
    <li>
      <div className={rowClass} title={project.name}>
        <button type="button" className="mdk:flex mdk:min-w-0 mdk:flex-1 mdk:items-center mdk:gap-1.5" aria-expanded={!collapsed} onClick={onToggle}>
          <Icon name={collapsed ? "chevronRight" : "chevronDown"} className="mdk:size-3 mdk:shrink-0" />
          <Icon name={ICONS.compose} className="mdk:size-3.5 mdk:shrink-0 mdk:text-fg-muted" />
          <span className="mdk:min-w-0 mdk:truncate">{project.name}</span>
        </button>
        <span className="mdk:shrink-0 mdk:text-[11px] mdk:text-fg-muted">{running < total ? `${running}/${total} running` : total}</span>
        <span className={actionsClass}>
          {running ? (
            <IconButton icon={ICONS.stop} title="Stop" disabled={busy} onClick={() => onAction(project, "stop")} />
          ) : (
            <IconButton icon={ICONS.play} title="Start" disabled={busy} onClick={() => onAction(project, "start")} />
          )}
          <IconButton icon={ICONS.restart} title="Restart" disabled={busy} onClick={() => onAction(project, "restart")} />
          <IconButton icon="fileText" title="Logs" onClick={() => onLogs(project)} />
          <IconButton icon="trash" title="Remove" disabled={busy} onClick={() => onAction(project, "remove")} />
        </span>
      </div>
      {!collapsed && <ul>{children}</ul>}
    </li>
  );
}

function ContainerRow({
  api,
  c,
  label,
  indent,
  busy,
  onAction,
  onTerminal,
}: {
  api: MatrixPluginAPI;
  c: Container;
  /** What the row says in place of the container's name. */
  label?: string;
  /** Sits under a project's row. */
  indent?: boolean;
  busy: boolean;
  onAction: (c: Container, action: ContainerAction) => void;
  onTerminal: (c: Container, kind: "logs" | "shell") => void;
}) {
  const { IconButton } = api.ui;
  const running = c.state === "running";
  const tooltip = [c.name, c.image, c.status, c.ports].filter(Boolean).join("\n");
  return (
    <li className={indent ? `${rowBase} mdk:pl-7` : rowClass} title={tooltip}>
      <span className="mdk:size-1.5 mdk:shrink-0 mdk:rounded-full" style={{ backgroundColor: STATE_COLOURS[c.state] ?? "var(--color-fg-muted)" }} aria-label={c.state} />
      <span className="mdk:min-w-0 mdk:flex-1 mdk:truncate">
        {label ?? c.name}
        <span className="mdk:ml-1 mdk:text-[11px] mdk:text-fg-muted">{c.image}</span>
      </span>
      <span className={actionsClass}>
        {running ? (
          <IconButton icon={ICONS.stop} title="Stop" disabled={busy} onClick={() => onAction(c, "stop")} />
        ) : (
          <IconButton icon={ICONS.play} title="Start" disabled={busy} onClick={() => onAction(c, "start")} />
        )}
        <IconButton icon={ICONS.restart} title="Restart" disabled={busy} onClick={() => onAction(c, "restart")} />
        <IconButton icon="fileText" title="Logs" onClick={() => onTerminal(c, "logs")} />
        <IconButton icon="terminal" title="Shell" disabled={!running} onClick={() => onTerminal(c, "shell")} />
        <IconButton icon="trash" title="Remove" disabled={busy} onClick={() => onAction(c, "remove")} />
      </span>
    </li>
  );
}

function ImageRow({ api, group, busy, onRemove }: { api: MatrixPluginAPI; group: ImageGroup; busy: Set<string>; onRemove: (ref: string, label: string) => void }) {
  const { Icon } = api.ui;
  return (
    <li className="mdk:py-1 mdk:pr-1 mdk:pl-3">
      <div className="mdk:flex mdk:items-center mdk:gap-2" title={group.repository}>
        <Icon name={ICONS.image} className="mdk:size-3.5 mdk:text-fg-muted" />
        <span className="mdk:min-w-0 mdk:flex-1 mdk:truncate">{group.repository}</span>
      </div>
      <div className="mdk:mt-1 mdk:flex mdk:flex-wrap mdk:gap-1 mdk:pl-6">
        {group.tags.map((t) => (
          <span
            key={t.ref}
            className="mdk:group mdk:flex mdk:items-center mdk:gap-1 mdk:rounded mdk:bg-panel-2 mdk:px-1.5 mdk:text-[11px] mdk:ring-1 mdk:ring-line"
            title={[t.ref, shortId(t.id), t.size, t.created].filter(Boolean).join("\n")}
          >
            {t.tag}
            <span className="mdk:text-fg-muted">{t.size}</span>
            <button
              type="button"
              aria-label={`Remove ${t.ref}`}
              title="Remove"
              disabled={busy.has(`i:${t.ref}`)}
              className="mdk:text-fg-muted mdk:hover:text-fg mdk:disabled:opacity-40"
              onClick={() => onRemove(t.ref, group.repository === "<none>" ? t.tag : t.ref)}
            >
              <Icon name="close" className="mdk:size-3" />
            </button>
          </span>
        ))}
      </div>
    </li>
  );
}

function VolumeRow({ api, v, busy, onRemove }: { api: MatrixPluginAPI; v: Volume; busy: boolean; onRemove: () => void }) {
  const { Icon, IconButton } = api.ui;
  return (
    <li className={rowClass} title={v.name}>
      <Icon name="fileDatabase" className="mdk:size-3.5 mdk:text-fg-muted" />
      <span className="mdk:min-w-0 mdk:flex-1 mdk:truncate">{v.name}</span>
      <span className="mdk:shrink-0 mdk:text-[11px] mdk:text-fg-muted">{v.driver}</span>
      <span className={actionsClass}>
        <IconButton icon="trash" title="Remove" disabled={busy} onClick={onRemove} />
      </span>
    </li>
  );
}

function NetworkRow({ api, n, busy, onRemove }: { api: MatrixPluginAPI; n: Network; busy: boolean; onRemove: () => void }) {
  const { Icon, IconButton } = api.ui;
  const builtin = BUILTIN_NETWORKS.has(n.name);
  return (
    <li className={rowClass} title={[n.name, n.driver, n.scope].filter(Boolean).join("\n")}>
      <Icon name={ICONS.network} className="mdk:size-3.5 mdk:text-fg-muted" />
      <span className="mdk:min-w-0 mdk:flex-1 mdk:truncate">{n.name}</span>
      <span className="mdk:shrink-0 mdk:text-[11px] mdk:text-fg-muted">
        {n.driver}
        {n.scope && n.scope !== "local" ? ` · ${n.scope}` : ""}
      </span>
      {builtin ? (
        // Takes the Remove button's place, so the driver lines up with the other rows'.
        <span className="mdk:size-6 mdk:shrink-0" data-testid="no-remove" aria-hidden="true" />
      ) : (
        <span className={actionsClass}>
          <IconButton icon="trash" title="Remove" disabled={busy} onClick={onRemove} />
        </span>
      )}
    </li>
  );
}
