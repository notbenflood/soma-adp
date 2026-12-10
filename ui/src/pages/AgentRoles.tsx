import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { AGENT_ROLE_LABELS, type AgentRoleConflict, type AgentRoleSummary } from "@paperclipai/shared";
import { ChevronDown } from "lucide-react";
import { agentsApi } from "@/api/agents";
import { RolePermissions } from "@/components/agents/RolePermissions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useBreadcrumbs } from "@/context/BreadcrumbContext";
import { useCompany } from "@/context/CompanyContext";
import { queryKeys } from "@/lib/queryKeys";
import { Link, useLocation } from "@/lib/router";

const conflictLabels: Record<AgentRoleConflict, string> = {
  delegation: "Delegation and assignment scope",
  hiring: "Agent creation and hiring",
  skills: "Skill creation or import",
  trust: "Trust and containment policy",
  grants: "Membership or scoped permission grants",
  unverified: "Settings could not be verified as equivalent",
};

function RoleCard({ role, selected }: { role: AgentRoleSummary; selected: boolean }) {
  const label = AGENT_ROLE_LABELS[role.role];
  const status = role.baseline ? "Shared defaults" : role.conflicts.length ? "Per-agent settings" : "No baseline";
  const mismatches = role.members.flatMap(({ id, name, reportingMismatch }) =>
    reportingMismatch ? [{ id, name, ...reportingMismatch }] : []);

  return (
    <details id={role.role} className="group rounded-lg border border-border" open={selected || undefined}>
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-3 rounded-lg px-4 py-3 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
        <ChevronDown className="size-4 shrink-0 -rotate-90 text-muted-foreground transition-transform group-open:rotate-0" aria-hidden />
        <span className="flex-1 text-sm font-medium">{label}</span>
        {mismatches.length > 0 && <span className="text-xs text-muted-foreground">Check reporting</span>}
        <Badge variant={role.baseline ? "secondary" : "outline"}>{status}</Badge>
      </summary>
      <div className="space-y-4 border-t border-border p-4">
        {role.baseline && <RolePermissions baseline={role.baseline} />}
        {role.conflicts.length > 0 && (
          <div className="space-y-2 text-sm">
            <p className="font-medium">Settings to compare</p>
            <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
              {role.conflicts.map((conflict) => <li key={conflict}>{conflictLabels[conflict]}</li>)}
            </ul>
            <div className="flex flex-wrap gap-x-3 gap-y-1">
              {role.members.map((member) => (
                <Link key={member.id} to={`/agents/${member.id}/permissions`} className="underline underline-offset-4">{member.name}</Link>
              ))}
            </div>
          </div>
        )}
        {role.members.length === 0 && <p className="text-sm text-muted-foreground">No agents currently use this role.</p>}
        {mismatches.length > 0 && (
          <div className="space-y-2 rounded-md border border-border bg-muted/30 p-3 text-sm">
            <p className="font-medium">Reporting lines to review</p>
            <ul className="space-y-1 text-muted-foreground">
              {mismatches.map(({ id, name, current, expected }) => (
                <li key={id}>
                  <Link to={`/agents/${id}`} className="text-foreground underline underline-offset-4">{name}</Link>
                  {current ? ` reports to ${current.name}.` : " has no active manager."}
                  {` Set Reports to on the Identity card to a ${AGENT_ROLE_LABELS[expected]}.`}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </details>
  );
}

export function AgentRoles() {
  const { selectedCompanyId } = useCompany();
  const { setBreadcrumbs } = useBreadcrumbs();
  const { hash } = useLocation();
  const roles = useQuery({
    queryKey: queryKeys.agents.roles(selectedCompanyId ?? ""),
    queryFn: () => agentsApi.listRoles(selectedCompanyId!),
    enabled: Boolean(selectedCompanyId),
  });

  useEffect(() => {
    setBreadcrumbs([{ label: "Organization Settings", href: "/company/settings" }, { label: "Agent Roles" }]);
  }, [setBreadcrumbs]);

  if (!selectedCompanyId) return null;

  return (
    <section aria-labelledby="agent-roles-heading" className="mx-auto max-w-3xl space-y-5 p-4 md:p-6">
      <header className="space-y-1">
        <h1 id="agent-roles-heading" className="text-xl font-semibold">Agent Roles</h1>
        <p className="text-sm text-muted-foreground">
          Review permission and trust defaults. New tasks and chats keep the shared settings assigned when the agent joins.
        </p>
      </header>
      {roles.isPending && <p role="status" className="text-sm text-muted-foreground">Loading agent roles…</p>}
      {roles.isError && (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-lg border border-border p-4 text-sm">
          <p>Agent roles could not be loaded.</p>
          <Button size="sm" variant="outline" onClick={() => void roles.refetch()}>Retry</Button>
        </div>
      )}
      <div className="space-y-2">
        {roles.data?.map((role) => <RoleCard key={role.role} role={role} selected={hash === `#${role.role}`} />)}
      </div>
    </section>
  );
}
