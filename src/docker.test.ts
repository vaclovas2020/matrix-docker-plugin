import { describe, expect, it, vi } from "vitest";
import {
  containerArgs,
  containersArgs,
  docker,
  friendlyError,
  groupContainers,
  groupImages,
  imageRemoveArgs,
  listScript,
  loadSnapshot,
  logsCommand,
  networkRemoveArgs,
  parseContainer,
  parseLabels,
  parseNetwork,
  parseVolume,
  projectLogsCommand,
  shellCommand,
  shellQuote,
  splitSections,
  volumeRemoveArgs,
  type Container,
} from "./docker";
import type { ExecResult, MatrixPluginAPI } from "./matrix";
import { j, listing } from "./test/fixtures";

function fakeAPI(results: ExecResult[]): MatrixPluginAPI {
  const exec = vi.fn<MatrixPluginAPI["exec"]>();
  for (const r of results) exec.mockResolvedValueOnce(r);
  return { exec, workspace: () => ({ connId: "c1", root: "/r", remote: true, where: "me@box" }) } as unknown as MatrixPluginAPI;
}

const ok = (stdout: string): ExecResult => ({ code: 0, stdout, stderr: "" });

describe("listing", () => {
  it("lists every kind in one script, each followed by its status", () => {
    const s = listScript();
    expect(s).toContain("docker ps -a --no-trunc --format '{{json .}}' 2>&1; echo \"@@matrix-docker containers $?\"");
    expect(s).toContain("docker images --format '{{json .}}'");
    expect(s).toContain("docker volume ls --format '{{json .}}'");
    expect(s).toContain('echo "@@matrix-docker networks $?"');
    expect(s.startsWith('PATH="$PATH:')).toBe(true);
  });

  it("splits the output by listing, keeping what isn't JSON as text", () => {
    const out = listing({
      containers: [[j({ ID: "a" }), "WARNING: something", "{not json"], 0],
      images: [["Cannot connect"], 1],
    });
    const s = splitSections(out + "\n@@matrix-docker bogus 0\n");
    expect(s.containers).toEqual({ code: 0, rows: [{ ID: "a" }], text: "WARNING: something\n{not json" });
    expect(s.images).toEqual({ code: 1, rows: [], text: "Cannot connect" });
    expect(s.volumes?.rows).toEqual([]);
    expect(Object.keys(s)).toEqual(["containers", "images", "volumes", "networks"]);
  });

  it("ignores JSON that isn't an object", () => {
    expect(splitSections('{"a":1}\n["x"]\n@@matrix-docker volumes 0').volumes?.rows).toEqual([{ a: 1 }]);
  });
});

describe("parsing", () => {
  it("reads containers", () => {
    expect(
      parseContainer({ ID: "abc", Names: "web", Image: "nginx:1", State: "Running", Status: "Up 2 hours", Ports: "0.0.0.0:80->80/tcp" }),
    ).toEqual({ id: "abc", name: "web", image: "nginx:1", state: "running", status: "Up 2 hours", ports: "0.0.0.0:80->80/tcp" });
  });

  it("works out the state from the status when docker doesn't give one, and reads podman's lists", () => {
    expect(parseContainer({ Id: "1", Names: ["/db"], Status: "Up 3 minutes" })).toMatchObject({ id: "1", name: "db", state: "running" });
    expect(parseContainer({ Status: "Up 3 minutes (Paused)" }).state).toBe("paused");
    expect(parseContainer({ Status: "Exited (0) 2 days ago" }).state).toBe("exited");
    expect(parseContainer({ Names: null, Ports: "" })).toMatchObject({ name: "", ports: "" });
  });

  it("reads labels as docker and podman give them", () => {
    expect(
      parseLabels("com.docker.compose.project=shop,com.docker.compose.project.config_files=/a/compose.yml,/a/override.yml,x=a=b"),
    ).toEqual({ "com.docker.compose.project": "shop", "com.docker.compose.project.config_files": "/a/compose.yml,/a/override.yml", x: "a=b" });
    expect(parseLabels({ a: "1", b: 2, c: null })).toEqual({ a: "1", b: "2" });
    expect(parseLabels("")).toEqual({});
    expect(parseLabels(",junk,=x")).toEqual({});
    expect(parseLabels(null)).toEqual({});
    expect(parseLabels(["a=1"])).toEqual({});
  });

  it("reads a container's Compose project and service", () => {
    expect(parseContainer({ Names: "shop-api-1", Labels: "com.docker.compose.service=api,com.docker.compose.project=shop" })).toMatchObject({
      project: "shop",
      service: "api",
    });
    expect(parseContainer({ Labels: { "com.docker.compose.project": "shop" } })).toMatchObject({ project: "shop", service: undefined });
    expect(parseContainer({ Labels: "com.docker.compose.service=api" })).not.toHaveProperty("project");
  });

  it("groups containers by project, sorted, and keeps the others in order", () => {
    const c = (name: string, project?: string, service?: string): Container => ({ id: name, name, image: "", state: "running", status: "", ports: "", project, service });
    const { projects, loose } = groupContainers([c("z"), c("shop-web-1", "shop", "web"), c("blog-1", "blog"), c("a"), c("shop-api-2", "shop", "api"), c("shop-api-1", "shop", "api")]);
    expect(projects.map((p) => [p.name, p.containers.map((x) => x.name)])).toEqual([
      ["blog", ["blog-1"]],
      ["shop", ["shop-api-1", "shop-api-2", "shop-web-1"]],
    ]);
    expect(loose.map((x) => x.name)).toEqual(["z", "a"]);
  });

  it("groups images by repository, untagged ones last", () => {
    const groups = groupImages([
      { Repository: "redis", Tag: "7", ID: "sha256:aaaaaaaaaaaaaaaa", Size: "40MB", CreatedSince: "2 weeks ago" },
      { Repository: "<none>", Tag: "<none>", ID: "sha256:bbbbbbbbbbbbbbbb", Size: "1MB" },
      { Repository: "alpine", Tag: "3.20", ID: "c1", Size: "8MB" },
      { Repository: "redis", Tag: "latest", ID: "d1", Size: "41MB" },
      { Repository: "app", Tag: "<none>", ID: "e1234567890123" },
    ]);
    expect(groups.map((g) => g.repository)).toEqual(["alpine", "app", "redis", "<none>"]);
    expect(groups[2].tags.map((t) => [t.tag, t.ref, t.size, t.created])).toEqual([
      ["7", "redis:7", "40MB", "2 weeks ago"],
      ["latest", "redis:latest", "41MB", ""],
    ]);
    // Without a tag, an image is shown and removed by its ID.
    expect(groups[1].tags[0]).toMatchObject({ tag: "e12345678901", ref: "e1234567890123" });
    expect(groups[3].tags[0]).toMatchObject({ tag: "bbbbbbbbbbbb", ref: "sha256:bbbbbbbbbbbbbbbb" });
    expect(groupImages([{}])[0]).toMatchObject({ repository: "<none>" });
  });

  it("reads volumes and networks", () => {
    expect(parseVolume({ Name: "data", Driver: "local" })).toEqual({ name: "data", driver: "local" });
    expect(parseNetwork({ ID: "n1", Name: "app", Driver: "bridge", Scope: "local" })).toEqual({ id: "n1", name: "app", driver: "bridge", scope: "local" });
  });
});

describe("errors", () => {
  it("says when Docker is missing, stopped or not allowed", () => {
    expect(friendlyError("sh: docker: not found", 127, "me@box")).toBe("Docker isn't installed on me@box.");
    expect(friendlyError("sh: line 1: docker: command not found", 1, "this Mac")).toBe("Docker isn't installed on this Mac.");
    expect(friendlyError("Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?", 1, "x")).toBe(
      "Docker isn't running on x.",
    );
    expect(
      friendlyError(
        "Cannot connect to Podman. Please verify your connection to the Linux system using `podman system connection list`, or try `podman machine init` and `podman machine start` to manage a new Linux VM\nError: unable to connect to Podman socket",
        125,
        "this Mac",
      ),
    ).toBe("Docker isn't running on this Mac.");
    expect(friendlyError("permission denied while trying to connect to the Docker daemon socket at unix:///var/run/docker.sock", 1, "x")).toMatch(
      /^You aren't allowed to use Docker on x: permission denied/,
    );
    expect(friendlyError("conflict: unable to remove", 1, "x")).toBe("conflict: unable to remove");
    expect(friendlyError("", 2, "x")).toBe("docker failed with exit status 2");
  });
});

describe("loadSnapshot", () => {
  it("lists everything", async () => {
    const api = fakeAPI([
      ok(
        listing({
          containers: [[j({ ID: "a", Names: "web", State: "running" })], 0],
          images: [[j({ Repository: "nginx", Tag: "1", ID: "i" })], 0],
          volumes: [[j({ Name: "v" })], 0],
          networks: [["permission denied"], 1],
        }),
      ),
    ]);
    const snap = await loadSnapshot(api, "me@box");
    expect(api.exec).toHaveBeenCalledWith("sh", ["-c", listScript()], { timeout: 30_000 });
    expect(snap.containers.items?.map((c) => c.name)).toEqual(["web"]);
    expect(snap.images.items?.[0].tags[0].ref).toBe("nginx:1");
    expect(snap.volumes.items).toEqual([{ name: "v", driver: "" }]);
    // One listing failing leaves the others.
    expect(snap.networks.error).toBe("permission denied");
  });

  it("fails once when Docker is missing or stopped", async () => {
    const missing = fakeAPI([ok(listing({ containers: [["sh: docker: not found"], 127], images: [[], 127], volumes: [[], 127], networks: [[], 127] }))]);
    await expect(loadSnapshot(missing, "me@box")).rejects.toThrow("Docker isn't installed on me@box.");
    const stopped = fakeAPI([ok(listing({ containers: [["Cannot connect to the Docker daemon"], 1] }))]);
    await expect(loadSnapshot(stopped, "me@box")).rejects.toThrow("Docker isn't running on me@box.");
  });

  it("shows other failures of the containers listing in their section", async () => {
    const api = fakeAPI([ok(listing({ containers: [["unknown flag: --no-trunc"], 125] }))]);
    expect((await loadSnapshot(api, "x")).containers.error).toBe("unknown flag: --no-trunc");
  });

  it("fails when the script doesn't run", async () => {
    await expect(loadSnapshot(fakeAPI([{ code: 2, stdout: "", stderr: "sh: bad" }]), "x")).rejects.toThrow("sh: bad");
    await expect(loadSnapshot(fakeAPI([{ code: 2, stdout: "boom", stderr: "" }]), "x")).rejects.toThrow("boom");
  });

  it("says when a listing is missing from the output", async () => {
    const snap = await loadSnapshot(fakeAPI([ok("@@matrix-docker containers 0")]), "x");
    expect(snap.images.error).toBe("Docker didn't answer.");
  });
});

describe("actions", () => {
  it("runs docker with the arguments, and fails with what it printed", async () => {
    const api = fakeAPI([ok(""), { code: 1, stdout: "", stderr: "Error: No such container: x\n" }, { code: 1, stdout: "out only", stderr: "" }]);
    await docker(api, ["stop", "abc"]);
    expect(api.exec).toHaveBeenCalledWith("sh", ["-c", expect.stringContaining('exec docker "$@"'), "docker", "stop", "abc"], { timeout: 120_000 });
    await expect(docker(api, ["rm", "x"])).rejects.toThrow("Error: No such container: x");
    await expect(docker(api, ["rm", "x"])).rejects.toThrow("out only");
  });

  it("builds the arguments of each action", () => {
    expect(containerArgs("start", "a")).toEqual(["start", "a"]);
    expect(containerArgs("stop", "a")).toEqual(["stop", "a"]);
    expect(containerArgs("restart", "a")).toEqual(["restart", "a"]);
    expect(containerArgs("remove", "a")).toEqual(["rm", "-f", "a"]);
    expect(containersArgs("start", ["a", "b"])).toEqual(["start", "a", "b"]);
    expect(containersArgs("stop", ["a", "b"])).toEqual(["stop", "a", "b"]);
    expect(containersArgs("restart", ["a", "b"])).toEqual(["restart", "a", "b"]);
    expect(containersArgs("remove", ["a", "b"])).toEqual(["rm", "-f", "a", "b"]);
    expect(imageRemoveArgs("redis:7")).toEqual(["image", "rm", "redis:7"]);
    expect(volumeRemoveArgs("v")).toEqual(["volume", "rm", "v"]);
    expect(networkRemoveArgs("n")).toEqual(["network", "rm", "n"]);
  });

  it("quotes what terminals type", () => {
    expect(shellQuote("web-1_a.b")).toBe("web-1_a.b");
    expect(shellQuote("it's here")).toBe(`'it'\\''s here'`);
    const c: Container = { id: "abc", name: "web", image: "", state: "running", status: "", ports: "" };
    expect(logsCommand(c)).toBe("docker logs -f --tail 200 web");
    expect(projectLogsCommand("shop")).toBe("docker compose -p shop logs -f --tail 200");
    expect(projectLogsCommand("my shop")).toBe("docker compose -p 'my shop' logs -f --tail 200");
    expect(shellCommand({ ...c, name: "" })).toBe("docker exec -it abc sh -c 'command -v bash >/dev/null && exec bash || exec sh'");
  });
});
