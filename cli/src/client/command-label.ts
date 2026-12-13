export function buildCliCommandLabel(): string {
  const args = process.argv.slice(2);
  return args.length > 0 ? `soma-adp ${args.join(" ")}` : "soma-adp";
}
