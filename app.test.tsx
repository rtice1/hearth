// @vitest-environment jsdom
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { fireEvent, waitFor } from "@testing-library/react";
import { expect, test } from "vitest";

const app = await loadPluginApp(() => import("./app"));
const channel = {
  id: "c1", kind: "channel", name: "Travel", purpose: "Plan trips", color: "#3b82f6", icon: "Globe",
  providerId: "claude-code", model: "sonnet", reasoningLevel: "medium", permissionMode: "accept-edits",
  projectId: "proj_personal", machineId: null, threadId: "thr_1", archived: false,
  status: "needs-input", error: null, outdated: false, pastChats: [], summary: null, summaryUpdatedAt: null,
};
const everything = { ...channel, id: "everything", kind: "everything", name: "Everything", purpose: "", status: "idle", summary: null };
const task = {
  id: "k1", key: "TRAVEL-1", title: "Compare trains", channelId: "c1", state: "review",
  summary: "Done", error: null, threadId: "thr_9", createdAt: 1,
};
const actions: unknown[] = [];
const render = (subPath: string, save?: (input: any) => unknown, component = app.navPanels[0]!.component) =>
  renderSlot({ ...app.navPanels[0]!, component }, { subPath }, {
    rpc: {
      list: () => ({ channels: [everything, channel] }),
      summary_settings: () => ({ model: { providerId: "claude-code", model: "sonnet" }, error: "Out of credit" }),
      tasks: () => ({ tasks: [task, { ...task, id: "k2", title: "Book hotel", state: "working" }, { ...task, id: "k3", title: "Quit early", state: "stopped" }] }),
      task_action: (input: unknown) => (actions.push(input), null),
      options: () => ({
        providers: [{ id: "claude-code", name: "Claude", permissionModes: ["accept-edits", "full"] }],
        projects: [{ id: "proj_personal", name: "No project" }],
        machines: [],
      }),
      models: () => ({
        models: [{ id: "sonnet", name: "Sonnet", levels: [{ id: "medium", name: "Medium" }], defaultLevel: "medium", isDefault: true }],
        error: null,
      }),
      save: save ?? (() => ({ result: "saved", id: "c1" })),
    } as any,
  });

const renderSidebar = (subPath: string) => render(subPath, undefined, app.navPanels[0]!.experimental_sidebar!);

test("the sidebar opens channels and shows what waits in each", async () => {
  const list = renderSidebar("");
  const travel = await list.findByRole("button", { name: /Travel.*Needs input.*2 tasks waiting/ });
  // An empty address is Everything.
  expect(list.getByRole("button", { name: /^Everything/ }).getAttribute("aria-current")).toBe("page");
  fireEvent.click(travel);
  expect(JSON.stringify(list.inspection.navigateCalls)).toContain("c1");
  list.lifecycle.unmount();
});

test("Back from settings replaces the page", async () => {
  const page = render("c1/settings");
  fireEvent.click(await page.findByRole("button", { name: "Back" }));
  expect(JSON.stringify(page.inspection.navigateCalls)).toContain('"replace":true');
  page.lifecycle.unmount();
});

test("a change that needs a new chat is confirmed before it is sent", async () => {
  const calls: boolean[] = [];
  const page = render("c1/settings", ({ newChat }) => {
    calls.push(newChat);
    return { result: newChat ? "switching" : "needs-new-chat", id: "c1" };
  });
  fireEvent.click(await page.findByRole("button", { name: "Save" }));
  fireEvent.click(await page.findByRole("button", { name: "Start new chat" }));
  await page.findByRole("button", { name: "Start new chat" });
  expect(calls).toEqual([false, true]);
  page.lifecycle.unmount();
});

test("an unknown address opens Everything", async () => {
  const page = render("missing");
  await page.findByRole("heading", { name: "Everything" });
  page.lifecycle.unmount();
});

test("tasks are grouped by state, kept to their channel, and a reviewed one can be marked done", async () => {
  const headings = async (page: ReturnType<typeof render>) =>
    (await page.findAllByRole("heading", { level: 3 })).map((h) => h.textContent);
  const list = render("tasks/c1");
  expect(await headings(list)).toEqual(["Ready for review 1", "Stopped, not handed in 1", "Working 1"]);
  fireEvent.click(list.getByRole("button", { name: "Resolved" }));
  await list.findByText("Finished tasks appear here.");
  list.lifecycle.unmount();
  const other = render("tasks/everything");
  await other.findByText(/Nothing in progress/);
  other.lifecycle.unmount();

  const page = render("task/k1");
  fireEvent.click(await page.findByRole("button", { name: "Mark done" }));
  expect(actions).toEqual([{ id: "k1", action: "done" }]);
  page.lifecycle.unmount();
});

test("cancelling a chat replacement does not submit the form", async () => {
  const calls: boolean[] = [];
  const page = render("c1/settings", ({ newChat }) => (calls.push(newChat), { result: "saved", id: "c1" }));
  fireEvent.click(await page.findByRole("button", { name: "Start a new chat" }));
  fireEvent.click(await page.findByRole("button", { name: "Cancel" }));
  await page.findByRole("button", { name: "Start a new chat" });
  expect(calls).toEqual([]);
  page.lifecycle.unmount();
});

test("summary settings belong to Everything and show the last failure", async () => {
  const main = render("everything/settings");
  await main.findByText(/Out of credit/);
  main.lifecycle.unmount();
  const page = render("c1/settings");
  await page.findByRole("button", { name: "Save" });
  expect(page.queryByText("Channel summaries")).toBeNull();
  page.lifecycle.unmount();
});

test("bb's navigation counts waiting tasks and blocked channels", async () => {
  const seen: unknown[] = [];
  const Badge = () => (seen.push(app.navPanels[0]!.experimental_useBadge!()), null);
  const page = renderSlot({ ...app.navPanels[0]!, component: Badge }, { subPath: "" }, {
    rpc: { list: () => ({ channels: [everything, channel] }), tasks: () => ({ tasks: [task] }) } as any,
  });
  await waitFor(() => expect(seen.at(-1)).toEqual({ count: 2, label: "2 waiting for you" }));
  page.lifecycle.unmount();
});
