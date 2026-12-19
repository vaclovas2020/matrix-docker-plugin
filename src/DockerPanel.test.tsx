import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import * as ReactNS from "react";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DockerPanel, REFRESH_MS } from "./DockerPanel";
import { activate } from "./index";
import type { ExecResult, MatrixPluginAPI, Workspace } from "./matrix";
import { React, setReact } from "./react";
import { j, listing } from "./test/fixtures";

setReact(ReactNS);

const ok = (stdout: string): ExecResult => ({ code: 0, stdout, stderr: "" });

const LISTING = listing({
  containers: [
    [
      j({ ID: "c-web", Names: "web", Image: "nginx:1", State: "running", Status: "Up 2 hours", Ports: "80/tcp" }),
      j({ ID: "c-old", Names: "old", Image: "busybox", State: "exited", Status: "Exited (0) 2 days ago" }),
      j({ ID: "c-api", Names: "shop-api-1", Image: "shop-api", State: "running", Labels: "com.docker.compose.project=shop,com.docker.compose.service=api" }),
      j({ ID: "c-db", Names: "shop-db-1", Image: "postgres", State: "exited", Labels: "com.docker.compose.project=shop,com.docker.compose.service=db" }),
    ],
    0,
  ],
  images: [[j({ Repository: "nginx", Tag: "1", ID: "i1", Size: "50MB" }), j({ Repository: "<none>", Tag: "<none>", ID: "sha256:0123456789abcdef" })], 0],
  volumes: [[j({ Name: "data", Driver: "local" })], 0],
  networks: [[j({ ID: "n1", Name: "bridge", Driver: "bridge", Scope: "local" }), j({ ID: "n2", Name: "app", Driver: "overlay", Scope: "swarm" })], 0],
});

function makeAPI(ws: Partial<Workspace> = {}) {
  const workspace: Workspace = { connId: "c1", root: "/repo", remote: true, where: "me@box", ...ws };
  const api = {
    apiVersion: 1,
    pluginId: "docker",
    React: ReactNS,
    ui: {
      Icon: ({ name }: { name: string }) => <svg data-icon={name} />,
      IconButton: ({ icon, title, ...rest }: { icon: string; title: string } & ButtonHTMLAttributes<HTMLButtonElement>) => (
        <button type="button" data-icon={icon} title={title} aria-label={title} {...rest} />
      ),
      Button: ({ children, ...rest }: { children: ReactNode } & ButtonHTMLAttributes<HTMLButtonElement>) => (
        <button type="button" {...rest}>
          {children}
        </button>
      ),
      SectionHeader: ({ children, actions }: { children: ReactNode; actions?: ReactNode }) => (
        <div>
          {children}
          {actions}
        </div>
      ),
    },
    useWorkspace: () => workspace,
    workspace: () => workspace,
    sidebar: { registerView: vi.fn<MatrixPluginAPI["sidebar"]["registerView"]>(() => () => {}) },
    terminals: { open: vi.fn<MatrixPluginAPI["terminals"]["open"]>(async () => {}) },
    exec: vi.fn<MatrixPluginAPI["exec"]>(async (_cmd, args = []) => (args[1]?.includes("@@matrix-docker") ? ok(LISTING) : ok(""))),
    toast: vi.fn<MatrixPluginAPI["toast"]>(),
    confirm: vi.fn<MatrixPluginAPI["confirm"]>(async () => "remove"),
  };
  return api satisfies MatrixPluginAPI;
}

/** The docker arguments of the actions the panel ran. */
const actions = (api: ReturnType<typeof makeAPI>) => api.exec.mock.calls.filter(([, args = []]) => !args[1]?.includes("@@matrix-docker")).map(([, args = []]) => args.slice(3));

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("shows running containers, images with their tags, volumes and networks", async () => {
  const api = makeAPI();
  render(<DockerPanel api={api} />);
  expect(screen.getByText("Loading…")).toBeTruthy();
  await screen.findByText("web");
  expect(screen.getByText("Docker on me@box")).toBeTruthy();
  // Stopped containers are left out until asked for.
  expect(screen.queryByText("old")).toBeNull();
  const images = screen.getByRole("region", { name: "Images" });
  expect(within(images).getByText("nginx")).toBeTruthy();
  expect(within(images).getByText("(2)")).toBeTruthy();
  expect(within(images).getByText("0123456789ab")).toBeTruthy();
  expect(screen.getByText("data")).toBeTruthy();
  expect(screen.getByText("overlay · swarm")).toBeTruthy();
  // The built-in networks can't be removed.
  const networks = screen.getByRole("region", { name: "Networks" });
  expect(within(networks).getAllByTitle("Remove")).toHaveLength(1);
  // Their row keeps the button's space, so the driver lines up with the other rows'.
  const bridge = within(networks).getByText("bridge", { selector: "span.mdk\\:truncate" }).closest("li")!;
  expect(within(bridge).getByTestId("no-remove").className).toContain("size-6");
});

it("shows stopped containers when asked, and remembers it", async () => {
  const api = makeAPI();
  render(<DockerPanel api={api} />);
  await screen.findByText("web");
  fireEvent.click(screen.getByTitle("Show stopped containers"));
  expect(screen.getByText("old")).toBeTruthy();
  expect(JSON.parse(localStorage.getItem("matrix-docker")!).showStopped).toBe(true);
  fireEvent.click(screen.getByTitle("Hide stopped containers"));
  expect(screen.queryByText("old")).toBeNull();
});

it("groups Compose containers under their project, before the others", async () => {
  const api = makeAPI();
  render(<DockerPanel api={api} />);
  const containers = await screen.findByRole("region", { name: "Containers" });
  const shop = within(containers).getByRole("button", { name: "shop" }).closest("li")!;
  expect(within(shop).getByText("1/2 running")).toBeTruthy();
  // Its containers go by their service, and the stopped one is hidden until asked for.
  const apiRow = within(shop).getByText("api").closest("li")!;
  expect(apiRow.title).toContain("shop-api-1");
  // Indented under the project.
  expect(apiRow.className).toContain("mdk:pl-7");
  expect(apiRow.className).not.toContain("pl-3");
  expect(within(shop).queryByText("db")).toBeNull();
  const rows = within(containers).getAllByRole("listitem");
  expect(rows.indexOf(shop)).toBeLessThan(rows.indexOf(within(containers).getByText("web").closest("li")!));
  fireEvent.click(screen.getByTitle("Show stopped containers"));
  expect(within(shop).getByText("db")).toBeTruthy();
});

it("folds a project, and remembers it", async () => {
  const api = makeAPI();
  render(<DockerPanel api={api} />);
  const toggle = await screen.findByRole("button", { name: "shop" });
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  fireEvent.click(toggle);
  expect(screen.queryByText("api")).toBeNull();
  expect(JSON.parse(localStorage.getItem("matrix-docker")!).collapsedProjects).toEqual({ shop: true });
  cleanup();
  render(<DockerPanel api={api} />);
  await screen.findByText("web");
  expect(screen.queryByText("api")).toBeNull();
});

it("acts on all of a project's containers, and opens its logs", async () => {
  const api = makeAPI();
  render(<DockerPanel api={api} />);
  const shop = (await screen.findByRole("button", { name: "shop" })).parentElement!;
  fireEvent.click(within(shop).getByTitle("Stop"));
  await waitFor(() => expect(actions(api)).toEqual([["stop", "c-api", "c-db"]]));
  fireEvent.click(within(shop).getByTitle("Restart"));
  await waitFor(() => expect(actions(api)).toHaveLength(2));
  api.confirm.mockResolvedValueOnce("cancel");
  fireEvent.click(within(shop).getByTitle("Remove"));
  await waitFor(() =>
    expect(api.confirm).toHaveBeenCalledWith(
      "Remove project shop?",
      "Its 2 containers are removed; running ones are stopped first. Its volumes and networks are kept.",
      expect.any(Array),
    ),
  );
  fireEvent.click(within(shop).getByTitle("Remove"));
  await waitFor(() =>
    expect(actions(api)).toEqual([
      ["stop", "c-api", "c-db"],
      ["restart", "c-api", "c-db"],
      ["rm", "-f", "c-api", "c-db"],
    ]),
  );
  fireEvent.click(within(shop).getByTitle("Logs"));
  expect(api.terminals.open).toHaveBeenCalledWith({ command: "docker compose -p shop logs -f --tail 200", title: "shop logs", place: "editor", icon: "fileText", tag: "docker" });
});

it("collapses sections, and remembers it", async () => {
  const api = makeAPI();
  render(<DockerPanel api={api} />);
  await screen.findByText("data");
  fireEvent.click(screen.getByRole("button", { name: /Volumes/ }));
  expect(screen.queryByText("data")).toBeNull();
  expect(JSON.parse(localStorage.getItem("matrix-docker")!).collapsed).toEqual({ volumes: true });
  cleanup();
  render(<DockerPanel api={api} />);
  await screen.findByText("web");
  expect(screen.queryByText("data")).toBeNull();
});

it("starts, stops and restarts containers, then lists again", async () => {
  const api = makeAPI();
  localStorage.setItem("matrix-docker", JSON.stringify({ showStopped: true }));
  render(<DockerPanel api={api} />);
  const web = (await screen.findByText("web")).closest("li")!;
  const old = screen.getByText("old").closest("li")!;
  const listings = () => api.exec.mock.calls.length - actions(api).length;
  const before = listings();
  fireEvent.click(within(web).getByTitle("Stop"));
  await waitFor(() => expect(listings()).toBe(before + 1));
  fireEvent.click(within(web).getByTitle("Restart"));
  fireEvent.click(within(old).getByTitle("Start"));
  await waitFor(() => expect(actions(api)).toEqual([["stop", "c-web"], ["restart", "c-web"], ["start", "c-old"]]));
  // A stopped container has no shell.
  expect((within(old).getByTitle("Shell") as HTMLButtonElement).disabled).toBe(true);
});

it("asks before removing, and removes only when told", async () => {
  const api = makeAPI();
  render(<DockerPanel api={api} />);
  const web = (await screen.findByText("web")).closest("li")!;
  api.confirm.mockResolvedValueOnce("cancel");
  fireEvent.click(within(web).getByTitle("Remove"));
  await waitFor(() => expect(api.confirm).toHaveBeenCalledWith("Remove container web?", "It is running: it will be stopped first.", expect.any(Array)));
  expect(actions(api)).toEqual([]);

  fireEvent.click(within(web).getByTitle("Remove"));
  fireEvent.click(screen.getByLabelText("Remove nginx:1"));
  fireEvent.click(screen.getByLabelText("Remove sha256:0123456789abcdef"));
  fireEvent.click(within(screen.getByText("data").closest("li")!).getByTitle("Remove"));
  fireEvent.click(within(screen.getByText("app").closest("li")!).getByTitle("Remove"));
  await waitFor(() =>
    expect(actions(api)).toEqual([
      ["rm", "-f", "c-web"],
      ["image", "rm", "nginx:1"],
      ["image", "rm", "sha256:0123456789abcdef"],
      ["volume", "rm", "data"],
      ["network", "rm", "app"],
    ]),
  );
  expect(api.confirm).toHaveBeenCalledWith("Remove image 0123456789ab?", expect.any(String), expect.any(Array));
});

it("says why an action failed", async () => {
  const api = makeAPI();
  localStorage.setItem("matrix-docker", JSON.stringify({ showStopped: true }));
  render(<DockerPanel api={api} />);
  const old = (await screen.findByText("old")).closest("li")!;
  api.confirm.mockResolvedValueOnce("remove");
  api.exec.mockResolvedValueOnce({ code: 1, stdout: "", stderr: "Error: in use" });
  fireEvent.click(within(old).getByTitle("Remove"));
  await waitFor(() => expect(api.toast).toHaveBeenCalledWith("Error: in use", true));
  expect(api.confirm).toHaveBeenCalledWith("Remove container old?", "Its file changes are lost.", expect.any(Array));
  api.exec.mockRejectedValueOnce("lost");
  fireEvent.click(within(old).getByTitle("Start"));
  await waitFor(() => expect(api.toast).toHaveBeenCalledWith("lost", true));
});

it("opens logs and a shell in terminals", async () => {
  const api = makeAPI();
  render(<DockerPanel api={api} />);
  const web = (await screen.findByText("web")).closest("li")!;
  fireEvent.click(within(web).getByTitle("Logs"));
  fireEvent.click(within(web).getByTitle("Shell"));
  expect(api.terminals.open).toHaveBeenCalledWith({ command: "docker logs -f --tail 200 web", title: "web logs", place: "editor", icon: "fileText", tag: "docker" });
  expect(api.terminals.open).toHaveBeenLastCalledWith(expect.objectContaining({ command: expect.stringMatching(/^docker exec -it web /), icon: "terminal" }));
});

it("shows an error with a retry, and empty sections", async () => {
  const api = makeAPI();
  api.exec.mockResolvedValueOnce(ok(listing({ containers: [["Cannot connect to the Docker daemon"], 1] })));
  render(<DockerPanel api={api} />);
  await screen.findByText("Docker isn't running on me@box.");
  api.exec.mockResolvedValueOnce(ok(listing({ networks: [["permission denied"], 1] })));
  fireEvent.click(screen.getByText("Retry"));
  await screen.findByText("No running containers.");
  expect(screen.getByText("No images.")).toBeTruthy();
  expect(screen.getByText("permission denied")).toBeTruthy();
  api.exec.mockRejectedValueOnce(new Error("Not connected"));
  fireEvent.click(screen.getByTitle("Refresh"));
  await screen.findByText("Not connected");
  api.exec.mockRejectedValueOnce("gone");
  fireEvent.click(screen.getByText("Retry"));
  await screen.findByText("gone");
});

it("asks for a workspace when nothing is connected", () => {
  const api = makeAPI({ connId: null, where: "this Mac" });
  render(<DockerPanel api={api} />);
  expect(screen.getByText("Open a folder to see Docker where it is.")).toBeTruthy();
  expect(api.exec).not.toHaveBeenCalled();
});

it("lists again while it is shown", async () => {
  vi.useFakeTimers();
  const api = makeAPI();
  const { unmount } = render(<DockerPanel api={api} />);
  await act(async () => {});
  expect(api.exec).toHaveBeenCalledTimes(1);
  await act(async () => vi.advanceTimersByTime(REFRESH_MS));
  expect(api.exec).toHaveBeenCalledTimes(2);
  unmount();
  await act(async () => vi.advanceTimersByTime(REFRESH_MS * 3));
  expect(api.exec).toHaveBeenCalledTimes(2);
});

it("keeps only the newest listing", async () => {
  const api = makeAPI();
  let answerFirst: (r: ExecResult) => void = () => {};
  api.exec.mockImplementationOnce(() => new Promise((resolve) => (answerFirst = resolve)));
  api.exec.mockResolvedValueOnce(ok(listing({ volumes: [[j({ Name: "newer" })], 0] })));
  render(<DockerPanel api={api} />);
  fireEvent.click(screen.getByTitle("Refresh"));
  await screen.findByText("newer");
  await act(async () => answerFirst(ok(LISTING)));
  expect(screen.queryByText("data")).toBeNull();
});

it("survives stored preferences it can't read", async () => {
  localStorage.setItem("matrix-docker", "{oops");
  render(<DockerPanel api={makeAPI()} />);
  expect(await screen.findByText("web")).toBeTruthy();
});

it("registers the view and its stylesheet, and removes the stylesheet when disabled", () => {
  const api = makeAPI();
  const dispose = activate(api);
  expect(React).toBe(ReactNS);
  const view = api.sidebar.registerView.mock.calls[0] as unknown as [{ id: string; title: string; render: () => ReactNode }];
  expect(view[0]).toMatchObject({ id: "docker", title: "Docker" });
  render(<>{view[0].render()}</>);
  expect(document.head.querySelector('style[data-plugin="docker"]')).toBeTruthy();
  dispose();
  expect(document.head.querySelector('style[data-plugin="docker"]')).toBeNull();
});
