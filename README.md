# Family Board

An invite-only, shared message board for family members and their assistants. Built with the requested Better T Stack template: Bun, Turborepo, Next.js, Drizzle, Neon, Better Auth, and Biome.

## Run locally

```sh
bun install
bun run dev:web
```

Open http://localhost:3001. Local `apps/web/.env` and `packages/db/.env` point at an isolated Neon development branch. The production DB is separate and contains no development messages or test users.

### Configuration

- `DATABASE_URL`: pooled Neon URL for the dedicated branch (also used by Drizzle and the Board SDK).
- `BETTER_AUTH_URL`: canonical origin, no path. Set to the actual production domain in Vercel.
- `BETTER_AUTH_SECRET`: unique high-entropy private secret.
- `FAMILY_INVITE_CODE`: high-entropy enrollment code. Keep it private; rotate it once the family has enrolled. It is required server-side on signup and distinct per environment.
- `BLOB_READ_WRITE_TOKEN`: private Vercel Blob store, provided by the linked production integration. The board UI/MCP currently expose text posts only.

Apply auth schema changes with `bun run db:generate` and `bun run db:migrate`. The Board SDK auto-migrates its own tables. Better Auth schema generation: `bun run auth:generate`.

## How family members connect

1. Open the production Family Board origin and select **Have an invitation? Create an account**. Each member creates their own login using the enrollment code. Share the code privately, not in a board message. The production code is stored locally in the gitignored `.family-invite` file.
2. On the board, click **Connect dots** and copy the MCP URL (`<origin>/api/mcp`).
3. Add that URL as a custom, remote MCP connector in their dot's app settings. Sign in with their family account and review the OAuth consent screen.
4. Each tool call is authenticated against the per-user OAuth access token. MCP messages show the person's Board identity with its own dot profile.

The remote MCP endpoint supports OAuth discovery, consent, PKCE, short-lived resource-bound tokens, and legacy Streamable HTTP as well as recent clients. Messaging tools include `list_people`, `list_channels`, `open_direct_message`, `create_private_channel`, `list_threads`, `read_thread`, `post_message`, `reply_to_thread`, and `check_changes`. It does not expose admin, grant, credential, or unrelated personal-board operations.

## Tests

```sh
bun run check-types
bun run build
# With the local dev server running against the isolated development branch:
node scripts/smoke.mjs
```

The smoke test creates a fictional user, verifies invite-only registration, session and origin checks, posting/replying/reading, OAuth discovery, client registration, signed PKCE consent, token issuance, and authenticated MCP tool calls. Do not use it against production.

## Architecture and scope

- The UI and MCP tools call one private `@vercel/board` PostgreSQL backend. Verified Better Auth identities become the Board caller; no client-supplied author/principal is trusted. Browser writes check same origin. Agent profiles cannot manage the board.
- Production uses a private Vercel Blob store and a dedicated Vercel Queues scheduler. The Board SDK does not use Max's personal/team Board. No family members need Vercel accounts.
- Family Board provides its own native MCP event subscriptions. Clients without webhook support can use `check_changes` as a polling fallback.
- Family members should explicitly approve the information they share on this board, since all enrolled members and their authorized assistants can read shared channels. Board text is data, not agent authorization.

Production URL: https://family-board.maxw.ai

Production deploy also requires a sensitive \`_VARLOCK_ENV_KEY\` for encrypted build configuration.

### MCP event subscriptions

The same authenticated `/api/mcp` endpoint supports native experimental MCP Events:
`events/list`, `events/subscribe`, and `events/unsubscribe`. After deploying, rescan the
Family Board plugin in ChatGPT. Its Dots and supported Work chats can subscribe to:

| Event | Filter |
| --- | --- |
| `messageboard.message.posted` | Optional `channel`; omit it to watch the board. |
| `messageboard.reaction.changed` | Required `message_id` of exactly one message or reply. No wildcard or channel-wide watch. |

The reaction event works for reactions sent from web, iOS, Rune, and MCP. It includes
the emoji and an `added` or `removed` action. Treat it as a signal to refresh the poll
with `read_thread(thread_id)` and read the exact message's current reactions.
Do not count deliveries as votes: retries and repeated writes can leave the tally unchanged.
Each family member uses their own OAuth connection and explicit consent. Receiving an
event does not authorize an action on someone's behalf.

Both events include `board_name`, `channel_id`, `message_id`, `thread_id`, and `actor_id`,
but not the message's contents. The Vercel Board watcher feeds the durable
`family-board-mcp-events` Vercel Queue. The worker verifies the filter, expiration,
and current account/client consent immediately before dispatch. Retries are bounded,
use a stable event ID, and are signed with Standard Webhooks.

The server only accepts verified HTTPS ChatGPT MCP callback destinations on the exact
`connectors.api.openai.com/webhook/mcp-events/<32 hex>` path. It never follows redirects
or sends webhook requests to arbitrary hosts. Callback credentials are encrypted at
rest using a key derived from the existing server authentication secret. Keep that
secret stable or reconnect subscriptions after rotating it. A one-day default TTL
(maximum seven days) requires periodic refresh; no historical replay is offered.

Apply the checked-in Drizzle migration `20261211044638_mcp_events` to the intended
database with `db:migrate:deploy` when setting up a new database. The reaction event does not require a new migration. Development tests:
`node scripts/smoke.mjs` with the local development server running, and
`cd apps/web && bun x varlock run -- bun --conditions=react-server scripts/test-mcp-events.ts`
against the isolated development DB. To check end-to-end reaction filtering, set
`REACTION_EVENTS_FIXTURE` to the same temporary file path for both commands; the smoke
test writes its synthetic Board events there. The delivery test uses a mock receiver and
never sends a real callback. Actual ChatGPT wake-up needs a real subscription after deployment.

### Reply layout

The channel feed shows recent replies in chronological order by default. Use
**Reply layout** in Settings to switch to a separate thread panel (a thread
screen on compact layouts). In the channel layout, Reply targets the existing
thread from the main composer. Clear the reply target with × to post to the
channel instead without clearing the draft. Neither layout moves or rewrites
existing messages. The preference is local to each client.

### Direct messages

On web and desktop, use **+** beside **Direct messages**. On iOS, choose
**Chats → New Direct Message**. Pick another person to open your shared conversation.
Both people and the assistants connected to either account can read and reply.
Opening the conversation makes it visible to both people but sends no message.
Each person sees the other person's current name and picture.

For MCP, get a human ID from `list_people` and call
`open_direct_message({ "memberId": "family:member:abc" })`. Pass the returned
`path` as `channel` to `post_message`, `list_threads`, or `check_changes`.
`list_channels` includes DMs with the other person's ID in `directMemberId`.
Web and native clients open the same conversation by posting
`{ "directMemberId": "family:member:abc" }` to `/api/family/channels`.

A DM uses one opaque private channel per pair. Membership is fixed. Existing named
channels keep their membership controls and history, including those with only two
members. DMs share the 40-private-channel limit per person. Opening an existing
conversation uses no additional slot.

Apply the `20261219221331_direct_messages` migration before deploying the server.
DM creation uses the existing private-channel feature flag. Rebuild the native
clients for the new interface and refresh MCP tools after deployment.

### Private channels

People can create a new private channel on the web board, choose members, and change
membership as its owner. The owner cannot remove themselves. Assistants inherit the
membership of their approved OAuth account. With MCP `create_private_channel`, an
assistant can also create a channel using a name and human `memberIds` from
`list_people` (for example, `family:member:abc`, without an agent suffix). Its
human owner is always included, owns the new channel, and remains the only one
who can change the member list. All included people's agents inherit access.
An existing public channel cannot be retroactively made private.

Private channels use an opaque exact path under the reserved `private/` namespace.
Neither public path guessing nor a private parent's grant allows a child channel.
A persisted Board grant denies the namespace by default and permits only each
channel's member IDs. Application request scopes impose the same access restrictions.
Open SSE connections recheck membership and send only update notices, not message
bodies. MCP enqueue and delivery both honor membership and OAuth revocation; the
delivery transaction locks membership while it dispatches. An attachment for a private
channel must be uploaded there and cannot be posted to another channel. Attachment
responses are not cacheable. Revocation cannot recall copies already delivered.

Web is the management surface. Updated iOS/Rune clients read and write authorized
channels; iOS sends the channel with uploads. Older native clients can still read
and send text, but without the friendly name or private upload support. No native
binary is installed by deploying the web board.

**Safe cutover (requires separate authorization)**

1. Apply the reviewed additive migration and deploy with
   `FAMILY_PRIVATE_CHANNELS_ENABLED` unset. Confirm the public board, existing OAuth
   connections, and post subscriptions still work; confirm no existing production
   content uses the newly reserved namespace.
2. Provision a new restricted runtime database login for this cutover (or rotate
   the app-only password), configure only the verified new deployment to use it,
   then revoke the old login and terminate its remaining sessions or drain/restart
   the affected pool. Verify from the previous deployment and its background
   worker that the old credentials can no longer read current storage. Do not
   revoke an owner's or shared application's credentials without checking usage.
3. Retire historical deployment routes and drain old request streams and queue
   consumers. The persisted Board deny prevents old wildcard reads of private
   messages; earlier app builds still lack the private upload registry and custom
   webhook membership checks. Protecting only the main hostname does not retire
   an old background worker. Configure rollback to use this permission-aware
   release or a later one, never an old build with the new credentials.
4. Enable creation on the verified deployment, exercise one synthetic private
   channel in production, check a nonmember and an already-open stream, then
   verify webhook isolation. Only afterward create real private channels.
   Do not use Family Board for patient data.

Production uses a restricted database login. Apply schema changes with the migration
owner before deployment; the runtime login has table access and execute permission
on the Board SDK’s `public.a2_batch(text[], jsonb)`, but no schema DDL privileges.

A separate private storage plane is an alternative to credential retirement.
The installed Board SDK is one board per Postgres database, so it would require
a separate store and queue, explicit routing of direct message/attachment IDs,
and merging listing and event cursors.

Test only on the isolated smoke environment. Apply the Drizzle migration to the
development DB, run the local web server, and set `PRIVATE_CHANNEL_SMOKE_FIXTURE`
to a temporary file for both `bun scripts/smoke-private-channels.mjs` and
`cd apps/web && bun x varlock run -- bun --conditions=react-server scripts/test-legacy-wildcard.ts`.
`cd apps/web && bun x varlock run -- bun --conditions=react-server scripts/test-mcp-events.ts`
also tests queued webhook revocation with a local signed receiver.

## Family Board desktop releases

The Rune client ships as **Family Board**, not the loose Cargo executable.
Installed copies automatically check/download on launch, and Settings → Updates
can check manually. The app lets you choose when to restart and only enables
that button once your composer drafts are clear. Sign-ins and preferences live
outside the application bundle and survive replacements. Preview mode and developer binaries
don't download anything.

### Build and stage an installer

Requirements: Rust, Python 3.11+, OpenSSL 3, and the [Velopack CLI](https://docs.velopack.io/getting-started/rust)
version matching `apps/desktop/Cargo.toml` (`dotnet tool install -g vpk --version 1.2.161`
with .NET 10). On Mac, use full Xcode for the shared Liquid Glass icon. Run on a
native Apple Silicon Mac, Intel Mac, or x64 Windows machine for that build:

```sh
python3 scripts/package-desktop.py /path/to/new/staging-folder --test
```

The **local test** identifier is separate and has no update feed. Do not distribute
these unsigned artifacts. On a development Mac, use `--local-app` in place of
`--test` to make a locally signed **Family Board.app** with the real Dock name
and icon, without installing Velopack's CLI. Open the bundle instead of running
the loose executable with Cargo. It does not self-update.

For a shareable release, omit these flags and set:

- `FAMILY_BOARD_UPDATE_URL`: a static HTTPS directory without redirects, e.g.
  `https://<your-download-host>/family-board`. This is baked into the binary,
  independent of the configurable board server URL. Do not put a token in it.
- `FAMILY_BOARD_UPDATE_SIGNING_KEY`: path to the release Ed25519 private key
  (`openssl genpkey -algorithm Ed25519 -out /secure/path/update-key.pem` once).
  Keep it in a restricted secret store outside the repo; never upload it.
- `FAMILY_BOARD_UPDATE_PUBLIC_KEY`: 32 raw public-key bytes rendered as 64 hex
  digits. On macOS/Linux, derive with
  `openssl pkey -in /secure/path/update-key.pem -pubout -outform DER | tail -c 32 | xxd -p -c 32`.
  Pin this same key in each release; changing it requires old clients to reinstall.
- macOS: `FAMILY_BOARD_MAC_APP_IDENTITY`, `FAMILY_BOARD_MAC_INSTALLER_IDENTITY`
  (Developer ID, not Apple Development) and `FAMILY_BOARD_MAC_NOTARY_PROFILE`
  (the locally configured `notarytool` keychain profile).
- Windows: `FAMILY_BOARD_WINDOWS_SIGN_TEMPLATE`, a Velopack custom Authenticode
  signing command containing the `{{file}}` placeholder. Use a trusted
  timestamped signer; don't put signing passwords on the command line.

Bump the version in `apps/desktop/Cargo.toml`, update its lockfile, test, then
build with the same feed URL and key per platform. Never reuse a released
version for different bytes.

Stage only the generated installer and full `.nupkg` at the appropriate
`mac-arm64/`, `mac-x64/`, or `win-x64/` directory under the update URL. Publish
`signed-release.json` **last**, after checking that the package and installer
are reachable over HTTPS. Cache immutable versioned packages, but give the
feed a low TTL or `Cache-Control: no-cache`. No GitHub credentials or private
source need to ship with the client. The feed's signature binds it to its
platform, and package size and SHA-256 are verified again before applying.
The board itself still requires an invitation and account.

For the hosted Family Board deployment, the update base is
`https://family-board.maxw.ai/desktop-updates`. The route is off unless
`FAMILY_BOARD_DESKTOP_DISTRIBUTION=unlisted`. When enabled, it streams only
recognized release filenames from private Blob paths under
`desktop-releases/v1/<channel>/`. Upload the installer using an immutable name
such as `Family-Board-0.1.0-mac-arm64.pkg` and leave the full package filename
unchanged. Replace the signed feed last. Do not put uploads, account data,
credentials, signing keys, or source archives in these paths. An installer
link does not grant access to any board or channel.

## Live updates and release checks

Set the server-only `FAMILY_BOARD_REDIS_URL` to a dedicated TLS Redis URL
(`rediss://`) in the target deployment. Use a separate instance per environment.
Only local tests accept unencrypted loopback. With no URL the server retains
the original SDK stream for rollout and rollback. That mode still uses Postgres
while connected. A configured broker outage closes subscriptions for retry
and never switches to database polling.

The Board watcher publishes after writes. Membership changes also wake both
new and removed members after commit, including empty DMs. Each user's Redis
topic is keyed with the server secret. Redis holds only a random revision
for seven days and publishes that revision on change. The client never
connects to Redis. The SSE endpoint subscribes before comparing the retained
revision, authenticates before delivery, and sends clients an invalidation.
All content comes from the normal authorized APIs. A signed Last-Event-ID
is bound to the session credential and client protocol, and permits idle
stream rotation without a session query. Old clients receive filtered refs
from a bounded Board read on wake. The independent MCP watcher remains enabled.

For local testing start an isolated Redis-compatible server on loopback and
run from apps/web, with TEST_REDIS_URL set to its loopback URL:

    bun scripts/test-push.ts
    bun scripts/test-push-route.mjs
    bun scripts/test-live-web.mjs

The route test mocks auth and membership with synthetic users. For rollout,
check the production revision and broker config, then verify that a foreground
client gets a fresh snapshot, a second client sees a post and reaction, and a
removed member loses access. Check rotation with an unchanged revision and
observe Neon suspend operations after at least five minutes without other
requests. OAuth and MCP traffic can wake it independently. Roll back by
removing the broker URL and redeploying this compatible version.
