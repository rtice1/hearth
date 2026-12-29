import {
  definePluginApp,
  ThreadChat,
  useBbNavigate,
} from "@get-bb/plugin-sdk/app";

// shortcut: hardcoded threads for the phase 1 iPhone test, replace with channels in phase 2.
const THREADS = [
  { id: "thr_rkbwmz5zua", name: "Claude test", detail: "Long chat, for scrolling" },
  { id: "thr_6ynaeh9wvj", name: "agy test", detail: "Short chat, for approvals" },
];

const PANEL = "channels";

function ChannelsPanel({ subPath }: { subPath: string }) {
  const navigate = useBbNavigate();
  const selected = THREADS.find((thread) => thread.id === subPath);

  return (
    <div className="@container h-full min-h-0">
      <div className="flex h-full min-h-0">
        <nav
          aria-label="Channels"
          className={`${selected ? "hidden" : "block"} w-full shrink-0 overflow-y-auto border-border p-2 @3xl:block @3xl:w-64 @3xl:border-r`}
        >
          {THREADS.map((thread) => (
            <button
              key={thread.id}
              type="button"
              aria-current={thread === selected ? "page" : undefined}
              className="block min-h-14 w-full cursor-pointer rounded-md px-3 py-2 text-left hover:bg-surface-recessed aria-[current=page]:bg-surface-recessed"
              onClick={() => navigate.toPluginPanel(PANEL, { subPath: thread.id })}
            >
              <span className="block truncate text-base">{thread.name}</span>
              <span className="block truncate text-sm text-muted-foreground">
                {thread.detail}
              </span>
            </button>
          ))}
        </nav>
        {selected ? (
          <section
            aria-label={selected.name}
            className="flex min-h-0 min-w-0 flex-1 flex-col"
          >
            <header className="flex h-11 shrink-0 items-center border-b border-border px-1 @3xl:px-4">
              <button
                type="button"
                className="h-11 cursor-pointer px-3 text-sm text-muted-foreground @3xl:hidden"
                // Replace, so the system Back gesture does not reopen the chat just closed.
                onClick={() => navigate.toPluginPanel(PANEL, { replace: true })}
              >
                <span aria-hidden="true">&lsaquo; </span>Back
              </button>
              <h2 className="min-w-0 truncate text-sm font-medium">
                {selected.name}
              </h2>
            </header>
            <div className="min-h-0 flex-1">
              <ThreadChat key={selected.id} threadId={selected.id} />
            </div>
          </section>
        ) : (
          <p className="m-auto hidden text-sm text-muted-foreground @3xl:block">
            Choose a channel
          </p>
        )}
      </div>
    </div>
  );
}

export default definePluginApp((app) => {
  app.slots.navPanel({
    id: PANEL,
    title: "Channels",
    icon: "MessageSquare",
    path: PANEL,
    component: ChannelsPanel,
  });
});
