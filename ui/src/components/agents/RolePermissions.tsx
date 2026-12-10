import type { AgentRoleBaseline } from "@paperclipai/shared";
import { TRUST_PRESET_LABELS } from "@/lib/trust-policy-ui";

export function RolePermissions({ baseline }: { baseline: AgentRoleBaseline }) {
  const fields = [
    ["Delegate work", baseline.canDelegate ? "Eligible" : "Disabled", "Task and organization checks apply."],
    ["Create or hire agents", baseline.canCreateAgents ? "Enabled" : "Disabled", "Hiring requires board approval."],
    ["Create or import skills", baseline.canCreateSkills ? "Enabled" : "Disabled", "Profile default. Company skill policy governs access."],
    ["Review trust", TRUST_PRESET_LABELS[baseline.trustPreset], baseline.trustPreset === "low_trust_review"
      ? "Contained execution with quarantined output." : "Organization-visible collaboration."],
  ];

  return (
    <div className="space-y-4">
      <dl className="divide-y divide-border overflow-hidden rounded-lg border border-border">
        {fields.map(([label, value, description]) => (
          <div key={label} className="flex items-start justify-between gap-4 px-4 py-3 text-sm">
            <dt>
              <span className="block font-medium">{label}</span>
              <span className="block text-xs text-muted-foreground">{description}</span>
            </dt>
            <dd className="shrink-0 text-right">{value}</dd>
          </div>
        ))}
      </dl>
      {(Object.keys(baseline.policy).length > 0 || baseline.grants.length > 0) && (
        <details className="rounded-lg border border-border px-4 py-3 text-sm">
          <summary className="cursor-pointer font-medium">Containment, advanced policy and grants</summary>
          {Object.keys(baseline.policy).length > 0 && (
            <pre className="mt-3 whitespace-pre-wrap break-all rounded-md bg-muted p-3 text-xs">
              {JSON.stringify(baseline.policy, null, 2)}
            </pre>
          )}
          {baseline.grants.length > 0 && (
            <ul className="mt-3 space-y-2">
              {baseline.grants.map((grant) => (
                <li key={grant.permissionKey}>
                  <code className="text-xs">{grant.permissionKey}</code>
                  {grant.selfSubtree && <span className="ml-2 text-xs text-muted-foreground">Own reporting subtree</span>}
                  {grant.scope && Object.keys(grant.scope).length > 0 && (
                    <pre className="mt-1 whitespace-pre-wrap break-all rounded-md bg-muted p-2 text-xs">
                      {JSON.stringify(grant.scope, null, 2)}
                    </pre>
                  )}
                </li>
              ))}
            </ul>
          )}
        </details>
      )}
    </div>
  );
}
