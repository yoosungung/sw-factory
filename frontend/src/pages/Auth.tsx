import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ApiError, client, type User } from "../api";
import { APP_NAME, BrandMark } from "../lib/brand";

function authErrorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.message === "domain_not_allowed") {
      return "This email domain is not allowed. Ask a Space owner to add your domain.";
    }
    if (err.message === "email_unverified") {
      return "Verify your email before logging in. Check your inbox for the link.";
    }
    if (err.message === "email_taken") return "That email is already registered.";
    if (err.message === "invalid_credentials") return "Invalid email or password.";
    if (err.message === "invalid_token") {
      return "This link is invalid or expired. Request a new one.";
    }
    if (err.message === "email_binding_unavailable") {
      return "Email sending is unavailable. Try again later.";
    }
  }
  return err instanceof Error ? err.message : "error";
}

export function AuthForm({
  mode,
  onDone,
}: {
  mode: "login" | "register";
  onDone: (u: User) => void;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [pendingEmail, setPendingEmail] = useState<string | null>(null);
  const [resent, setResent] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setResent(false);
    try {
      if (mode === "login") {
        const res = await client.login({ email, password });
        onDone(res.user);
        return;
      }
      const res = await client.register({ email, password, name });
      if (res.pending_verification) {
        setPendingEmail(email.trim().toLowerCase());
        return;
      }
      onDone(res.user);
    } catch (err) {
      setError(authErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (mode === "register" && pendingEmail) {
    return (
      <div className="auth-page">
        <div className="auth-card">
          <div className="auth-logo">
            <BrandMark size={40} />
          </div>
          <h1>Check your email</h1>
          <p>
            We sent a verification link to <strong>{pendingEmail}</strong>. Open it to finish
            signing up.
          </p>
          {error && <p className="error">{error}</p>}
          {resent && <p className="ok">Verification email resent.</p>}
          <button
            className="btn-primary wide"
            type="button"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              setError("");
              void client
                .resendVerification({ email: pendingEmail })
                .then(() => setResent(true))
                .catch((err) => setError(authErrorMessage(err)))
                .finally(() => setBusy(false));
            }}
          >
            Resend email
          </button>
          <p className="auth-footer">
            <Link to="/login">Back to log in</Link>
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="auth-page">
      <form className="auth-card" onSubmit={submit}>
        <div className="auth-logo">
          <BrandMark size={40} />
        </div>
        <h1>{mode === "login" ? `Log in to ${APP_NAME}` : `Sign up for ${APP_NAME}`}</h1>
        {mode === "register" && (
          <label>
            Full name
            <input value={name} onChange={(e) => setName(e.target.value)} required />
          </label>
        )}
        <label>
          Email
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </label>
        <label>
          Password
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            minLength={8}
            required
          />
        </label>
        {error && <p className="error">{error}</p>}
        <button className="btn-primary wide" disabled={busy}>
          {mode === "login" ? "Continue" : "Sign up"}
        </button>
        <p className="auth-footer">
          {mode === "login" ? (
            <>
              <Link to="/forgot-password">Forgot password?</Link>
              <br />
              New? <Link to="/register">Create an account</Link>
            </>
          ) : (
            <>
              Already have an account? <Link to="/login">Log in</Link>
            </>
          )}
        </p>
      </form>
    </div>
  );
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await client.forgotPassword({ email });
      setSent(true);
    } catch (err) {
      setError(authErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-page">
      <form className="auth-card" onSubmit={submit}>
        <div className="auth-logo">
          <BrandMark size={40} />
        </div>
        <h1>Reset password</h1>
        {sent ? (
          <p>
            If an account exists for <strong>{email.trim().toLowerCase()}</strong>, we sent a reset
            link. Check your inbox.
          </p>
        ) : (
          <>
            <p>Enter your email and we will send a password reset link.</p>
            <label>
              Email
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </label>
            {error && <p className="error">{error}</p>}
            <button className="btn-primary wide" disabled={busy}>
              Send reset link
            </button>
          </>
        )}
        <p className="auth-footer">
          <Link to="/login">Back to log in</Link>
        </p>
      </form>
    </div>
  );
}

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const token = params.get("token")?.trim() ?? "";
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!token) {
      setError("Missing reset token.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await client.resetPassword({ token, new_password: password });
      setDone(true);
    } catch (err) {
      setError(authErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-page">
      <form className="auth-card" onSubmit={submit}>
        <div className="auth-logo">
          <BrandMark size={40} />
        </div>
        <h1>Choose a new password</h1>
        {done ? (
          <p>
            Password updated. You can <Link to="/login">log in</Link> now.
          </p>
        ) : (
          <>
            {!token && <p className="error">Missing reset token.</p>}
            <label>
              New password
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                minLength={8}
                required
                disabled={!token}
              />
            </label>
            {error && <p className="error">{error}</p>}
            <button className="btn-primary wide" disabled={busy || !token}>
              Update password
            </button>
          </>
        )}
        <p className="auth-footer">
          <Link to="/login">Back to log in</Link>
        </p>
      </form>
    </div>
  );
}

export function VerifyPage({ onDone }: { onDone: (u: User) => void }) {
  const [params] = useSearchParams();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);

  useEffect(() => {
    const token = params.get("token")?.trim() ?? "";
    if (!token) {
      setError("Missing verification token.");
      setBusy(false);
      return;
    }
    let cancelled = false;
    void client
      .verifyEmail({ token })
      .then((res) => {
        if (!cancelled) onDone(res.user);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(authErrorMessage(err));
          setBusy(false);
        }
      });
    return () => {
      cancelled = true;
    };
    // Intentionally once per token in the URL
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="auth-logo">
          <BrandMark size={40} />
        </div>
        <h1>Email verification</h1>
        {busy && !error && <p>Verifying…</p>}
        {error && (
          <>
            <p className="error">{error}</p>
            <p className="auth-footer">
              <Link to="/login">Back to log in</Link>
            </p>
          </>
        )}
      </div>
    </div>
  );
}
