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
  if (!root || !directory) return false;
  const absolute = path.resolve(directory);
  return absolute === path.join(root, "paperclip") || absolute === path.join(root, "soma-adp");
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

function configuredSomaAdpBundleDir() {
  const value = process.env.SOMA_ADP_BUNDLED_SKILL_DIR;
  if (value === undefined) return null;
  if (!path.isAbsolute(value)) throw new Error("SOMA_ADP_BUNDLED_SKILL_DIR must be an absolute directory path");
  return path.resolve(value);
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
  const bundleDir = configuredSomaAdpBundleDir();
  const alias = path.join(root, "soma-adp");
  if (bundleDir && within(alias, absolute)) {
    // The release sets this one target. A changed alias or a link inside the
    // package must never extend the configured skills boundary.
    if (realCandidate !== path.join(bundleDir, path.relative(alias, absolute))) throw deny();
    return;
  }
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

// Studio may expose the released Soma ADP package at a single configured alias.
// Keep discovering separately assigned skills in the existing local package.
export async function discoverConfiguredBundledSkillDirectories(companyId: string): Promise<string[] | null> {
  const root = configuredSkillRoot();
  if (!root) return null;
  await assertConfiguredSkillPath(root, companyId);
  const bundleDir = configuredSomaAdpBundleDir();
  const directories: string[] = [];
  if (bundleDir) {
    const alias = path.join(root, "soma-adp");
    const skillFile = path.join(alias, "SKILL.md");
    if (!(await fs.lstat(alias)).isSymbolicLink()) {
      throw forbidden("The Soma ADP skill alias must point to the configured release directory");
    }
    await assertConfiguredSkillPath(alias, companyId);
    await assertConfiguredSkillPath(skillFile, companyId);
    if (!(await fs.lstat(skillFile)).isFile()) {
      throw forbidden("The Soma ADP skill must contain a regular SKILL.md file");
    }
    directories.push(alias);
  }
  const packageRoot = path.join(root, "paperclip");
  const packageStat = await fs.lstat(packageRoot).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!packageStat) return directories;
  await assertConfiguredSkillPath(packageRoot, companyId);
  if (packageStat.isSymbolicLink() || !packageStat.isDirectory()) {
    throw forbidden("Configured Paperclip skill package must be a directory without symbolic links");
  }
  const entries = await fs.readdir(packageRoot, { withFileTypes: true });
  for (const directory of [...(bundleDir ? [] : [packageRoot]), ...entries.filter((entry) => !isPaperclipRoleSkillFamily(entry.name) && (entry.isDirectory() || entry.isSymbolicLink()))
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
