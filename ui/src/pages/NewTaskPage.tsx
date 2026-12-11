import { useEffect } from "react";
import { useAccountIdentity } from "@/api/companies-query";
import { Button } from "@/components/ui/button";
import { NewTaskDraft } from "@/components/NewTaskDraft";
import { PaperclipLoading } from "@/components/AnimatedPaperclipIcon";
import { useBreadcrumbActions } from "@/context/BreadcrumbContext";
import { useCompany } from "@/context/CompanyContext";
import type { NewIssueDefaults } from "@/context/DialogContext";
import { newTaskDraftKey } from "@/lib/mobile-launch";
import { useLocation, useParams } from "@/lib/router";

const emptyDefaults: NewIssueDefaults = {};

export function NewTaskPage() {
  const { companyPrefix } = useParams<{ companyPrefix: string }>();
  const { selectedCompany, loading, companyListUnavailable, retryCompanies } = useCompany();
  const { userId, settled, failed } = useAccountIdentity();
  const { state } = useLocation();
  const { setBreadcrumbs } = useBreadcrumbActions();
  const sameScope = state?.draftCompanyId === selectedCompany?.id && state?.draftUserId === userId;
  const defaults: NewIssueDefaults = sameScope ? state?.newIssueDefaults ?? emptyDefaults : emptyDefaults;
  const draftId = sameScope && typeof state?.draftId === "string" ? state.draftId : "default";
  const label = defaults.parentId ? "New sub-task" : "New task";

  useEffect(() => {
    setBreadcrumbs([{ label }]);
  }, [label, setBreadcrumbs]);

  if (companyListUnavailable || failed) {
    return (
      <div role="alert" className="flex flex-col items-center gap-3 p-6">
        <p>Couldn't load the organization for this task.</p>
        <Button variant="outline" onClick={() => void retryCompanies()}>Retry</Button>
      </div>
    );
  }

  if (loading || !settled || !selectedCompany || (companyPrefix && selectedCompany.issuePrefix.toUpperCase() !== companyPrefix.toUpperCase())) {
    return <PaperclipLoading />;
  }

  const draftKey = newTaskDraftKey(userId, selectedCompany.id, draftId);
  return <NewTaskDraft key={draftKey} defaults={defaults} draftKey={draftKey} />;
}
