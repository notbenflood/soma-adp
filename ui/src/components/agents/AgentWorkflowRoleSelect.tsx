import { AGENT_ROLES, AGENT_ROLE_LABELS } from "@paperclipai/shared";
import { NativeSelect } from "@/components/ui/select";

export function AgentWorkflowRoleSelect({
  value,
  onChange,
  id,
  disabled,
  "aria-label": ariaLabel,
}: {
  value: string;
  onChange: (value: string) => void;
  id?: string;
  disabled?: boolean;
  "aria-label"?: string;
}) {
  return (
    <NativeSelect id={id} aria-label={ariaLabel} value={value} onChange={event => onChange(event.target.value)} disabled={disabled}>
      {AGENT_ROLES.map(role => <option key={role} value={role}>{AGENT_ROLE_LABELS[role]}</option>)}
    </NativeSelect>
  );
}
