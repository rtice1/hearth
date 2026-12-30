// Prints the changelog entry of the version in package.json, and fails if there is none.
import { readFileSync } from "node:fs";

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const { version } = JSON.parse(read("package.json"));
const entry = read("CHANGELOG.md").split(/^## /m).find((part) => part.startsWith(`[${version}]`));
const notes = entry?.split("\n").slice(1).join("\n").trim();
if (!notes) {
  console.error(`CHANGELOG.md has no entry for ${version}.`);
  process.exit(1);
}
console.log(notes);
