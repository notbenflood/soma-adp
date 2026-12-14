export function TaskStatusAppearance() {
  return <style data-superclip-appearance="task-status">{`
:root {
  --superclip-task-stone: #6b6258;
  --superclip-task-blue: #216fba;
  --superclip-task-blue-base: #5385b5;
  --superclip-task-amber: #97590f;
  --superclip-task-green: #187941;
  --superclip-task-inbox-size: 40%;
  --superclip-task-ring-size: 42%;
  --superclip-task-ring-duration: 1.44s;
}
.dark {
  --superclip-task-stone: #b7ab9e;
  --superclip-task-blue: #5caaf6;
  --superclip-task-blue-base: #3977b1;
  --superclip-task-amber: #db932e;
  --superclip-task-green: #35c264;
}
[data-slot="task-status-glyph"] {
  --superclip-task-mark: var(--superclip-task-stone);
}
[data-slot="task-status-glyph"]:is([data-task-status="blocked"], [data-task-status="in_queue"]) {
  --superclip-task-mark: var(--superclip-task-amber);
}
[data-slot="task-status-glyph"]:is([data-task-status="ready_for_review"], [data-task-status="complete"]) {
  --superclip-task-mark: var(--superclip-task-green);
}
[data-slot="task-status-glyph"][data-task-status="complete"] {
  --superclip-task-ring-size: 75%;
}
[data-slot="task-status-glyph"][data-task-status="in_progress"] {
  --superclip-task-mark: var(--superclip-task-blue);
}
[data-slot="task-status-glyph"]:not([data-task-status="cancelled"]) > svg {
  display: none;
}
[data-slot="task-status-glyph"]:is([data-task-status="idle"], [data-task-status="inbox"])::before {
  content: "";
  position: absolute;
  inset: 0;
  margin: auto;
  border-radius: 50%;
  pointer-events: none;
}
[data-slot="task-status-glyph"]:is([data-task-status="idle"], [data-task-status="inbox"])::before {
  width: var(--superclip-task-inbox-size);
  height: var(--superclip-task-inbox-size);
  border: var(--sz-1px) solid var(--superclip-task-mark);
  background: none;
}
[data-slot="task-status-glyph"]:is([data-task-status="idle"], [data-task-status="inbox"])[data-task-unread="true"]::before {
  background: var(--superclip-task-mark);
}
[data-slot="task-status-glyph"] > svg[data-slot="task-status-ring"] {
  display: block;
  width: 100%;
  height: 100%;
  color: var(--superclip-task-mark);
}
[data-slot="task-status-ring"] > :is([data-part="ring"], [data-part="arc"]) {
  r: calc(var(--superclip-task-ring-size) / 2 - var(--sz-1px) / 2);
  stroke-width: var(--sz-1px);
}
[data-slot="task-status-glyph"][data-task-working="true"] > [data-slot="task-status-ring"] > [data-part="ring"] {
  stroke: var(--superclip-task-blue-base);
}
[data-slot="task-status-glyph"][data-task-unread="true"]:not(:is([data-task-status="complete"], [data-task-working="true"])) > [data-slot="task-status-ring"] > [data-part="ring"] {
  fill: currentColor;
}
[data-slot="task-status-glyph"]:not([data-task-status="complete"]) > [data-slot="task-status-ring"] > circle:not([data-part]),
[data-slot="task-status-glyph"]:not(:is([data-task-status="complete"], [data-task-status="cancelled"])) > [data-slot="task-status-unread"] {
  display: none;
}
@media (prefers-reduced-motion: no-preference) {
  [data-slot="task-status-ring"] [data-part="arc"] {
    transform-origin: 50% 50%;
    animation: superclip-task-status-spin var(--superclip-task-ring-duration) linear infinite;
  }
}
@keyframes superclip-task-status-spin {
  to { transform: rotate(1turn); }
}
[data-slot="task-project-group-icon"] > span {
  color: inherit;
  background: none !important;
}
[data-slot="task-project-group-icon"] svg {
  width: 100%;
  height: 100%;
}
`}</style>;
}
