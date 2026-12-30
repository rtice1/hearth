import { ThreadChat } from "@get-bb/plugin-sdk/app";

// bb draws the chat and has no option for bubbles, so these rules lean on its data-message-column
// attribute. If a bb update renames it, messages go back to bb's plain look and nothing else breaks.
const USER =
  "[&_[data-message-column='']>div>div>.bg-surface-recessed]:rounded-2xl [&_[data-message-column='']>div>div>.bg-surface-recessed]:rounded-br-sm [&_[data-message-column='']>div>div>.bg-surface-recessed]:border-transparent [&_[data-message-column='']>div>div>.bg-surface-recessed]:bg-[color-mix(in_oklab,var(--channel)_24%,var(--background))]";
const AGENT =
  "[&_[data-message-column=assistant]>:first-child]:w-fit [&_[data-message-column=assistant]>:first-child]:max-w-[92%] [&_[data-message-column=assistant]>:first-child]:rounded-2xl [&_[data-message-column=assistant]>:first-child]:rounded-bl-sm [&_[data-message-column=assistant]>:first-child]:bg-surface-recessed [&_[data-message-column=assistant]>:first-child]:px-4 [&_[data-message-column=assistant]>:first-child]:py-2.5";

// bb lets wide tables stick out past the text, which would break out of the bubble. They scroll inside instead.
const TABLES = "[&_[data-message-column=assistant]_[data-wide-block]]:mx-0! [&_[data-message-column=assistant]_[data-wide-block]]:w-auto!";

// bb fades finished steps and the message box hint below readable contrast (WCAG AA).
const READABLE = "[&_[data-timeline-row-id]_.opacity-40]:opacity-100! [&_.ProseMirror_p.is-editor-empty:first-child::before]:opacity-100!";

/** bb's chat with message bubbles. The user's take the color of the channel, set as --channel on the page. */
export function ChatView({ threadId }: { threadId: string }) {
  return (
    <div className={`min-h-0 flex-1 ${USER} ${AGENT} ${TABLES} ${READABLE}`}>
      <ThreadChat key={threadId} threadId={threadId} />
    </div>
  );
}
