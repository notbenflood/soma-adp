import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { CompanySkillCreateRequest } from "@paperclipai/shared";
import { resolvePaperclipInstanceRoot } from "../../home-paths.js";
import { companySkillService } from "../../services/company-skills.js";

export async function importSkillFixture(
  service: ReturnType<typeof companySkillService>,
  companyId: string,
  input: Pick<CompanySkillCreateRequest, "name" | "slug" | "markdown" | "categories" | "sharingScope" | "description" | "tagline">,
  actor?: Parameters<ReturnType<typeof companySkillService>["createVersion"]>[3],
) {
  const slug = input.slug ?? input.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const source = join(resolvePaperclipInstanceRoot(), "skills", companyId, slug);
  const markdown = input.markdown ?? `---\nname: ${JSON.stringify(input.name)}\nslug: ${slug}\nskillKey: company/${companyId}/${slug}\ndescription: ${JSON.stringify(input.description ?? "Test skill")}\n---\n\n# ${input.name}\n`;
  await mkdir(source, { recursive: true });
  await writeFile(join(source, "SKILL.md"), markdown);
  const result = await service.importFromSource(companyId, source);
  const skill = result.imported[0];
  if (!skill) throw new Error("Fixture skill was not imported");
  // Existing caller tests exercise saved pins and metadata independent of the retired authoring UI.
  if (input.categories || input.sharingScope || input.tagline) {
    await service.updateSkill(companyId, skill.id, { categories: input.categories, sharingScope: input.sharingScope, tagline: input.tagline });
  }
  const version = await service.createVersion(companyId, skill.id, { label: "Initial version" }, actor);
  return { ...(await service.getById(companyId, skill.id))!, currentVersionId: version.id };
}
