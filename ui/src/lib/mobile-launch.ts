export const NEW_TASK_PATH = "/new-thread";

export function newTaskDraftKey(userId: string | null | undefined, companyId: string, draftId = "default"): string {
  return `paperclip:issue-draft:${userId ?? "local"}:${companyId}:${draftId}`;
}

export function isNewTaskRoute(pathname: string): boolean {
  const segments = pathname.split("/").filter(Boolean);
  return segments.length <= 2 && segments.at(-1)?.toLowerCase() === NEW_TASK_PATH.slice(1);
}

export const MOBILE_SIDEBAR_PARAM = "sidebar";

export function shouldStartNewThread(pathname: string, width: number): boolean {
  return pathname === "/" && width < 768;
}
