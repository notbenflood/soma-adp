import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { GOOGLE_WORKSPACE_DEFAULT_SELECTION, GOOGLE_WORKSPACE_SERVICE_GROUPS, googleWorkspaceAccountBindingSchema, googleWorkspaceSelectionForScopes, type ConnectToolApp, type GoogleWorkspaceServiceSelection, type ToolConnection } from "@paperclipai/shared";
import { projectsApi } from "@/api/projects";
import { toolsApi } from "@/api/tools";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { NativeSelect } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { ToggleSwitch } from "@/components/ui/toggle-switch";
import { AppLogo } from "@/pages/apps/AppLogo";

export function GoogleWorkspaceServiceFields({ value, onChange, customerOAuth }: {
  value: GoogleWorkspaceServiceSelection;
  onChange: (value: GoogleWorkspaceServiceSelection) => void;
  customerOAuth?: boolean;
}) {
  const groups = GOOGLE_WORKSPACE_SERVICE_GROUPS.filter(group => customerOAuth || !("customerOnly" in group));
  return <div className="divide-y">
    {groups.map(group => <div key={group.id} className="flex items-center gap-3 py-3">
      <AppLogo name={group.name} brandKey={group.brandKey} size={28} />
      <div className="min-w-0 flex-1 space-y-1">
        <label htmlFor={`workspace-service-${group.id}`} className="text-sm font-medium">{group.name}</label>
        {"description" in group && <p className="text-xs text-muted-foreground">{group.description}</p>}
      </div>
      <NativeSelect aria-label={`${group.name} access`} disabled={!value[group.id]} value={value[group.id] ?? "write"}
        className="w-auto shrink-0 disabled:opacity-50"
        onChange={event => onChange({ ...value, [group.id]: event.target.value as "read" | "write" })}>
        <option value="read">Read only</option><option value="write">Read &amp; write</option>
      </NativeSelect>
      <ToggleSwitch id={`workspace-service-${group.id}`} aria-label={group.name} checked={Boolean(value[group.id])}
        onCheckedChange={checked => {
          const next = { ...value };
          if (checked) next[group.id] = "write";
          else delete next[group.id];
          onChange(next);
        }} />
    </div>)}
  </div>;
}

type DialogProps = {
  onContinue: (value: GoogleWorkspaceServiceSelection, account?: ConnectToolApp["workspaceAccount"]) => void;
  onCancel: (selection?: GoogleWorkspaceServiceSelection) => void;
  initial?: GoogleWorkspaceServiceSelection;
  connection?: ToolConnection;
  customerOAuth?: boolean;
  projectBinding?: { companyId: string; initial?: ConnectToolApp["workspaceAccount"] };
};

export function GoogleWorkspaceServicesDialog(props: DialogProps) {
  const existing = props.connection && props.connection.status !== "draft" ? props.connection : null;
  const grants = useQuery({ queryKey: ["workspace-service-consent", existing?.id], queryFn: () => toolsApi.listConnectionGrants(existing!.id), enabled: Boolean(existing) });
  if (existing && !grants.data) return <Dialog open onOpenChange={open => { if (!open) props.onCancel(); }}><DialogContent>
    <DialogTitle>Connect Google Workspace</DialogTitle><DialogDescription>{grants.isError ? "Could not load your saved service access. Your connection has not changed." : "Loading your saved service access…"}</DialogDescription>
    <footer className="flex items-center justify-between gap-3"><Button variant="ghost" onClick={() => props.onCancel()}>Cancel</Button>{grants.isError && <Button onClick={() => void grants.refetch()}>Try again</Button>}</footer>
  </DialogContent></Dialog>;
  const grant = grants.data?.grants.find(grant => existing?.credentialPolicy === "per_user"
    ? grant.kind === "user" && grant.subjectUserId === grants.data?.currentUserId
    : existing?.credentialPolicy === "per_agent"
      ? grant.kind === "agent" && grant.subjectAgentId === (existing.config?.oauth as { connectorSubjectAgentId?: string } | undefined)?.connectorSubjectAgentId
      : grant.kind === "organization");
  const savedScopes = grant?.providerTenant?.oauth?.requestedScopes ?? grant?.providerTenant?.oauth?.scopes ?? [];
  return <ServicePicker {...props} initial={props.initial ?? (existing ? googleWorkspaceSelectionForScopes(savedScopes) : undefined)} />;
}

function ServicePicker({ onContinue, onCancel, initial, customerOAuth, projectBinding }: DialogProps) {
  const [selection, setSelection] = useState<GoogleWorkspaceServiceSelection>(() => {
    if (!initial) return customerOAuth ? { ...GOOGLE_WORKSPACE_DEFAULT_SELECTION, tasks: "write", contacts: "write" } as const : GOOGLE_WORKSPACE_DEFAULT_SELECTION;
    if (customerOAuth) return initial;
    const { tasks, contacts, ...managedSelection } = initial;
    return managedSelection;
  });
  const [projectId, setProjectId] = useState(projectBinding?.initial?.projectId ?? "");
  const [email, setEmail] = useState(projectBinding?.initial?.email ?? "");
  const projects = useQuery({
    queryKey: ["workspace-connection-projects", projectBinding?.companyId],
    queryFn: () => projectsApi.list(projectBinding!.companyId),
    enabled: Boolean(projectBinding),
  });
  const account = projectId ? googleWorkspaceAccountBindingSchema.safeParse({ projectId, email }).data : undefined;
  const empty = Object.keys(selection).length === 0;
  return <Dialog open onOpenChange={open => { if (!open) onCancel(selection); }}>
    <DialogContent className="sm:max-w-3xl">
      <DialogHeader className="text-left">
        <div className="flex items-center gap-3"><AppLogo name="Google Workspace" brandKey="google" size={40} /><DialogTitle>Connect Google Workspace</DialogTitle></div>
        <DialogDescription className="sr-only">Choose the Google services to connect.</DialogDescription>
      </DialogHeader>
      {projectBinding && <div className="space-y-3">
        <label className="block space-y-1 text-sm">
          <span>Project access</span>
          <NativeSelect value={projectId} onChange={event => setProjectId(event.target.value)}>
            <option value="">Organization-wide</option>
            {(projects.data ?? []).map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
          </NativeSelect>
        </label>
        {projects.isError && <p role="status" className="text-xs text-muted-foreground">Could not load projects. Try again before continuing.</p>}
        {projectId && <label className="block space-y-1 text-sm">
          <span>Google account for this project</span>
          <Input type="email" value={email} onChange={event => setEmail(event.target.value)} />
        </label>}
      </div>}
      <GoogleWorkspaceServiceFields value={selection} onChange={setSelection} customerOAuth={customerOAuth} />
      {empty && <p role="status" className="text-xs text-muted-foreground">Select at least one service to continue.</p>}
      <footer className="flex items-center justify-between gap-3 pt-4">
        <Button variant="ghost" onClick={() => onCancel(selection)}>Cancel</Button>
        <Button disabled={empty || Boolean(projectBinding && (projects.isError || (projectId && !account)))} onClick={() => {
          if (account) onContinue(selection, account);
          else onContinue(selection);
        }}>Continue</Button>
      </footer>
    </DialogContent>
  </Dialog>;
}
