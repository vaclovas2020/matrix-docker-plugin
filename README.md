# Docker for Matrix

A [Matrix](https://github.com/vaclovas2020/matrix) plugin that adds a **Docker** view to the
sidebar. It shows what Docker has on the machine where the workspace is: on the SSH host when
one is connected, else on this Mac.

- **Containers**: the running ones, or all of them with the eye button. Each row can start or
  stop, restart and remove its container, follow its logs, or open a shell in it. Logs and
  shells open in terminal tabs. Containers from Docker Compose are grouped by project, listed
  by service. A project can be started, stopped, restarted or removed as a whole, and its logs
  follow every service (that needs the Compose plugin).
- **Images**: grouped by repository, with their tags and sizes. Each tag can be removed.
- **Volumes** and **Networks**: each can be removed, except the built-in `bridge`, `host` and
  `none` networks.

The view refreshes every 5 seconds while it is shown. Removing anything asks first.

It needs Matrix 1.7.0 or later and the `docker` command line on the machine. Docker Desktop,
OrbStack, Colima and Podman's `docker` all work. The plugin looks for `docker` in the login
shell's `PATH` and in the folders where those tools usually put it.

## Install

From the marketplace, on Matrix's Plugins page. Or build it and pick the `dist` folder, or
the zip, in **Plugins › Install from File…**.

## Develop

```sh
npm install
npm test           # vitest
npm run typecheck
npm run build      # dist/: plugin.json and index.js
npm run zip        # docker-<version>.zip
```

The source is TypeScript with JSX. esbuild bundles it into one ES module. The JSX compiles
to `React.createElement`, with `React` imported from `src/react.ts`; `activate` sets it to the
app's own React (`api.React`).

Styling is Tailwind v4, built by the plugin itself: Matrix's own build only has the classes the
app uses. `src/styles.css` makes every class the `.tsx` files use, with the `mdk:` prefix
(`mdk:flex`, `mdk:hover:bg-hover`), so it never redefines or reorders the app's classes. It
has no preflight and defines no variables. Its colours are Matrix's (`text-fg-muted`,
`bg-hover`, …), copied from Matrix's `frontend/src/index.css`. `npm run build` compiles it into
`index.js`, and `activate` adds it to the page.

## Release

Raise `version` in `plugin.json` and `package.json`, then push a tag `v<version>`. The
release workflow tests, builds and publishes a GitHub release with `docker-<version>.zip`
attached, which the marketplace picks up.
