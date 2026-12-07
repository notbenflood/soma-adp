import type { Approval, ApprovalComment, Issue } from "@paperclipai/shared";
import { api } from "./client";

export const approvalsApi = {
  listTaskRequests: (companyId: string) =>
    api.get<Array<{ id: string; issueId: string; issueIdentifier: string | null; issueTitle: string }>>(
      `/companies/${companyId}/approvals/task-requests`,
    ),
  list: (companyId: string, status?: string) =>
    api.get<Approval[]>(
      `/companies/${companyId}/approvals${status ? `?status=${encodeURIComponent(status)}` : ""}`,
    ),
  get: (id: string) => api.get<Approval>(`/approvals/${id}`),
  listComments: (id: string) => api.get<ApprovalComment[]>(`/approvals/${id}/comments`),
  listIssues: (id: string) => api.get<Issue[]>(`/approvals/${id}/issues`),
};
