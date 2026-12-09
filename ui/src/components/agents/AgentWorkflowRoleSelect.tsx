import { EXTERNAL_AGENT_ROLES, AGENT_ROLE_LABELS, WORKFLOW_AGENT_ROLES, type Agent } from "@paperclipai/shared";
import { NativeSelect } from "@/components/ui/select";

export function hasExternalAgentRoleOptions(agent: Pick<Agent, "adapterType" | "adapterConfig">) {
  return agent.adapterType === "paperclip_runner" &&
    (agent.adapterConfig.provider === "openai_dot" || agent.adapterConfig.provider === "grok_bot" || agent.adapterConfig.provider === "muse");
}

export function AgentWorkflowRoleSelect({
  agent,
  value,
  onChange,
  id,
  disabled,
  "aria-label": ariaLabel,
}: {
  agent: Pick<Agent, "role" | "adapterType" | "adapterConfig">;
  value: string;
  onChange: (value: string) => void;
  id?: string;
  disabled?: boolean;
  "aria-label"?: string;
}) {
  const roles = hasExternalAgentRoleOptions(agent) ? EXTERNAL_AGENT_ROLES : WORKFLOW_AGENT_ROLES;
  const savedRoleIsLegacy = !roles.some(role => role === agent.role);
  return (
    <NativeSelect id={id} aria-label={ariaLabel} value={value} onChange={event => onChange(event.target.value)} disabled={disabled}>
      {savedRoleIsLegacy && <option value={agent.role}>{AGENT_ROLE_LABELS[agent.role] ?? agent.role}</option>}
      {roles.map(role => <option key={role} value={role}>{AGENT_ROLE_LABELS[role]}</option>)}
    </NativeSelect>
  );
}
