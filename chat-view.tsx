import { ThreadChat } from "@get-bb/plugin-sdk/app";

// bb draws the chat and has no option for bubbles, so these rules lean on its data-message-column
// attribute. If a bb update renames it, messages go back to bb's plain look and nothing else breaks.
const USER =
  "[&_[data-message-column='']>div>div>.bg-surface-recessed]:rounded-2xl [&_[data-message-column='']>div>div>.bg-surface-recessed]:rounded-br-sm [&_[data-message-column='']>div>div>.bg-surface-recessed]:border-transparent [&_[data-message-column='']>div>div>.bg-surface-recessed]:bg-[linear-gradient(color-mix(in_oklab,var(--channel)_30%,var(--background)),color-mix(in_oklab,var(--channel)_20%,var(--background)))] [&_[data-message-column='']>div>div>.bg-surface-recessed]:shadow-[inset_0_0_0_1px_color-mix(in_oklab,var(--channel)_22%,transparent)]";

// Lets the light behind the page through, and fades messages out as they scroll under the header.
const OPEN =
  "[&_[data-page-scroll-viewport]]:bg-transparent! [&_[data-page-scroll-viewport]]:mask-t-from-[calc(100%-1.25rem)] [&_[data-scroll-footer]>.bg-background]:bg-linear-to-t [&_[data-scroll-footer]>.bg-background]:from-background [&_[data-scroll-footer]>.bg-background]:from-85% [&_[data-scroll-footer]>.bg-background]:bg-transparent!";

const COMPOSER =
  "[&_[data-promptbox]]:rounded-2xl! [&_[data-promptbox]]:bg-card! [&_[data-promptbox]]:transition-[border-color,box-shadow] [&_[data-promptbox]]:duration-200 [&_[data-promptbox]:focus-within]:border-[color-mix(in_oklab,var(--channel)_50%,var(--border))]! [&_[data-promptbox]:focus-within]:shadow-[0_0_36px_-6px_color-mix(in_oklab,var(--channel)_38%,transparent),inset_0_1px_0_color-mix(in_oklab,var(--foreground)_8%,transparent)]!";

// bb fades finished steps and the message box hint below readable contrast (WCAG AA).
const READABLE = "[&_[data-timeline-row-id]_.opacity-40]:opacity-100! [&_.ProseMirror_p.is-editor-empty:first-child::before]:opacity-100!";

/** bb's chat, open to the page behind it. The user's messages are bubbles in the color of the channel, set as --channel on the page. */
export function ChatView({ threadId }: { threadId: string }) {
  return (
    <div className={`min-h-0 flex-1 ${USER} ${OPEN} ${COMPOSER} ${READABLE}`}>
      <ThreadChat key={threadId} threadId={threadId} />
    </div>
  );
}
