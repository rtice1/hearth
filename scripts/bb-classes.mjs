// Lists bb's conditional classes (max-md:..., hover:...) in bb-classes.txt. Run after a bb upgrade.
//
// bb scopes our stylesheet to our page, but its own chat is inside that page. Our plain `size-5`
// would beat bb's `max-md:size-10` there. The build scans every file here, so listing bb's
// conditional classes puts them in our stylesheet too, after the plain ones, and bb's rules win again.
import { execSync } from "node:child_process";
import { globSync, readFileSync, writeFileSync } from "node:fs";

const bb = `${execSync("npm root -g", { encoding: "utf8" }).trim()}/bb-app`;
const css = globSync(`${bb}/**/assets/*.css`).map((file) => readFileSync(file, "utf8")).join("\n");
const names = [...css.matchAll(/\.((?:\\.|[\w-])+)/g)].map((match) => match[1].replace(/\\(.)/g, "$1"));
const classes = [...new Set(names.filter((name) => name.includes(":")))].sort();
if (classes.length < 500) throw new Error(`Only ${classes.length} classes found in ${bb}`);
writeFileSync(new URL("../bb-classes.txt", import.meta.url), `${classes.join("\n")}\n`);
console.log(`${classes.length} classes`);
