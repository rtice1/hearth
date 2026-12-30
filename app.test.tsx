// @vitest-environment jsdom
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { fireEvent } from "@testing-library/react";
import { expect, test } from "vitest";

const app = await loadPluginApp(() => import("./app"));
const channel = {
  id: "c1", kind: "channel", name: "Travel", purpose: "Plan trips", color: "#3b82f6",
  providerId: "claude-code", model: "sonnet", reasoningLevel: "medium", permissionMode: "accept-edits",
  projectId: "proj_personal", machineId: null, threadId: "thr_1", archived: false,
  status: "needs-input", error: null, outdated: false, pastChats: [],
};
const task = {
  id: "k1", key: "TRAVEL-1", title: "Compare trains", channelId: "c1", state: "review",
  summary: "Done", error: null, threadId: "thr_9", createdAt: 1,
};
const actions: unknown[] = [];
const render = (subPath: string, save?: (input: any) => unknown) =>
  renderSlot(app.navPanels[0]!, { subPath }, {
    rpc: {
      list: () => ({ channels: [channel] }),
      tasks: () => ({ tasks: [task, { ...task, id: "k2", title: "Book hotel", state: "working" }] }),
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

test("opens a chat from the list, and Back replaces it", async () => {
  const list = render("");
  fireEvent.click(await list.findByRole("button", { name: /Travel.*Needs input/ }));
  expect(JSON.stringify(list.inspection.navigateCalls)).toContain("c1");
  list.lifecycle.unmount();

  const chat = render("c1");
  fireEvent.click(await chat.findByRole("button", { name: /Back/ }));
  expect(JSON.stringify(chat.inspection.navigateCalls)).toContain('"replace":true');
  chat.lifecycle.unmount();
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

test("an unknown deep link falls back to the list", async () => {
  const list = render("missing");
  await list.findByRole("button", { name: "New channel" });
  expect(list.queryByRole("button", { name: /Back/ })).toBeNull();
  list.lifecycle.unmount();
});

test("tasks are grouped by state, and a reviewed one can be marked done", async () => {
  const list = render("tasks");
  await list.findByText("1 waiting for you");
  const headings = (await list.findAllByRole("heading", { level: 3 })).map((h) => h.textContent);
  expect(headings).toEqual(["Ready for review (1)", "Working (1)"]);
  list.lifecycle.unmount();

  const page = render("task/k1");
  fireEvent.click(await page.findByRole("button", { name: "Mark done" }));
  expect(actions).toEqual([{ id: "k1", action: "done" }]);
  page.lifecycle.unmount();
});
