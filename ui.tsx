import { useState, type ReactNode } from "react";
import { ActivityMotion } from "@/components/ui/activity-motion";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SettingsWithControl } from "@/components/ui/settings-section";
import { cn } from "@/lib/utils";

/** bb's touch sizes are 36 to 40 px. Phones are this plugin's main use, so go to 44. */
export const TOUCH = "max-md:pointer-coarse:h-11";
const ROW =
  "flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm transition-colors duration-150 hover:duration-0 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring max-md:pointer-coarse:min-h-11";

export const messageOf = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

export function Problem({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="text-sm text-destructive">
      {children}
    </p>
  );
}

export function Row({ active, onClick, children }: { active?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-current={active ? "page" : undefined}
      onClick={onClick}
      className={cn(ROW, active ? "bg-sidebar-accent text-foreground" : "hover:bg-state-hover")}
    >
      {children}
    </button>
  );
}

export function IconButton({ icon, label, className, onClick, ...rest }: {
  icon: string;
  label: string;
  className?: string;
  disabled?: boolean;
  "aria-pressed"?: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-label={label}
      className={cn("size-7 shrink-0 text-muted-foreground max-md:pointer-coarse:size-11", className)}
      onClick={onClick}
      {...rest}
    >
      <Icon name={icon} />
    </Button>
  );
}

/** A one-line name box. Escape or an empty name cancels. */
export function NameForm({ label, initial = "", onDone }: { label: string; initial?: string; onDone: (name: string | null) => void }) {
  const [name, setName] = useState(initial);
  return (
    <form
      className="flex min-w-0 flex-1 items-center gap-1"
      onSubmit={(event) => {
        event.preventDefault();
        onDone(name.trim() || null);
      }}
      onKeyDown={(event) => event.key === "Escape" && onDone(null)}
    >
      <Input
        autoFocus
        aria-label={label}
        placeholder={label}
        className={cn("h-8 min-w-0 flex-1", TOUCH)}
        value={name}
        maxLength={60}
        onChange={(event) => setName(event.target.value)}
        onFocus={(event) => event.target.select()}
      />
      <Button type="submit" variant="ghost" size="icon" aria-label="Save" className="size-7 shrink-0 max-md:pointer-coarse:size-11">
        <Icon name="Check" />
      </Button>
      <IconButton icon="X" label="Cancel" onClick={() => onDone(null)} />
    </form>
  );
}

export function SectionLabel({ children }: { children: ReactNode }) {
  return <h3 className="px-2 pb-1 text-xs font-semibold text-muted-foreground">{children}</h3>;
}

/** A bar under the page header, for notices and actions. */
export function Bar({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-2 border-b border-border-seam px-4 py-2 text-sm">{children}</div>;
}

export function Spinner({ label }: { label: string }) {
  return (
    <ActivityMotion
      motion="spin"
      icon="Loading"
      className="shrink-0"
      iconClassName="size-4 text-timeline-accent"
      role="img"
      aria-label={label}
    />
  );
}

/** How many things need the user. Draws nothing for none. */
export function Count({ value, label }: { value: number; label: (value: number) => string }) {
  if (value === 0) return null;
  return (
    <span
      role="img"
      aria-label={label(value)}
      className="inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-foreground px-1.5 text-xs font-medium tabular-nums text-background"
    >
      {value}
    </span>
  );
}

/** Mixed with the text color, so any channel color stays visible in light and dark. */
export const tint = (color: string) => `color-mix(in oklab, ${color} 78%, var(--foreground))`;

/** The channel's icon on a tile of its color. */
export function ChannelIcon({ channel, className }: { channel: { icon: string; color: string }; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn("inline-flex size-6 shrink-0 items-center justify-center rounded-[28%]", className)}
      style={{ color: tint(channel.color), backgroundColor: `color-mix(in oklab, ${channel.color} 16%, transparent)` }}
    >
      <Icon name={channel.icon} className="size-[62%]" />
    </span>
  );
}

/** Fades a row in when it appears. */
export const APPEAR = "motion-safe:transition-[opacity,translate] motion-safe:duration-200 motion-safe:starting:-translate-y-1 motion-safe:starting:opacity-0";

export type Choice = { id: string; name: string };

export function Picker({ label, value, options, onChange, disabled, placeholder = "Choose", className }: {
  label: string;
  value: string;
  options: Choice[];
  onChange: (value: string) => void;
  disabled?: boolean;
  placeholder?: string;
  className?: string;
}) {
  // Keep showing a saved value that bb no longer offers, instead of silently picking another.
  const known = value === "" || options.some((o) => o.id === value);
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger aria-label={label} className={cn("@min-[36rem]/settings:w-64", TOUCH, className)}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {!known && <SelectItem value={value}>{value} (unavailable)</SelectItem>}
        {options.map((o) => (
          <SelectItem key={o.id} value={o.id}>
            {o.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function PickerRow({ description, ...picker }: Parameters<typeof Picker>[0] & { description?: string }) {
  return (
    <SettingsWithControl label={picker.label} description={description}>
      <Picker {...picker} />
    </SettingsWithControl>
  );
}
