"use client";

import { Button } from "@family-board/ui/components/button";
import { useState } from "react";

import { authClient } from "@/lib/auth-client";

export default function ConsentActions() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  async function respond(accept: boolean) {
    if (pending) return;
    setPending(true);
    setError(undefined);
    try {
      // oauthProviderClient automatically attaches the signed OAuth query and
      // the Better Auth redirect plugin follows its verified continuation URL.
      const result = await authClient.oauth2.consent({ accept });
      if (result.error) {
        setError(result.error.message || "Unable to complete authorization.");
        setPending(false);
      }
    } catch {
      setError("Unable to connect. Please restart setup or try again.");
      setPending(false);
    }
  }
  return (
    <>
      {error && (
        <p className="fb-post-error" role="alert">
          {error}
        </p>
      )}
      <div className="fb-consent-actions">
        <Button variant="outline" disabled={pending} type="button" onClick={() => respond(false)}>
          Deny
        </Button>
        <Button
          className="fb-primary"
          disabled={pending}
          type="button"
          onClick={() => respond(true)}
        >
          {pending ? "Connecting…" : "Allow access"}
        </Button>
      </div>
    </>
  );
}
