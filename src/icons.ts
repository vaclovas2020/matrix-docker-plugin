// The plugin's own icons: SVG paths in a 16×16 box, drawn with a stroke like Matrix's.
export const ICONS = {
  /** Shipping containers stacked on a hull. */
  docker: "M2 9h12v1a3.5 3.5 0 0 1-3.5 3.5h-5A3.5 3.5 0 0 1 2 10zM3.5 6.5h2.5V9H3.5zM6 6.5h2.5V9H6zM8.5 6.5H11V9H8.5zM6 4h2.5v2.5H6z",
  play: "M5 3.5v9l7-4.5z",
  stop: "M4.5 4.5h7v7h-7z",
  restart: "M3 8a5 5 0 1 0 1.5-3.6M3 2.5V5h2.5",
  image: "M2.5 4.5L8 2l5.5 2.5v7L8 14l-5.5-2.5zM2.5 4.5L8 7l5.5-2.5M8 7v7",
  network: "M6.5 2h3v3h-3zM2 11h3v3H2zM11 11h3v3h-3zM8 5v3M3.5 11V8h9v3",
  /** Boxes stacked: a Compose project. */
  compose: "M2.5 9.5h11v4h-11zM4 5.5h8v4H4zM5.5 2h5v3.5h-5z",
  eye:"M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8zM8 6a2 2 0 1 0 0 4a2 2 0 0 0 0-4z",
  eyeOff: "M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8zM8 6a2 2 0 1 0 0 4a2 2 0 0 0 0-4zM2.5 2.5l11 11",
} as const;
