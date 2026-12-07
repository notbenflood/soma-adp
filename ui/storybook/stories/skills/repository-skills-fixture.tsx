import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { SAVED_PROVIDER_METADATA_FIXTURES as CONNECTABLE_APP_DEFINITIONS } from "@paperclipai/shared/__fixtures__/connection-metadata";
import { Layout } from "@/components/Layout";
import { Button } from "@/components/ui/button";
import { CompanySkills } from "@/pages/CompanySkills";
import { SkillSources } from "@/pages/SkillSources";
import { SkillStudio } from "@/pages/SkillStudio";
import { PluginLauncherProvider } from "@/plugins/launchers";
import { Link, Route, Routes, useNavigate } from "@/lib/router";
import { queryKeys } from "@/lib/queryKeys";
import { COMPANY_ID, COMMIT, installFixtures, repositoryCandidates, repositoryFixture, SOURCE_ID } from "../../fixtures/githubSkillSources";

type Step = "start" | "repository" | "selection" | "imported" | "library" | "detail" | "agents" | "assigned" | "refresh" | "new-skills" | "scanning" | "saving";
const routes: Record<Step, string> = {
  start: "/skills",
  scanning: "/skills/sources/new",
  saving: "/skills/sources/new",
  repository: "/skills/sources/new",
  selection: "/skills/sources/new",
  imported: "/skills/sources",
  library: "/skills",
  detail: "/skills/code-review",
  agents: "/skills/code-review?tab=agents",
  assigned: "/skills/code-review?tab=agents",
  refresh: "/skills/sources",
  "new-skills": `/skills/sources/${SOURCE_ID}`,
};

function OutsideJourney() {
  return <div className="flex flex-col items-start gap-3 p-6">
    <p className="text-sm text-muted-foreground">This preview covers the GitHub skills journey. Other app destinations are available in the running app.</p>
    <Button asChild variant="outline"><Link to="/skills">Return to Skills</Link></Button>
  </div>;
}

export function RepositorySkillsFixture({ step = "start", packageScenario }: { step?: Step; packageScenario?: "ready" | "warnings" | "missing" | "setup" }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const initialNavigate = useRef(navigate);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const empty = ["start", "repository", "selection", "scanning", "saving"].includes(step);
    const cleanup = installFixtures(empty, false, { journey: true, packageScenario, scan: step === "scanning" ? "large" : undefined, saving: step === "saving", refreshed: step === "new-skills", assigned: step === "assigned" });
    const draftKeys = ["new", SOURCE_ID].map(id => `paperclip.skill-source-draft:${COMPANY_ID}:${id}`);
    const previousDrafts = draftKeys.map(key => sessionStorage.getItem(key));
    draftKeys.forEach(key => sessionStorage.removeItem(key));
    if (step === "scanning") sessionStorage.setItem(draftKeys[0]!, JSON.stringify({ repositoryUrl: "https://github.com/acme/team-skills" }));
    if (step === "selection" || step === "saving") {
      const discovered = repositoryCandidates(packageScenario).filter(candidate => packageScenario || !candidate.path.includes("/security/"));
      sessionStorage.setItem(draftKeys[0]!, JSON.stringify({
        repositoryUrl: "https://github.com/acme/team-skills", trackingRef: "main", connectionId: "github-storybook",
        packageMode: "repository",
        selectedPaths: discovered.map(candidate => candidate.path), excludedFolders: [],
        discovery: { repositoryId: "123456", repositoryUrl: "https://github.com/acme/team-skills", fullName: "acme/team-skills", trackingRef: "main", commitSha: COMMIT, candidates: discovered, warnings: [], packageMode: "repository", repositoryPackage: repositoryFixture(packageScenario) },
      }));
    }
    client.setQueryData(queryKeys.apps.gallery(COMPANY_ID), {
      apps: CONNECTABLE_APP_DEFINITIONS.filter(app => app.slug === "github").map(app => ({ ...app, ownershipAvailability: { platform_shared: true, platform_provisioned: false, customer: true, dcr: true } })),
      capabilities: { canSetCompanyInstall: true, canCreateOrganizationGrant: true, canConnectAsCurrentUser: true },
    });
    client.setQueryData(queryKeys.tools.applications(COMPANY_ID), { applications: [] });
    client.setQueryData(queryKeys.tools.connections(COMPANY_ID), { connections: [] });
    initialNavigate.current(routes[step], { replace: true });
    setReady(true);
    return () => {
      cleanup();
      draftKeys.forEach((key, index) => {
        const previous = previousDrafts[index];
        if (previous === null || previous === undefined) sessionStorage.removeItem(key);
        else sessionStorage.setItem(key, previous);
      });
    };
  }, [client, step, packageScenario]);
  if (!ready) return null;
  return <PluginLauncherProvider>
    <Routes>
      <Route path="/:companyPrefix" element={<Layout />}>
        <Route path="skills/sources" element={<SkillSources />} />
        <Route path="skills/sources/:sourceId" element={<SkillSources />} />
        <Route path="skills/studio/:skillId" element={<SkillStudio />} />
        <Route path="skills/*" element={<CompanySkills />} />
        <Route path="*" element={<OutsideJourney />} />
      </Route>
    </Routes>
  </PluginLauncherProvider>;
}
