import { Navigate } from "../lib/router";
import { useCompany } from "../context/CompanyContext";
import { useAgentRosterFilters } from "../hooks/useAgentRosterFilters";

/** Only the bare route restores memory; explicit status URLs remain authoritative. */
export function AgentRosterRedirect() {
  const { selectedCompanyId } = useCompany();
  const { statusTab, resolved } = useAgentRosterFilters(selectedCompanyId);
  return resolved ? <Navigate to={`/agents/${statusTab}`} replace /> : null;
}
