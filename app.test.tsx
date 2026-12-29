// @vitest-environment jsdom
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { expect, test } from "vitest";

const app = await loadPluginApp(() => import("./app"));
const render = (subPath: string) => renderSlot(app.navPanels[0]!, { subPath }, {});

test("opens a chat from the list, and Back replaces it", async () => {
  const list = render("");
  (await list.findByRole("button", { name: /Claude test/ })).click();
  expect(JSON.stringify(list.inspection.navigateCalls)).toContain("thr_rkbwmz5zua");
  list.lifecycle.unmount();

  const chat = render("thr_rkbwmz5zua");
  (await chat.findByRole("button", { name: /Back/ })).click();
  expect(JSON.stringify(chat.inspection.navigateCalls)).toContain('"replace":true');
  chat.lifecycle.unmount();
});

test("an unknown deep link falls back to the list", () => {
  const list = render("thr_missing");
  expect(list.queryByRole("button", { name: /Back/ })).toBeNull();
  list.lifecycle.unmount();
});
