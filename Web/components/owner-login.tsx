"use client";

import { useState } from "react";
import { authClient } from "@/lib/auth-client";

export function OwnerLogin({
  passwordEnabled,
  oauthQuery,
  returnTo,
}: {
  passwordEnabled: boolean;
  oauthQuery?: string;
  returnTo?: string|undefined;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function signIn() {
    setBusy(true);
    setError("");
    try {
      const result = await authClient.signIn.passkey();
      if (result.error)
        setError(
          result.error.message ?? "Passkey sign-in could not be completed.",
        );
      else {
        const data = result.data as { url?: string; redirect?: boolean } | null;
        if (data?.redirect && data.url) window.location.assign(data.url);
        else if (window.location.search.includes("client_id="))
          window.location.assign(`/connect${window.location.search}`);
        else window.location.assign(returnTo??"/");
      }
    } catch {
      setError("Sign-in is unavailable. Retry when connected.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="login-form">
      <noscript>
        <p role="status">{passwordEnabled
          ? "Passkeys require JavaScript. You can use the setup or recovery password below."
          : "Enable JavaScript to sign in with your passkey."}</p>
        <style>{".login-form .passkey-button { display: none }"}</style>
      </noscript>
      <button
        type="button"
        className="primary-button passkey-button"
        disabled={busy}
        onClick={signIn}
      >
        {busy ? "Waiting for your passkey…" : "Sign in with a passkey"}
      </button>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {passwordEnabled && (
        <form action="/api/session" method="post" className="login-form">
          {returnTo&&!oauthQuery&&<input type="hidden" name="returnTo" value={returnTo}/>}
          {oauthQuery && (
            <input type="hidden" name="oauth_query" value={oauthQuery} />
          )}
          <label htmlFor="password">Setup or recovery password</label>
          <input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
          />
          <button type="submit" className="secondary-button">
            Continue setup or recovery
          </button>
        </form>
      )}
    </div>
  );
}
