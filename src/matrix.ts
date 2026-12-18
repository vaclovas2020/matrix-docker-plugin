// The part of Matrix's plugin API this plugin uses (docs/plugins.md in the Matrix repository).
// Matrix hands it to activate(); nothing here is bundled from the app.
import type * as ReactNS from "react";
import type { ButtonHTMLAttributes, ComponentType, ReactNode, SVGProps } from "react";

/** The open workspace. */
export interface Workspace {
  /** "local" for this Mac, else an SSH connection's id; null when nothing is connected. */
  connId: string | null;
  root: string | null;
  remote: boolean;
  /** The host's label, or "this Mac". */
  where: string;
}

export interface ExecResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface DialogButton {
  id: string;
  label: string;
  primary?: boolean;
  danger?: boolean;
}

export interface OpenTerminal {
  command?: string;
  title?: string;
  place?: "panel" | "editor";
  icon?: string;
  tag?: string;
}

export interface MatrixPluginAPI {
  apiVersion: number;
  pluginId: string;
  React: typeof ReactNS;
  ui: {
    Icon: ComponentType<{ name: string } & SVGProps<SVGSVGElement>>;
    IconButton: ComponentType<{ icon: string; title: string } & ButtonHTMLAttributes<HTMLButtonElement>>;
    Button: ComponentType<{ variant?: "primary" | "secondary" | "danger"; children: ReactNode } & ButtonHTMLAttributes<HTMLButtonElement>>;
    SectionHeader: ComponentType<{ children: ReactNode; actions?: ReactNode }>;
  };
  useWorkspace(): Workspace;
  workspace(): Workspace;
  sidebar: { registerView(view: { id: string; title: string; icon: string; render: () => ReactNode }): () => void };
  terminals: { open(opts?: OpenTerminal): Promise<void> };
  exec(command: string, args?: string[], opts?: { cwd?: string; stdin?: string; timeout?: number }): Promise<ExecResult>;
  toast(text: string, error?: boolean): void;
  confirm(title: string, message: string, buttons: DialogButton[]): Promise<string | null>;
}
