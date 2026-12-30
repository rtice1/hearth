import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

const css = readFileSync(new URL("./themes/hearth.css", import.meta.url), "utf8");
const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};

test.each(["light", "dark"])("Hearth %s text meets WCAG AA", (mode) => {
  const block = css.split(`.${mode} {`)[1]!.split("}")[0]!;
  const token = (name: string) => block.match(new RegExp(`--${name}: (#[0-9a-f]{6});`))![1]!;
  const pairs = [
    ...["canvas", "sidebar", "card", "popover"].flatMap((surface) =>
      ["ink", "primary", "muted-foreground", "subtle-foreground", "readback-foreground", "timeline-accent", "warning-text", "success-foreground", "destructive-text"].map(
        (text) => [text, surface],
      ),
    ),
    ...["primary", "destructive", "attention"].map((fill) => [`${fill}-foreground`, fill]),
  ];
  expect(pairs.filter(([a, b]) => contrast(token(a!), token(b!)) < 4.5)).toEqual([]);
});
