import { defineConfig } from "vitest/config";

export default defineConfig({
  // As in the build: the JSX calls React from src/react.ts.
  // The tests don't need the Tailwind build.
  define: { MDK_CSS: JSON.stringify("") },
  oxc: { jsx: { runtime: "classic", pragma: "React.createElement", pragmaFrag: "React.Fragment" } },
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}"],
  },
});
