export const COMPANY_PACKAGE_EXTENSION = ".soma-adp.yaml";

const extensionNames = [COMPANY_PACKAGE_EXTENSION, ".soma-adp.yml", ".paperclip.yaml", ".paperclip.yml"];

export function isCompanyPackageExtension(filePath: string): boolean {
  const filename = filePath.split("/").pop() ?? "";
  return extensionNames.includes(filename);
}

export function findCompanyPackageExtension<T>(files: Record<string, T>): string | null {
  for (const name of extensionNames) {
    if (Object.hasOwn(files, name)) return name;
  }
  const paths = Object.keys(files);
  for (const name of extensionNames) {
    const nested = paths.find((filePath) => filePath.endsWith(`/${name}`));
    if (nested !== undefined) return nested;
  }
  return null;
}

export function isCompanyPackageSkillTextFile(filePath: string): boolean {
  const parts = filePath.split("/");
  return parts.length >= 3 && parts[0] === "skills"
    && parts.every((part) => part.length > 0 && !part.startsWith("."))
    && (/\.(?:cjs|js|json|md|mjs|py|sh|txt|ya?ml)$/i.test(filePath) || parts.at(-1) === "LICENSE");
}
