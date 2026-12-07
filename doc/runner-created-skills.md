# Author and import skills

Write `SKILL.md` and supporting files in a visible domain directory in the configured skills root. Open **Skills → Actions → Import from path or URL** and enter the local path to `SKILL.md`. Use the same skill key when moving an existing source so Import updates the registration in place. A reimport keeps the existing ID, slug and pinned versions. A change to the imported files creates a new current version for future edits. Check existing assignments before retiring an old source.

The old managed creation, fork, and rename endpoints return HTTP 410 and direct callers to Import. The Runner and public MCP omit managed creation. Existing task-feed receipts, skills, forks, and stored versions remain readable. The Runner's `update_skill` can update an existing editable source using its expected version. Paperclip keeps generated catalog, version, and runtime copies in instance data.

To keep the installed skills from a connected repository without further automatic updates, pause automatic updates in the source settings. Editable copies on disconnect are retired.
