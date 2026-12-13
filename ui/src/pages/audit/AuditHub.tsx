import { useCompanyNavigationSlot } from "@/plugins/slots";
import { Dashboard } from "@/pages/Dashboard";
import { useCallback, useEffect } from "react";
import { History } from "lucide-react";
import { EmptyState } from "@/components/EmptyState";
import { PageTabBar } from "@/components/PageTabBar";
import { Tabs } from "@/components/ui/tabs";
import { useBreadcrumbs } from "@/context/BreadcrumbContext";
import { useCompany } from "@/context/CompanyContext";
import { useSidebar } from "@/context/SidebarContext";
import { useNavigate, useSearchParams } from "@/lib/router";
import { Costs } from "@/pages/Costs";
import { Timeline } from "@/pages/Timeline";
import { AuditFeed, type AuditFeedMode } from "./AuditFeed";
import { AuditRuns } from "./AuditRuns";
import { AgentCommentary } from "./AgentCommentary";
import { RoutineAuditActivity } from "./RoutineAuditActivity";
import {
  AUDIT_SECTIONS,
  auditScopeFromSearchParams,
  auditSectionHref,
  type AuditSection,
} from "./audit-navigation";

export function AuditHub({ section }: { section: AuditSection }) {
  const navigate = useNavigate();
  const { selectedCompanyId } = useCompany();
  const { isMobile } = useSidebar();
  const navigationSlot = useCompanyNavigationSlot(selectedCompanyId);
  const sections = navigationSlot ? AUDIT_SECTIONS : AUDIT_SECTIONS.filter(item => item.value !== "dashboard");
  const { setBreadcrumbs } = useBreadcrumbs();
  const [searchParams, setSearchParams] = useSearchParams();
  const scope = auditScopeFromSearchParams(searchParams);
  const mode: AuditFeedMode = scope.mode === "agents" ? "agents" : "all";
  const routineId = scope.entityType === "routine" ? scope.entityId ?? undefined : undefined;
  const actionParam = searchParams.get("action");
  const actionDomain = [
    "issue.",
    "case.",
    "agent.",
    "heartbeat.",
    "approval.",
    "project.",
    "goal.",
    "tool_",
    "cost.",
    "company.",
  ].includes(actionParam ?? "") ? actionParam! : "__all";

  useEffect(() => {
    const current = AUDIT_SECTIONS.find((candidate) => candidate.value === section);
    setBreadcrumbs([
      { label: "Audit", href: section === "activity" ? undefined : "/activity" },
      ...(section === "activity" || !current ? [] : [{ label: current.label }]),
    ]);
  }, [section, setBreadcrumbs]);

  const handleModeChange = useCallback(
    (next: AuditFeedMode) => {
      setSearchParams(
        (current) => {
          const params = new URLSearchParams(current);
          if (next === "agents") params.set("mode", "agents");
          else params.delete("mode");
          return params;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const handleActionDomainChange = useCallback(
    (next: string) => {
      setSearchParams(
        (current) => {
          const params = new URLSearchParams(current);
          if (next === "__all") params.delete("action");
          else params.set("action", next);
          return params;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const handleEntityTypeChange = useCallback((next: string) => {
    setSearchParams((current) => {
      const params = new URLSearchParams(current);
      if (next === "__all") params.delete("entityType");
      else params.set("entityType", next);
      params.delete("entityId");
      return params;
    }, { replace: true });
  }, [setSearchParams]);

  const handleEntityIdChange = useCallback((next: string) => {
    setSearchParams((current) => {
      const params = new URLSearchParams(current);
      if (next.trim()) params.set("entityId", next);
      else params.delete("entityId");
      return params;
    }, { replace: true });
  }, [setSearchParams]);

  const handleClearFilters = useCallback(() => {
    setSearchParams((current) => {
      const params = new URLSearchParams(current);
      params.delete("action");
      params.delete("entityType");
      params.delete("entityId");
      return params;
    }, { replace: true });
  }, [setSearchParams]);

  function selectSection(value: string) {
    const next = value as AuditSection;
    const href = auditSectionHref(next, scope);
    navigate(navigationSlot ? `/work/audit${next === "dashboard" ? "" : `/${next}`}${href.includes("?") ? href.slice(href.indexOf("?")) : ""}` : href);
  }

  if (!selectedCompanyId) {
    return <EmptyState icon={History} message="Select an organization to view Audit." />;
  }

  return (
    <div className="space-y-4 md:space-y-6">
      {!isMobile ? <h1 className="text-3xl font-semibold tracking-tight text-foreground">Audit</h1> : null}
      <Tabs value={section} onValueChange={selectSection}>
        <PageTabBar items={sections} value={section} onValueChange={selectSection} align="start" />
      </Tabs>

      {section === "dashboard" ? <Dashboard /> : section === "commentary" ? (
        <AgentCommentary key={selectedCompanyId} companyId={selectedCompanyId} />
      ) : section === "activity" && routineId ? (
        <RoutineAuditActivity companyId={selectedCompanyId} routineId={routineId} />
      ) : section === "activity" ? (
        <AuditFeed
          companyId={selectedCompanyId}
          hideHeader
          compact={isMobile}
          mode={mode}
          onModeChange={handleModeChange}
          actionDomain={actionDomain}
          onActionDomainChange={handleActionDomainChange}
          entityType={scope.entityType ?? "__all"}
          onEntityTypeChange={handleEntityTypeChange}
          entityId={scope.entityId ?? ""}
          onEntityIdChange={handleEntityIdChange}
          onClearFilters={handleClearFilters}
          lockedAgentId={scope.agentId ?? undefined}
          lockedRunId={scope.runId ?? undefined}
          lockedEntity={
            scope.entityType && scope.entityId
              ? { type: scope.entityType, id: scope.entityId }
              : undefined
          }
        />
      ) : section === "runs" ? (
        <AuditRuns companyId={selectedCompanyId} routineId={routineId} />
      ) : section === "budgets" ? (
        <Costs embedded initialTab="budgets" lockTab />
      ) : section === "timeline" ? (
        <Timeline embedded />
      ) : (
        <Costs embedded initialTab="overview" hideBudgetsTab />
      )}
    </div>
  );
}
