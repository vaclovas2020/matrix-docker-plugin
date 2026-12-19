// Talks to Docker where the workspace is, through the docker command line: what is there
// (containers, images, volumes and networks), what to do to it, and what to run in a terminal.
import type { MatrixPluginAPI } from "./matrix";

export interface Container {
  id: string;
  name: string;
  image: string;
  /** running, paused, exited, created, restarting, removing or dead. */
  state: string;
  /** Docker's own words, e.g. "Up 2 hours" or "Exited (0) 3 days ago". */
  status: string;
  ports: string;
  /** The Docker Compose project it belongs to, if any. */
  project?: string;
  /** Its service in that project. */
  service?: string;
}

/** A Docker Compose project: the containers labelled with its name. */
export interface ComposeProject {
  name: string;
  containers: Container[];
}

export interface ImageTag {
  /** The tag, or the short ID of an image without one. */
  tag: string;
  id: string;
  size: string;
  created: string;
  /** What `docker image rm` takes: repository:tag, or the ID of an untagged image. */
  ref: string;
}

export interface ImageGroup {
  /** The repository, or "<none>" for images without one. */
  repository: string;
  tags: ImageTag[];
}

export interface Volume {
  name: string;
  driver: string;
}

export interface Network {
  id: string;
  name: string;
  driver: string;
  scope: string;
}

/** One kind of thing Docker lists: the items, or why they couldn't be listed. */
export type Listed<T> = { items: T[]; error?: undefined } | { items?: undefined; error: string };

export interface Snapshot {
  containers: Listed<Container>;
  images: Listed<ImageGroup>;
  volumes: Listed<Volume>;
  networks: Listed<Network>;
}

/** The networks every Docker host has, which can't be removed. */
export const BUILTIN_NETWORKS = new Set(["bridge", "host", "none"]);

// Where Docker Desktop, OrbStack, Colima and Homebrew put docker, in case the login shell's
// PATH lacks them.
const PATH_PREFIX = 'PATH="$PATH:$HOME/.docker/bin:$HOME/.orbstack/bin:/usr/local/bin:/opt/homebrew/bin"; export PATH; ';

const MARK = "@@matrix-docker";

const SECTIONS = {
  containers: "docker ps -a --no-trunc --format '{{json .}}'",
  images: "docker images --format '{{json .}}'",
  volumes: "docker volume ls --format '{{json .}}'",
  networks: "docker network ls --no-trunc --format '{{json .}}'",
} as const;

type Section = keyof typeof SECTIONS;

/** The script that lists everything in one run: each listing, then a line with its status. */
export function listScript(): string {
  return (
    PATH_PREFIX +
    Object.entries(SECTIONS)
      .map(([name, cmd]) => `${cmd} 2>&1; echo "${MARK} ${name} $?"`)
      .join("; ")
  );
}

/** What docker printed for one listing, and its exit status. */
interface RawSection {
  code: number;
  rows: Record<string, unknown>[];
  /** The lines that aren't JSON: warnings, or the error. */
  text: string;
}

/** Splits the output of listScript() by listing. */
export function splitSections(out: string): Partial<Record<Section, RawSection>> {
  const sections: Partial<Record<Section, RawSection>> = {};
  let rows: Record<string, unknown>[] = [];
  let text: string[] = [];
  for (const line of out.split("\n")) {
    if (line.startsWith(MARK + " ")) {
      const [, name, code] = line.split(" ");
      if (name in SECTIONS) sections[name as Section] = { code: Number(code), rows, text: text.join("\n").trim() };
      rows = [];
      text = [];
      continue;
    }
    const row = line.startsWith("{") ? parseRow(line) : null;
    if (row) rows.push(row);
    else if (line.trim()) text.push(line);
  }
  return sections;
}

function parseRow(line: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(line);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** A field as text. Podman's docker gives some fields as lists. */
function str(row: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const v = row[key];
    if (Array.isArray(v)) return v.join(", ");
    if (v !== undefined && v !== null && v !== "") return String(v);
  }
  return "";
}

/**
 * A container's labels. Docker gives them as "a=1,b=2", Podman as an object. A piece without
 * "=" belongs to the value before it: Compose's config_files label can hold commas.
 */
export function parseLabels(v: unknown): Record<string, string> {
  const labels: Record<string, string> = {};
  if (typeof v === "string") {
    let last: string | null = null;
    for (const piece of v.split(",")) {
      const eq = piece.indexOf("=");
      if (eq > 0) {
        last = piece.slice(0, eq);
        labels[last] = piece.slice(eq + 1);
      } else if (last !== null) {
        labels[last] += "," + piece;
      }
    }
  } else if (v && typeof v === "object" && !Array.isArray(v)) {
    for (const [k, val] of Object.entries(v)) if (val !== undefined && val !== null) labels[k] = String(val);
  }
  return labels;
}

export function parseContainer(row: Record<string, unknown>): Container {
  const status = str(row, "Status");
  let state = str(row, "State").toLowerCase();
  if (!state) state = /^up\b/i.test(status) ? (/paused/i.test(status) ? "paused" : "running") : "exited";
  const labels = parseLabels(row.Labels);
  const c: Container = {
    id: str(row, "ID", "Id"),
    name: str(row, "Names", "Name").replace(/^\//, ""),
    image: str(row, "Image"),
    state,
    status,
    ports: str(row, "Ports"),
  };
  const project = labels["com.docker.compose.project"];
  if (project) {
    c.project = project;
    c.service = labels["com.docker.compose.service"] || undefined;
  }
  return c;
}

/** Containers by Compose project, sorted, and the ones in no project in their own order. */
export function groupContainers(cs: Container[]): { projects: ComposeProject[]; loose: Container[] } {
  const projects = new Map<string, Container[]>();
  const loose: Container[] = [];
  for (const c of cs) {
    if (c.project) projects.set(c.project, [...(projects.get(c.project) ?? []), c]);
    else loose.push(c);
  }
  return {
    projects: [...projects]
      .map(([name, containers]) => ({
        name,
        containers: containers.sort((a, b) => (a.service ?? "").localeCompare(b.service ?? "") || a.name.localeCompare(b.name)),
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    loose,
  };
}

export const shortId = (id: string) => id.replace(/^sha256:/, "").slice(0, 12);

/** Images by repository, sorted, with the untagged ones last. */
export function groupImages(rows: Record<string, unknown>[]): ImageGroup[] {
  const groups = new Map<string, ImageTag[]>();
  for (const row of rows) {
    const repository = str(row, "Repository") || "<none>";
    const tag = str(row, "Tag") || "<none>";
    const id = str(row, "ID", "Id");
    const tagged = repository !== "<none>" && tag !== "<none>";
    const entry: ImageTag = {
      tag: tagged ? tag : shortId(id),
      id,
      size: str(row, "Size"),
      created: str(row, "CreatedSince"),
      ref: tagged ? `${repository}:${tag}` : id,
    };
    groups.set(repository, [...(groups.get(repository) ?? []), entry]);
  }
  return [...groups]
    .map(([repository, tags]) => ({ repository, tags }))
    .sort((a, b) => Number(a.repository === "<none>") - Number(b.repository === "<none>") || a.repository.localeCompare(b.repository));
}

export const parseVolume = (row: Record<string, unknown>): Volume => ({ name: str(row, "Name"), driver: str(row, "Driver") });

export const parseNetwork = (row: Record<string, unknown>): Network => ({
  id: str(row, "ID", "Id"),
  name: str(row, "Name"),
  driver: str(row, "Driver"),
  scope: str(row, "Scope"),
});

/** A readable message for what a failed docker command printed. */
export function friendlyError(text: string, code: number, where: string): string {
  if (code === 127 || /docker: (command )?not found/i.test(text)) return `Docker isn't installed on ${where}.`;
  // Podman's docker says "Cannot connect to Podman" when its machine or service is stopped.
  if (/cannot connect to the docker daemon|is the docker daemon running|error during connect|cannot connect to podman/i.test(text)) {
    return `Docker isn't running on ${where}.`;
  }
  if (/permission denied.*docker\.sock/i.test(text)) return `You aren't allowed to use Docker on ${where}: ${text}`;
  return text || `docker failed with exit status ${code}`;
}

function listed<T>(raw: RawSection | undefined, where: string, parse: (rows: Record<string, unknown>[]) => T[]): Listed<T> {
  if (!raw) return { error: "Docker didn't answer." };
  if (raw.code !== 0) return { error: friendlyError(raw.text, raw.code, where) };
  return { items: parse(raw.rows) };
}

/** Lists everything Docker has where the workspace is. It rejects when Docker can't be used at all. */
export async function loadSnapshot(api: MatrixPluginAPI, where: string): Promise<Snapshot> {
  const res = await api.exec("sh", ["-c", listScript()], { timeout: 30_000 });
  const raw = splitSections(res.stdout);
  if (res.code !== 0 && !raw.containers) throw new Error(friendlyError((res.stderr || res.stdout).trim(), res.code, where));
  // When Docker is missing or stopped, every listing says so: say it once.
  const first = raw.containers;
  if (first && first.code !== 0) {
    const message = friendlyError(first.text, first.code, where);
    if (message.startsWith("Docker isn't")) throw new Error(message);
  }
  return {
    containers: listed(raw.containers, where, (rows) => rows.map(parseContainer)),
    images: listed(raw.images, where, groupImages),
    volumes: listed(raw.volumes, where, (rows) => rows.map(parseVolume)),
    networks: listed(raw.networks, where, (rows) => rows.map(parseNetwork)),
  };
}

/** Runs docker with args, and rejects with what it printed when it fails. */
export async function docker(api: MatrixPluginAPI, args: string[]): Promise<void> {
  const res = await api.exec("sh", ["-c", PATH_PREFIX + 'exec docker "$@"', "docker", ...args], { timeout: 120_000 });
  if (res.code !== 0) throw new Error(friendlyError((res.stderr || res.stdout).trim(), res.code, api.workspace().where));
}

export type ContainerAction = "start" | "stop" | "restart" | "remove";

export function containersArgs(action: ContainerAction, ids: string[]): string[] {
  return action === "remove" ? ["rm", "-f", ...ids] : [action, ...ids];
}

export const containerArgs = (action: ContainerAction, id: string) => containersArgs(action, [id]);

export const imageRemoveArgs = (ref: string) => ["image", "rm", ref];
export const volumeRemoveArgs = (name: string) => ["volume", "rm", name];
export const networkRemoveArgs = (name: string) => ["network", "rm", name];

/** Quotes a word for the shell a terminal runs. */
export function shellQuote(s: string): string {
  return /^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`;
}

/** What a terminal types to follow a container's log. */
export const logsCommand = (c: Container) => `docker logs -f --tail 200 ${shellQuote(c.name || c.id)}`;

/** What a terminal types to follow the logs of every service of a Compose project. */
export const projectLogsCommand = (name: string) => `docker compose -p ${shellQuote(name)} logs -f --tail 200`;

/** What a terminal types to open a shell in a container: bash when it has it, else sh. */
export const shellCommand = (c: Container) =>
  `docker exec -it ${shellQuote(c.name || c.id)} sh -c 'command -v bash >/dev/null && exec bash || exec sh'`;
