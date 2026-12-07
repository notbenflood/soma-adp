import fs from "node:fs/promises";
import { parse } from "smol-toml";

export async function readCodexToml(filename: string) {
  const content = await fs.readFile(filename, "utf8").catch(error => {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw error;
  });
  return parse(content);
}
