import { NativeSelect } from "@/components/ui/select";
import { useQuery } from "@tanstack/react-query";
import { ApiError } from "@/api/client";
import { instanceSettingsApi } from "@/api/instanceSettings";
import { queryKeys } from "@/lib/queryKeys";
import { useEffect, useId, type ReactNode } from "react";
import { Card } from "@/components/ui/card";
import { useBreadcrumbs } from "@/context/BreadcrumbContext";
import { TEXT_SIZE_OPTIONS, useTheme, type TextSize, type ThemePreference } from "@/context/ThemeContext";
import { Link } from "@/lib/router";
import { setChatSendOnEnter, useChatSendOnEnter } from "@/lib/chat-preferences";

function SettingsPage({ title, children }: { title: string; children: ReactNode }) {
  const { setBreadcrumbs } = useBreadcrumbs();
  useEffect(() => {
    setBreadcrumbs([{ label: "Settings", href: "/company/settings" }, { label: title }]);
  }, [setBreadcrumbs, title]);
  return <div className="max-w-3xl space-y-4">
    <h1 className="text-lg font-semibold">{title}</h1>
    <Card className="gap-0 divide-y divide-border py-0">{children}</Card>
  </div>;
}

function SettingsChoice<T extends string>({ label, description, options, value, onChange }: {
  label: string;
  description: string;
  options: ReadonlyArray<{ value: T; label: string }>;
  value: T;
  onChange: (value: T) => void;
}) {
  const descriptionId = useId();
  return <label className="flex flex-wrap items-center justify-between gap-3 p-4">
    <span className="space-y-1">
      <span className="block text-sm font-medium">{label}</span>
      <span id={descriptionId} className="block text-xs text-muted-foreground">{description}</span>
    </span>
    <NativeSelect
      aria-label={label}
      aria-describedby={descriptionId}
      className="h-9 w-full max-w-full rounded-md border border-input bg-background px-3 text-sm sm:w-auto"
      value={value}
      onChange={(event) => {
        const choice = options.find((option) => option.value === event.target.value);
        if (choice) onChange(choice.value);
      }}
    >
      {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </NativeSelect>
  </label>;
}

export function AppearanceSettings() {
  const { themePreference, setTheme, textSize, setTextSize } = useTheme();
  return <SettingsPage title="Appearance">
    <SettingsChoice<ThemePreference> label="Theme" description="Choose the color mode for this browser."
      value={themePreference} onChange={setTheme}
      options={[{ value: "system", label: "System" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} />
    <SettingsChoice<TextSize> label="Text size" description="Adjust text and interface spacing in this browser."
      value={textSize} onChange={setTextSize}
      options={TEXT_SIZE_OPTIONS} />
  </SettingsPage>;
}

export function ChatSettings() {
  const sendOnEnter = useChatSendOnEnter();
  const policy = useQuery({
    queryKey: queryKeys.instance.sharedCommunication,
    queryFn: instanceSettingsApi.getSharedCommunication,
    retry: false,
  });
  const showPolicy = !(policy.error instanceof ApiError && [401, 403].includes(policy.error.status));
  return <SettingsPage title="Chat">
    <SettingsChoice label="Send replies" description="The Send button and ⌘/Ctrl+Enter always send the reply."
      value={sendOnEnter ? "enter" : "shortcut"} onChange={(choice) => setChatSendOnEnter(choice === "enter")}
      options={[{ value: "enter", label: "Enter to send" }, { value: "shortcut", label: "Enter adds a new line" }]} />
    {showPolicy && (policy.data || policy.error) && <section className="space-y-3 p-4">
      <h2 className="text-sm font-medium">Shared communication</h2>
      {policy.error ? <p role="alert" className="text-sm text-destructive">Couldn’t load the shared communication policy.</p>
        : policy.data?.guidance ? <>
          <p className="text-xs text-muted-foreground">Managed by server config. This is the guidance Paperclip sends to agents.</p>
          <pre className="max-h-80 overflow-y-auto whitespace-pre-wrap break-words rounded-md border border-border bg-background p-3 font-mono text-xs">{policy.data.guidance}</pre>
          <a href="/api/instance/settings/shared-communication?view=source" target="_blank" rel="noreferrer"
            className="text-sm font-medium underline underline-offset-4">Open source excerpt</a>
        </> : <p className="text-xs text-muted-foreground">No shared communication policy is configured.</p>}
    </section>}
    <Link to="/company/settings/archived-chats" className="block px-4 py-3 text-sm font-medium hover:bg-accent/50">
      Archived chats
    </Link>
  </SettingsPage>;
}
