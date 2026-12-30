import type { ReactNode } from "react";

export const BUTTON =
  "min-h-11 cursor-pointer rounded-md border border-border px-4 text-sm hover:bg-surface-recessed disabled:cursor-default disabled:opacity-50";
export const PRIMARY = `${BUTTON} bg-primary text-primary-foreground hover:bg-primary/90`;
// 16px text stops iOS from zooming in when a field gets focus.
export const FIELD = "min-h-11 w-full rounded-md border border-border bg-transparent px-3 py-2 text-base";

export const messageOf = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

export function Problem({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="text-sm text-destructive">
      {children}
    </p>
  );
}
