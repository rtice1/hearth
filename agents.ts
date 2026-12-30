import type { BbPluginApi } from "@get-bb/plugin-sdk";

// Only agents that are set up here. bb also lists ones whose CLI is not installed.
const AGENTS = ["claude-code", "pi"];

export async function listAgents(bb: BbPluginApi, machineId: string | null = null) {
  const providers = await bb.sdk.providers.list(machineId ? { hostId: machineId } : {});
  return providers.filter((p) => AGENTS.includes(p.id));
}
