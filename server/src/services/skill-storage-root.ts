import { promises as fs } from "node:fs";
import path from "node:path";
import { forbidden } from "../errors.js";

export const SKILL_AUTHORING_IMPORT_MESSAGE =
  "Save SKILL.md in a visible skill directory under the configured skills root, then use Skills → Import with its local path.";

export function isPaperclipRoleSkillFamily(name: string) {
  return name === "manager" || name === "worker";
}

export function isConfiguredPaperclipCoreDirectory(directory: string | null) {
  const root = configuredSkillRoot();
  return Boolean(root && directory && path.resolve(directory) === path.join(root, "paperclip"));
}

export function configuredSkillRoot() {
  const value = process.env.PAPERCLIP_SKILLS_ROOT;
  if (value === undefined) return null;
  if (!value.trim() || !path.isAbsolute(value)) {
    throw new Error("PAPERCLIP_SKILLS_ROOT must be an absolute directory path");
  }
  return path.resolve(value);
}

export function rejectAlternateSkillSource() {
  if (configuredSkillRoot()) {
    throw forbidden("This instance uses only PAPERCLIP_SKILLS_ROOT for skills. Place the skill there and import its local path.", {
      code: "skill_single_root_required",
    });
  }
}

function within(root: string, candidate: string) {
  return candidate === root || candidate.startsWith(`${root}${path.sep}`);
}

export async function assertConfiguredSkillPath(candidate: string, companyId?: string) {
  const root = configuredSkillRoot();
  if (!root) return;
  const absolute = path.resolve(candidate);
  const deny = () => forbidden("Skill source must remain inside the configured skill root", {
    code: "skill_workspace_boundary_denied",
  });
  if (!within(root, absolute)) throw deny();
  const realRoot = await fs.realpath(root);
  const realCandidate = await fs.realpath(absolute);
  if (!within(realRoot, realCandidate)) throw deny();
  for (const [base, target] of [[root, absolute], [realRoot, realCandidate]]) {
    if (companyId && within(path.join(base, ".paperclip"), target)
      && !within(path.join(base, ".paperclip", companyId), target)) throw deny();
  }
}

export function assertVisibleSkillRelativePath(relativePath: string) {
  if (relativePath.split(path.sep).some(segment => segment.startsWith("."))) {
    throw forbidden(SKILL_AUTHORING_IMPORT_MESSAGE, { code: "skill_import_required" });
  }
}

export async function assertVisibleSkillImportPath(candidate: string, companyId: string) {
  const root = configuredSkillRoot();
  if (!root) return;
  await assertConfiguredSkillPath(candidate, companyId);
  for (const [base, target] of [[root, path.resolve(candidate)], [await fs.realpath(root), await fs.realpath(candidate)]]) {
    assertVisibleSkillRelativePath(path.relative(base, target));
  }
}

// The shared Paperclip skill is a package: its own SKILL.md plus optional
// immediate child skills. Do not require an onboarding/catalog installation,
// scan other departments, or fall back to an application-local skill copy.
export async function discoverConfiguredBundledSkillDirectories(companyId: string): Promise<string[] | null> {
  const root = configuredSkillRoot();
  if (!root) return null;
  await assertConfiguredSkillPath(root, companyId);
  const packageRoot = path.join(root, "paperclip");
  const packageStat = await fs.lstat(packageRoot).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!packageStat) return [];
  await assertConfiguredSkillPath(packageRoot, companyId);
  if (packageStat.isSymbolicLink() || !packageStat.isDirectory()) {
    throw forbidden("Configured Paperclip skill package must be a directory without symbolic links");
  }
  const directories: string[] = [];
  const entries = await fs.readdir(packageRoot, { withFileTypes: true });
  for (const directory of [packageRoot, ...entries.filter((entry) => !isPaperclipRoleSkillFamily(entry.name) && (entry.isDirectory() || entry.isSymbolicLink()))
    .map((entry) => path.join(packageRoot, entry.name))]) {
    await assertConfiguredSkillPath(directory, companyId);
    if ((await fs.lstat(directory)).isSymbolicLink()) {
      throw forbidden("Configured Paperclip skill package must not contain symbolic links");
    }
    const skillFile = path.join(directory, "SKILL.md");
    const stat = await fs.lstat(skillFile).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (!stat) continue;
    await assertConfiguredSkillPath(skillFile, companyId);
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw forbidden("Configured skill entry must be a regular SKILL.md file");
    }
    directories.push(directory);
  }
  return directories.sort();
}
