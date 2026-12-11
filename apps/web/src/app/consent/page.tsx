import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import { ShieldCheck } from "lucide-react";
import { headers } from "next/headers";
import Link from "next/link";

import { auth } from "@/services";

import ConsentActions from "./consent-actions";

const scopeLabels: Record<string, string> = {
  "family:board": "Read family conversations, publish posts, and reply to threads",
  openid: "Identify your account",
  profile: "Read your basic account profile",
  email: "Read your account email address",
  offline_access: "Stay connected when you are away",
};

function destinationLabel(uri: string) {
  try {
    const url = new URL(uri);
    return url.host || uri;
  } catch {
    return uri;
  }
}

function InvalidRequest() {
  return (
    <main className="fb-auth-page">
      <div className="fb-auth-card fb-consent">
        <div className="fb-auth-mark">
          <ShieldCheck size={26} />
        </div>
        <h1>Connection request unavailable</h1>
        <p>
          The authorization request has expired, is invalid, or you are no longer signed in. Restart
          the connector setup in the app that requested access.
        </p>
        <Link href="/dashboard" className="fb-home-cta">
          Return to the board
        </Link>
      </div>
    </main>
  );
}

export default async function ConsentPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = new URLSearchParams();
  for (const [key, values] of Object.entries(await searchParams)) {
    for (const value of typeof values === "string" ? [values] : (values ?? [])) {
      params.append(key, value);
    }
  }

  // Only the provider-signed parameters are authoritative. Verify them using
  // the current OAuth provider secret on the server, never in client code.
  const signed = new Set(["sig", "ba_param", ...params.getAll("ba_param")]);
  const query = new URLSearchParams(Array.from(params).filter(([key]) => signed.has(key)));
  const clientId = query.get("client_id");
  const redirectUri = query.get("redirect_uri");
  if (!clientId || !redirectUri) return <InvalidRequest />;
  const { secret } = await auth.$context;
  if (!(await verifyOAuthQueryParams(query.toString(), secret))) {
    return <InvalidRequest />;
  }
  const requestHeaders = await headers();
  const session = await auth.api.getSession({ headers: requestHeaders });
  if (!session?.user) return <InvalidRequest />;

  const client = await auth.api
    .getOAuthClientPublic({
      query: { client_id: clientId },
      headers: requestHeaders,
    })
    .catch(() => null);
  if (!client) return <InvalidRequest />;
  const scopes = (query.get("scope") ?? "").split(/\s+/).filter(Boolean);
  const clientLabel =
    typeof client.client_name === "string" && client.client_name.trim()
      ? client.client_name
      : "An external app";
  const clientHost = clientId.startsWith("https://") ? destinationLabel(clientId) : null;

  return (
    <main className="fb-auth-page">
      <div className="fb-auth-card fb-consent">
        <div className="fb-auth-mark">
          <ShieldCheck size={26} />
        </div>
        <h1>Connect to Family Board</h1>
        <p>Review this app's request before giving it access to your family's shared board.</p>
        <div className="fb-consent-client">
          <strong>{clientLabel}</strong>
          <p>App-provided name · not independently verified</p>
          {clientHost && <p>Client origin: {clientHost}</p>}
          <p>Returns to: {destinationLabel(redirectUri)}</p>
          <p>Signed in as {session.user.name}</p>
        </div>
        <strong className="text-sm">Requested access</strong>
        <ul className="fb-consent-scopes">
          {scopes.map((scope) => (
            <li key={scope}>
              <ShieldCheck size={16} />
              <span>{Object.hasOwn(scopeLabels, scope) ? scopeLabels[scope] : scope}</span>
            </li>
          ))}
          {scopes.length === 0 && <li>No explicit scopes listed.</li>}
        </ul>
        <p>
          Only approve this connection if you recognize the destination and want the assistant to
          access family conversations. Activity can be visible to other members.
        </p>
        <ConsentActions />
      </div>
    </main>
  );
}
