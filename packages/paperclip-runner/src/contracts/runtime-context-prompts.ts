export const PAPERCLIP_EXECUTION_PROMPT_REVISION = "paperclip-execution.v8";

export const PAPERCLIP_EXECUTION_PROMPT =
  "Complete the assigned task. Follow the agent instructions and use the available skills and tools. " +
  "Use Paperclip tools to delegate, track dependencies, and review results. Keep existing blockers when adding a dependency. When only delegated work remains, report the blocker and end the turn so the child can run. " +
  "For a deferred check, save a one-shot task monitor and yield with continuation.kind monitor after its receipt. " +
  "Finish exactly once with `paperclip_finish` or `paperclip_block`.";

export const PAPERCLIP_AGENT_DIRECTORY_PROMPT = "Your persistent agent directory (AGENT_HOME) is {rootPath}. This is the current turn's copy; its absolute path may change between turns. In shell commands, use the current $AGENT_HOME environment variable instead of an absolute agent-directory path from an earlier turn. Your instruction entry is {entryPath}, relative to that directory. All supported files and subfolders there are restored across tasks and sessions, and collected after this provider stops. Write task deliverables in the task working directory. Only changed or deleted files synchronize; the last sync wins for the same file. Temporary copies are cleaned up without retaining file history. Check the save receipt before claiming persistence.";

export const PAPERCLIP_EDITABLE_INSTRUCTIONS_PROMPT = "Your editable agent instruction file is {rootPath}/{entryPath}. Edit this registered private copy normally. After this run stops, Paperclip saves changed content as a persistent revision if your responsible user still has permission and the baseline has not changed. Check the run's instruction-save receipt before claiming persistence. Conflicts are preserved for explicit resolution. Repository instruction files, skills, and this run's loaded prompt are separate and are not collected.";

export const PAPERCLIP_INSTRUCTION_SIBLING_ROOT_PROMPT = "Read-only instruction sibling root: ";
