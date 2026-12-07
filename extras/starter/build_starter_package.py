#!/usr/bin/env python3
"""Turn a raw Paperclip company export into the shareable starter package.

Usage:
  paperclipai company export <COMPANY_ID> --out RAW_DIR --include company,agents,skills --force
  python3 -I extras/starter/build_starter_package.py RAW_DIR extras/starter/company

Requires a configuration-only export. What it removes or rewrites:
  * Lines/sections that point at the owner's local policy files (machine-specific absolute paths).
  * The company name and lines matching the configured personal-data pattern.
  * Per-agent AI-connection IDs (they only exist on the owner's server).
  * `tasks:assign_scope` grants whose subtree root is a UUID of the owner's server.
  * Auto-wake heartbeat timers (so nothing spends the friend's AI usage unprompted).
  * The bundled `skills/` folder (the app already ships those skills).
  * Codex-only adapter settings. Agents are switched to the Claude adapter (claude_local).
Nothing here reads secrets; it only post-processes files already written by `company export`.
"""
import re
import shutil
import sys
from pathlib import Path

COMPANY_NAME = "Starter Company"
COMPANY_SLUG = "starter-company"
OLD_NAMES = ()  # filled in from the export's COMPANY.md (longest first)
OLD_SLUG = ""
CLAUDE_MODEL = "claude-sonnet-5-5"
EFFORT_OK = {"low", "medium", "high"}

# Anything matching this must not remain in the output. Add your own names/hosts via
# PAPERCLIP_SCRUB_PATTERN (a regex), e.g. "Alice|my-laptop\\.ts\\.net".
import os
PERSONAL = re.compile(r"/Volumes/|/Users/|[A-Za-z]:\\Users|" + os.environ.get("PAPERCLIP_SCRUB_PATTERN", r"(?!)"))
EXPORT_ENTRIES = {".paperclip.yaml", "COMPANY.md", "README.md", "agents", "images", "skills"}
WORK_SECTION = re.compile(r"""^["']?(projects|tasks|issues|routines|labels|blobs)["']?\s*:""", re.M)
SIDEBAR_SECTION = re.compile(r"^sidebar:[^\n]*\n((?: +[^\n]*\n)*)", re.M)
SIDEBAR_PROJECTS = re.compile(r"""^  ["']?projects["']?\s*:""", re.M)
SECTION_DROP = ("canonical shared guidance", "future agent setup")


def clean_markdown(text: str) -> str:
    lines = text.split("\n")
    out, skipping = [], False
    in_front = bool(lines and lines[0].strip() == "---")
    front_closed = not in_front
    for i, line in enumerate(lines):
        if in_front and i > 0 and line.strip() == "---" and not front_closed:
            front_closed = True
            out.append(line)
            continue
        m = re.match(r"^(#{1,6})\s+(.*)$", line)
        if front_closed and m:
            skipping = m.group(2).strip().lower() in SECTION_DROP
        if skipping:
            continue
        if front_closed and PERSONAL.search(line):
            continue
        out.append(line)
    text = "\n".join(out)
    for old in OLD_NAMES:
        text = text.replace(old, COMPANY_NAME)
    text = text.replace(OLD_SLUG, COMPANY_SLUG) if OLD_SLUG else text
    return re.sub(r"\n{3,}", "\n\n", text).rstrip() + "\n"


def split_blocks(lines, indent):
    """Split a list of YAML lines into items that start with '-' at `indent` spaces."""
    items, cur = [], None
    for ln in lines:
        if ln.startswith(" " * indent + "-") and not ln.startswith(" " * (indent + 1)):
            cur = [ln]
            items.append(cur)
        elif cur is not None:
            cur.append(ln)
    return items


def clean_agent_block(block):
    """block = lines of one agent (header line + body). Return rewritten lines."""
    body = "\n".join(block)

    # adapter: rebuild for Claude, keep only a safe reasoning-effort mapping.
    effort = re.search(r'modelReasoningEffort:\s*"(\w+)"', body)
    eff = effort.group(1) if effort and effort.group(1) in EFFORT_OK else None
    adapter_re = re.compile(r"^    adapter:\n(?:        .*\n|      .*\n)+?(?=    \S)", re.M)
    new_adapter = '    adapter:\n      config:\n        model: "%s"\n' % CLAUDE_MODEL
    if eff:
        new_adapter += '        effort: "%s"\n' % eff
    new_adapter += '      type: "claude_local"\n'
    body = adapter_re.sub(lambda _m: new_adapter, body + "\n", count=1).rstrip("\n")

    # runtime.aiConnection: drop the whole sub-block.
    body = re.sub(r"^      aiConnection:\n(?:        .*\n)+", "", body + "\n", flags=re.M).rstrip("\n")
    # runtime.heartbeat: no auto-wake timers; the friend's agents run only when assigned work.
    body = re.sub(r"^      heartbeat:\n(?:        .*\n)+", "", body + "\n", flags=re.M).rstrip("\n")
    # `runtime:` with nothing left under it.
    body = re.sub(r"^    runtime:\n(?=    \S)", "", body + "\n", flags=re.M).rstrip("\n")

    # permissionGrants: drop items scoped to a server-specific agent UUID.
    m = re.search(r"^    permissionGrants:\n((?:      .*\n?)+)", body + "\n", flags=re.M)
    if m:
        kept = [it for it in split_blocks(m.group(1).rstrip("\n").split("\n"), 6)
                if not any("subtreeRootAgentId" in x for x in it)]
        repl = "    permissionGrants:\n" + "".join("\n".join(it) + "\n" for it in kept)
        body = (body + "\n").replace(m.group(0), repl, 1).rstrip("\n")
    return body.split("\n")


def clean_yaml(text: str) -> str:
    lines = text.rstrip("\n").split("\n")
    head, agents, cur = [], [], None
    seen_agents = False
    for ln in lines:
        if ln == "agents:":
            seen_agents = True
            head.append(ln)
            continue
        if not seen_agents:
            head.append(ln)
        elif re.match(r"^  [A-Za-z0-9_.-]+:$", ln):
            cur = [ln]
            agents.append(cur)
        elif cur is not None:
            cur.append(ln)
        else:
            head.append(ln)
    out = head[:]
    for blk in agents:
        out.extend(clean_agent_block(blk))
    result = "\n".join(out) + "\n"
    result = re.sub(r'^\s*logoPath: "images/company-logo.png"\n', "", result, flags=re.M)
    for old in OLD_NAMES:
        result = result.replace(old, COMPANY_NAME)
    return result.replace(OLD_SLUG, COMPANY_SLUG) if OLD_SLUG else result


def main(src: Path, dst: Path):
    if not (src / "COMPANY.md").is_file():
        sys.exit("source does not look like a company export")
    global OLD_NAMES, OLD_SLUG
    unexpected = sorted(entry.name for entry in src.iterdir() if entry.name not in EXPORT_ENTRIES)
    if unexpected:
        sys.exit("Expected a configuration-only export. Unexpected entries: " + ", ".join(unexpected))
    if any(entry.is_symlink() for entry in src.rglob("*")):
        sys.exit("The export contains symbolic links. Use the files produced by company export.")
    manifest = src / ".paperclip.yaml"
    if not manifest.is_file():
        sys.exit("The export is missing .paperclip.yaml.")
    metadata = manifest.read_text()
    sidebar = SIDEBAR_SECTION.search(metadata)
    if WORK_SECTION.search(metadata) or (sidebar and SIDEBAR_PROJECTS.search(sidebar.group(1))):
        sys.exit("The export contains work data. Re-export with --include company,agents,skills.")
    head = (src / "COMPANY.md").read_text()
    name = re.search(r'^name:\s*"?(.+?)"?\s*$', head, re.M).group(1)
    OLD_SLUG = re.search(r'^slug:\s*"?(.+?)"?\s*$', head, re.M).group(1)
    OLD_NAMES = (name + ".", name)  # the export doubles a trailing period in some places
    if dst.exists():
        shutil.rmtree(dst)
    shutil.copytree(src, dst)
    # Bundled skills ship with the app itself; importing them from a package fails
    # ("unpinned external source") and leaves an empty duplicate company.
    shutil.rmtree(dst / "skills", ignore_errors=True)
    logo = dst / "images" / "company-logo.png"
    if logo.exists():
        logo.unlink()  # owner's branding
    for p in dst.rglob("*"):
        if p.is_file() and p.suffix.lower() in {".md"}:
            p.write_text(clean_markdown(p.read_text()))
    y = dst / ".paperclip.yaml"
    y.write_text(clean_yaml(y.read_text()))
    # final guard: nothing personal may remain anywhere
    bad = [str(p) for p in dst.rglob("*")
           if p.is_file() and p.suffix.lower() in {".md", ".yaml", ".yml", ".json"}
           and PERSONAL.search(p.read_text())]
    if bad:
        sys.exit("personal references remain in: " + ", ".join(bad[:10]))
    print("ok:", sum(1 for _ in dst.rglob("*") if _.is_file()), "files ->", dst)


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    main(Path(sys.argv[1]), Path(sys.argv[2]))
