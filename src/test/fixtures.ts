// Output as Docker prints it, for the tests.

export const j = (o: object) => JSON.stringify(o);

type Part = [lines: string[], code: number];

/** What listScript() prints, from what each listing prints and its status. */
export function listing(parts: { containers?: Part; images?: Part; volumes?: Part; networks?: Part }): string {
  return (["containers", "images", "volumes", "networks"] as const)
    .map((name) => {
      const [lines, code] = parts[name] ?? [[], 0];
      return [...lines, `@@matrix-docker ${name} ${code}`].join("\n");
    })
    .join("\n");
}
