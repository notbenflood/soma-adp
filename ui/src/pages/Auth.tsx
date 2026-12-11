import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Pause, Play } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearchParams } from "@/lib/router";
import { authApi } from "../api/auth";
import { healthApi } from "../api/health";
import { CloudSignIn } from "@/components/CloudSignIn";
import { clearCloudSignInAttempt } from "@/lib/cloud-sign-in";
import { tenantSignInReturnPath } from "@/lib/cloudLinks";
import { queryKeys } from "../lib/queryKeys";
import { getRememberedInvitePath } from "../lib/invite-memory";
import { Button } from "@/components/ui/button";
import { usePrefersReducedMotion } from "@/hooks/usePrefersReducedMotion";
import heroVideo from "@/assets/varro-hero.webm";
import heroPoster from "@/assets/varro-hero.webp";
import { PaperclipLoading } from "@/components/AnimatedPaperclipIcon";
import { ThemeToggle } from "@/components/ThemeToggle";
import { PRODUCT_NAME } from "@/lib/product-name";

type AuthMode = "sign_in" | "sign_up";

function LocalAuthFrame({ children, loading = false }: { children: ReactNode; loading?: boolean }) {
  const reducedMotion = usePrefersReducedMotion();
  const [motionPaused, setMotionPaused] = useState(false);
  return (
    <div className="soma-auth-screen fixed inset-0 isolate overflow-y-auto bg-background text-foreground">
      <div className="soma-auth-art pointer-events-none fixed inset-0" aria-hidden="true">
        {reducedMotion || motionPaused ? (
          <img src={heroPoster} alt="" className="size-full object-contain" />
        ) : (
          <video
            src={heroVideo}
            poster={heroPoster}
            autoPlay
            loop
            muted
            playsInline
            className="size-full object-contain"
          />
        )}
      </div>
      {!loading && (
        <div className="absolute end-4 top-4 z-10 flex gap-1 rounded-lg border border-border bg-sidebar p-1">
          {!reducedMotion && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="text-muted-foreground hover:text-foreground"
              aria-label={motionPaused ? "Play background motion" : "Pause background motion"}
              onClick={() => setMotionPaused((paused) => !paused)}
            >
              {motionPaused ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}
            </Button>
          )}
          <ThemeToggle />
        </div>
      )}
      <main className="relative mx-auto flex min-h-full max-w-lg items-center px-4 pb-8 pt-20 sm:px-8">
        <div className="w-full rounded-xl border border-border bg-sidebar p-6 shadow-lg sm:p-8">
          {children}
        </div>
      </main>
    </div>
  );
}


export function AuthPage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [mode, setMode] = useState<AuthMode>("sign_in");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const errorId = "auth-error";

  const nextPath = useMemo(
    () => tenantSignInReturnPath(searchParams.get("next") || getRememberedInvitePath() || "/"),
    [searchParams],
  );
  const healthQuery = useQuery({
    queryKey: queryKeys.health,
    queryFn: () => healthApi.get(),
    retry: false,
  });
  const { data: session, isLoading: isSessionLoading, error: sessionError } = useQuery({
    queryKey: queryKeys.auth.session,
    queryFn: () => authApi.getSession(),
    retry: false,
  });

  useEffect(() => {
    if (session) {
      clearCloudSignInAttempt();
      navigate(nextPath, { replace: true });
    }
  }, [session, navigate, nextPath]);

  const mutation = useMutation({
    mutationFn: async () => {
      if (mode === "sign_in") {
        await authApi.signInEmail({ email: email.trim(), password });
        return;
      }
      await authApi.signUpEmail({
        name: name.trim(),
        email: email.trim(),
        password,
      });
    },
    onSuccess: async () => {
      setError(null);
      await queryClient.invalidateQueries({ queryKey: queryKeys.auth.session });
      await queryClient.invalidateQueries({ queryKey: queryKeys.health });
      // Reset rather than invalidate: the `["companies"]` entry is shared app-wide and
      // is not account-scoped, so invalidating leaves the previous account's list
      // readable (and any fetch for that session in flight) until the refetch lands.
      // Sign-in can change accounts, so drop the list outright.
      await queryClient.resetQueries({ queryKey: queryKeys.companies.all });
      navigate(nextPath, { replace: true });
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : "Authentication failed");
    },
  });

  const canSubmit =
    email.trim().length > 0 &&
    password.trim().length > 0 &&
    (mode === "sign_in" || (name.trim().length > 0 && password.trim().length >= 8));

  if (healthQuery.isLoading || isSessionLoading || session) {
    return (
      <LocalAuthFrame loading>
        <PaperclipLoading className="min-h-0" />
      </LocalAuthFrame>
    );
  }

  // A health/session failure must not be mistaken for a self-hosted instance.
  if (healthQuery.error || sessionError) {
    return <LocalAuthFrame><p role="alert" className="text-sm text-destructive">Unable to check sign-in. Refresh and try again.</p></LocalAuthFrame>;
  }

  if (healthQuery.data?.cloud) {
    return <CloudSignIn cloud={healthQuery.data.cloud} returnTo={nextPath} />;
  }

  return (
    <LocalAuthFrame>
      {mode === "sign_in" ? (
        <header className="mb-4 font-varro-wordmark">
          <h1 className="text-4xl leading-none font-extrabold tracking-tight">SOMA</h1>
          <p className="mt-1 text-sm font-semibold text-muted-foreground">by Varro Solutions Inc.</p>
        </header>
      ) : (
        <h1 className="text-xl font-semibold">Create your {PRODUCT_NAME} account</h1>
      )}
      <p className="mt-1 text-sm text-muted-foreground">
        {mode === "sign_in"
          ? "Use your email and password to access this instance."
          : "Create an account for this instance. Email confirmation is not required in v1."}
      </p>

      <form
        className="mt-6 space-y-4"
        method="post"
        action={mode === "sign_up" ? "/api/auth/sign-up/email" : "/api/auth/sign-in/email"}
        onSubmit={(event) => {
          event.preventDefault();
          if (mutation.isPending) return;
          if (!canSubmit) {
            setError("Please fill in all required fields.");
            return;
          }
          mutation.mutate();
        }}
      >
        {mode === "sign_up" && (
          <div>
            <label htmlFor="name" className="text-xs text-muted-foreground mb-1 block">Name</label>
            <input
              id="name"
              name="name"
              className="w-full rounded-md border border-border bg-transparent px-3 py-2 text-sm outline-none focus:ring-1 focus:ring-ring placeholder:text-muted-foreground/50"
              value={name}
              onChange={(event) => setName(event.target.value)}
              autoComplete="name"
              required
              aria-required="true"
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? errorId : undefined}
              autoFocus
            />
          </div>
        )}
        <div>
          <label htmlFor="email" className="text-xs text-muted-foreground mb-1 block">Email</label>
          <input
            id="email"
            name="email"
            className="w-full rounded-md border border-border bg-transparent px-3 py-2 text-sm outline-none focus:ring-1 focus:ring-ring placeholder:text-muted-foreground/50"
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            autoComplete="username"
            required
            aria-required="true"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            autoFocus={mode === "sign_in"}
          />
        </div>
        <div>
          <label htmlFor="password" className="text-xs text-muted-foreground mb-1 block">Password</label>
          <input
            id="password"
            name="password"
            className="w-full rounded-md border border-border bg-transparent px-3 py-2 text-sm outline-none focus:ring-1 focus:ring-ring placeholder:text-muted-foreground/50"
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete={mode === "sign_in" ? "current-password" : "new-password"}
            required
            aria-required="true"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
          />
        </div>
        {error && (
          <p id={errorId} role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
        <Button
          type="submit"
          disabled={mutation.isPending}
          aria-disabled={!canSubmit || mutation.isPending}
          className={`w-full ${!canSubmit && !mutation.isPending ? "opacity-50" : ""}`}
        >
          {mutation.isPending
            ? "Working…"
            : mode === "sign_in"
              ? "Sign In"
              : "Create Account"}
        </Button>
      </form>

      <div className="mt-5 text-sm text-muted-foreground">
        {mode === "sign_in" ? "Need an account?" : "Already have an account?"}{" "}
        <button
          type="button"
          className="font-medium text-foreground underline underline-offset-2"
          onClick={() => {
            setError(null);
            setMode(mode === "sign_in" ? "sign_up" : "sign_in");
          }}
        >
          {mode === "sign_in" ? "Create one" : "Sign in"}
        </button>
      </div>
    </LocalAuthFrame>
  );
}
