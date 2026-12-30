import type { SVGProps } from "react";

// bb's version of this file wraps experimental_Icon. These few outlines avoid the experimental API.
const PATHS = {
  Check: "m5 12.5 4.5 4.5L19 7.5",
  ChevronDown: "m6 9 6 6 6-6",
  ChevronLeft: "m15 6-6 6 6 6",
  ChevronUp: "m6 15 6-6 6 6",
  ListTodo: "m3.5 6.5 1.5 1.5 3-3M3.5 16.5 5 18l3-3M12 6.5h8.5M12 16.5h8.5",
  Plus: "M12 5v14M5 12h14",
  Settings: "M4 7h9M17 7h3M4 17h3M11 17h9M13 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0M7 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0",
};

export type IconName = string;
export type IconProps = SVGProps<SVGSVGElement> & { name: IconName };

export function Icon({ name, ...props }: IconProps) {
  return (
    <svg
      data-icon-root=""
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={props["aria-label"] ? undefined : true}
      {...props}
    >
      <path d={PATHS[name as keyof typeof PATHS]} />
    </svg>
  );
}
