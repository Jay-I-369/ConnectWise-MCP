# FDS PSA Assistant

Vercel-ready **read-only operator pilot**, not a production Copilot/Claude deployment.

## Included
- Static status page and authenticated `/api/mcp` endpoint.
- One tool: `get_ticket_context` (ticket plus chronological ticket/time-entry notes).
- North America hosted PSA endpoint; credentials supplied only through environment variables.
- Accepts any positive ticket ID across companies the configured PSA account can access.
- Maximum 300 notes per call; `truncated` explicitly reports potentially incomplete history.
- No dependencies, AI API usage, ticket writes, emails, or saved ticket history.

## Deploy to Vercel
1. Import this repository as a new project. Choose **Other** framework, Node 24, no build command, and `public` output directory.
2. Add the environment variables described in `.env.example` in project settings. Use Vercel's sensitive-value controls where available. Never commit actual credentials.
3. Generate a unique random `MCP_PILOT_TOKEN` (32+ characters); do not use a PSA key as the token.
4. Deploy. Missing configuration intentionally blocks API access.
5. Keep previews free of production PSA credentials. Do not use real client records until hosting and data handling are approved.

The web page is not a login screen or ticket dashboard. Vercel deployment protection is additional to the API authentication and can block external MCP clients; do not disable it indiscriminately.

## Operator smoke test
Send POST `/api/mcp` with `Authorization: Bearer <pilot token>` and `Content-Type: application/json`. Keep the token out of shell history.

Initialize:
```json
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"operator-test","version":"1"}}}
```
Then send notification `notifications/initialized`, list with `tools/list`, and call:
```json
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"get_ticket_context","arguments":{"ticketId":797701}}}
```
Use an authorized test ticket. No real ticket contents or credentials are included in the repo.

## Local checks
`npm test` and `npm run check`. Deploy/local HTTP and live PSA checks remain separate.

## Before company rollout
- Replace temporary bearer auth with an MCP-compatible OAuth flow and Entra technician identity; validate issuer, audience, expiry and per-user company/board permissions on every call.
- Anyone holding the pilot token can read any ticket and its internal notes that the configured PSA account can access. Operator pilot only.
- Test client protocol compatibility. This minimal stateless JSON transport advertises MCP 2025-03-26; it is not a claim of complete modern MCP/OAuth compliance.
- Add durable audit storage, rate limiting and monitoring without logging note text or secrets.
- Add bounded pagination continuation, historical search and permission-filtered indexing.
- Configure Copilot Studio agent and Claude connector only after authentication and permissions are validated.
- Add writes later as separate explicitly authorized tools, with idempotency, notification controls and read-back verification.
- Long imports/reconciliation require durable resumable jobs; never depend on function memory or local filesystem persistence.

## Live verification already performed manually
Operator's local PowerShell authenticated to hosted PSA and retrieved ticket details and five combined notes. This deployed code has not yet been tested with real credentials.

## Reporting pilot

The existing ticket context tool is joined by three read-only tools:

| Tool | Inputs and output |
| --- | --- |
| `search_tickets` | UTC start and exclusive end dates, optional company/board/status IDs. Lists tickets by ID with explicit page continuation. |
| `list_ticket_time_entries` | Ticket ID and optional page. Returns structured entries and page-level actual hours by billing option. |
| `get_opportunity_forecast` | Opportunity ID and optional page. Returns the opportunity and forecast records. Supply expected company/contact/site IDs and a catalog item ID with quantity for an evidence-based comparison. |

Follow `nextPage` until null and deduplicate by source ID when compiling a report. Records can change between pages. A partial forecast cannot establish a product match, and page hour totals do not establish invoice or agreement reconciliation. Expected storefront values must be supplied independently from the storefront order. The server does not ingest Adaptive Catalog orders.

For the Kyle demo, inspect Opportunity 2104 against storefront order 1342907558. Expected quantity is 5. Confirm the ConnectWise catalog item ID for SF-TN880-BPROG-2284 before using it as an expected value. The opportunity and forecast endpoints and API member permissions require live tenant verification before rollout. Use an approved test deployment and its own token for the expanded data surface.

### Assigned tickets and the FDS member directory

`list_members` returns a page of active PSA members with the numeric ID,
member identifier, name fields, and office email. Follow `nextPage` to completion.

`list_my_tickets` resolves the signed-in caller's email against the PSA office
email and searches ticket resources for that member. It accepts an optional
company and status scope (`all`, `open`, or `closed`). The customer shorthand
Remnant resolves to Remnant Management, Inc. Follow `nextPage` even when a
page returns no exact resource matches.

In Copilot Studio, bind the caller email from the authenticated user's email
system variable in the topic or action that calls the tool. Treat this as a
personalization input on the shared connection. If the member is missing or
ambiguous, surface that result. Never substitute a guessed email or rerun the
request without the selected filters. Verify the published agent with two
different users against their ConnectWise assignment lists.
