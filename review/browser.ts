// Looks at a page of a task's own app in a browser nobody sees: starts the app, takes a picture and the page's text, stops the app.
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { exec } from "./git";

const BROWSERS = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
];
export const browser = { find: () => BROWSERS.find((path) => existsSync(path)), startMs: 90_000 };

/** Only this computer: a check must not send anyone's code or cookies elsewhere. */
export const isLocalUrl = (url: string): boolean => /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?(\/\S*)?$/.test(url);

const answers = (url: string) =>
  fetch(url, { signal: AbortSignal.timeout(3000), redirect: "manual" }).then(
    () => true,
    () => false,
  );

/** One at a time, because two copies of an app want the same port. */
let line: Promise<unknown> = Promise.resolve();
/** Saves `<name>.png` and `<name>.txt` in `into`. Resolves to why it could not, or null. */
export function capture(cwd: string, { run, url }: { run: string; url: string }, into: string, name: string): Promise<string | null> {
  const result = line.then(() => look(cwd, run, url, into, name));
  line = result.catch(() => {});
  return result;
}

async function look(cwd: string, run: string, url: string, into: string, name: string): Promise<string | null> {
  const path = browser.find();
  if (!path) return "It needs Google Chrome on this machine.";
  if (!isLocalUrl(url)) return "Only a page on this computer can be looked at.";
  if (!run) return "It needs the command that starts the app.";
  // It would show another copy of the app, not this change.
  if (await answers(url)) return `Something else already answers at ${url}. Stop it, or use another port.`;
  const app = await exec.start("/bin/sh", ["-c", run], cwd);
  const profile = await mkdtemp(join(tmpdir(), "hearth-browser-"));
  try {
    const until = Date.now() + browser.startMs;
    while (!(await answers(url))) {
      if (app.ended()) return `The app stopped before the page was there. ${app.output().slice(-600)}`.trim();
      if (Date.now() > until) return `The page did not answer in ${browser.startMs / 1000} seconds. ${app.output().slice(-600)}`.trim();
      await new Promise((done) => setTimeout(done, 300));
    }
    const open = (what: string) =>
      exec.run(path, ["--headless=new", `--user-data-dir=${profile}`, "--no-first-run", "--disable-extensions", "--hide-scrollbars", "--window-size=1280,900", "--virtual-time-budget=8000", what, url], { cwd: into, timeoutMs: 45_000 });
    await open(`--screenshot=${join(into, `${name}.png`)}`);
    if (!existsSync(join(into, `${name}.png`))) return "The browser took no picture.";
    const page = await open("--dump-dom");
    const text = page.stdout.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    await writeFile(join(into, `${name}.txt`), text.slice(0, 20_000));
    return null;
  } finally {
    app.stop();
    await rm(profile, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}
