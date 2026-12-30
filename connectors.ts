import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import type { Channel, ConnectorView } from "./contract";
import type { Store } from "./store";

const GATEWAY = "bb--mcp-gateway";
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

const connection = z.object({ id: z.string(), name: z.string(), url: z.string(), enabled: z.boolean(), needsSignIn: z.boolean() });
const probe = z.object({ ok: z.boolean(), error: z.string().optional(), reason: z.string().optional() });

/** Connections live in bb and are shared. A channel only decides which of them its chats may use. */
export function createConnectors(bb: BbPluginApi, store: Store) {
  const call = <T>(method: string, input: Record<string, unknown> | null, outputSchema: z.ZodType<T>) =>
    bb.sdk.plugins.callRpc({ pluginId: GATEWAY, method, input: input as never, outputSchema });

  async function view(channel: Channel): Promise<{ connectors: ConnectorView[]; problem: string | null }> {
    try {
      const { connections } = await call("connections.list", null, z.object({ connections: z.array(connection) }));
      const own = store.connectors.of(channel.id);
      return {
        connectors: connections.map(({ id, name, url, enabled, needsSignIn }) => ({ id, name, url, needsSignIn, on: own.get(id) ?? enabled })),
        problem: null,
      };
    } catch (error) {
      const off = /unknown_method|no rpc method|not (installed|enabled|running|found)/i.test(message(error));
      return { connectors: [], problem: off ? "bb's connectors are switched off. Turn on MCP gateway in bb's Settings, under Experiments." : message(error) };
    }
  }

  /** Gives a chat its channel's choices. bb checks them again on every call, so this also works on a running chat. */
  async function apply(channelId: string, threadId: string) {
    for (const [id, on] of store.connectors.of(channelId))
      await call("access.setThread", { threadId, connection: id, override: on ? "on" : "off" }, z.unknown()).catch((error) =>
        bb.log.warn(`Could not set a connector for ${threadId}: ${message(error)}`),
      );
  }

  async function set(channel: Channel, id: string, on: boolean) {
    store.connectors.set(channel.id, id, on);
    const chats = [channel.threadId, ...store.links.list(channel.id).filter((l) => !l.closed).map((l) => l.threadId)];
    for (const threadId of chats) if (threadId) await call("access.setThread", { threadId, connection: id, override: on ? "on" : "off" }, z.unknown());
  }

  /** Off everywhere but in this channel, so a new connector does not reach the others unasked. */
  async function add(channel: Channel, name: string, url: string): Promise<string> {
    const made = await call("connections.add", { name, url, enabled: false }, z.object({ connection: connection.pick({ id: true }), probe }));
    await set(channel, made.connection.id, true);
    if (made.probe.ok) return `Added ${name}.`;
    return made.probe.reason === "needs_sign_in" ? `Added ${name}. Sign in to use it.` : `Added ${name}, but it did not answer: ${made.probe.error}`;
  }

  /** The page to sign in on, or null when that is not needed. */
  async function signIn(id: string): Promise<string | null> {
    const result = await call("connections.signIn", { connection: id }, z.object({ status: z.string(), authorizationUrl: z.string().optional(), message: z.string().optional() }));
    if (result.status === "signed_in") return null;
    if (!result.authorizationUrl) throw new Error(`${result.message ?? "This one needs more details."} Finish it in bb's own Connections settings.`);
    if (!/^https?:\/\//.test(result.authorizationUrl)) throw new Error("The connector gave an address that is not a web page.");
    return result.authorizationUrl;
  }

  return { view, apply, set, add, signIn };
}
