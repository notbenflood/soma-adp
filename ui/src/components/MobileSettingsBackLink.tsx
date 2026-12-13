import { ChevronLeft } from "lucide-react";
import { Link, useLocation, useNavigate } from "@/lib/router";
import { Button } from "./ui/button";

export function MobileSettingsBackLink({ to, parent }: {
  to: string;
  parent: "sidebar" | "settings";
}) {
  const location = useLocation();
  const navigate = useNavigate();

  return (
    <Button asChild variant="ghost" size="icon" className="size-11 shrink-0">
      <Link to={to} replace disableIssueQuicklook aria-label={`Back to ${parent}`} onClick={(event) => {
        if (location.state?.mobileSettingsParent !== parent
          || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        navigate(-1);
      }}>
        <ChevronLeft className="size-5" aria-hidden="true" />
      </Link>
    </Button>
  );
}
