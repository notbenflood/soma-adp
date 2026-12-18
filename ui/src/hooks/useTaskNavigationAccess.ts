import { useQuery } from "@tanstack/react-query";
import { accessApi } from "@/api/access";
import { useAccountIdentity } from "@/api/companies-query";
import { queryKeys } from "@/lib/queryKeys";

export function useTaskNavigationAccess(companyId: string | null, enabled = true) {
  const { settled } = useAccountIdentity();
  const { data } = useQuery({
    queryKey: queryKeys.access.currentBoardAccess,
    queryFn: () => accessApi.getCurrentBoardAccess(),
    enabled: enabled && settled && !!companyId,
    retry: false,
  });
  return !!companyId && !!data?.companyIds?.includes(companyId);
}
