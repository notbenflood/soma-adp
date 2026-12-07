export const MOBILE_NEW_THREAD_PATH = "/new-thread";
export const MOBILE_SIDEBAR_PARAM = "sidebar";

export function shouldStartNewThread(pathname: string, width: number): boolean {
  return pathname === "/" && width < 768;
}
