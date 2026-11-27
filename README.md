# FDS PSA Assistant

Vercel-ready **read-only operator pilot**, not a production Copilot/Claude deployment.

## Included
- Static status page and authenticated `/api/mcp` endpoint.
- One tool: `get_ticket_context` (ticket plus chronological ticket/time-entry notes).
- North America hosted PSA endpoint; credentials supplied only through environment variables.
- Required PSA company-ID allowlist. Defaults fail closed.
- Maximum 300 notes per call; `truncated` explicitly reports potentially incomplete history.
- No dependencies, AI API usage, ticket writes, emails, or saved ticket history.

## Deploy to Vercel
1. Import this repository as a new project. Choose **Other** framework, Node 24, no build command, and `public` output directory.
2. Add the environment variables described in `.env.example` in project settings. Use Vercel's sensitive-value controls where available. Never commit actual credentials.
3. Set `CW_ALLOWED_COMPANY_IDS` to the numeric PSA **client company record IDs** authorized for this pilot. This differs from the login Company ID `fds`.
4. Generate a unique random `MCP_PILOT_TOKEN` (32+ characters); do not use a PSA key as the token.
5. Deploy. Missing configuration intentionally blocks API access.
6. Keep previews free of production PSA credentials. Do not use real client records until hosting and data handling are approved.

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
- This initial fixed company allowlist is **not** per-user authorization. Anyone holding the pilot token can read all allowed tickets and their internal notes. Operator pilot only.
- Test client protocol compatibility. This minimal stateless JSON transport advertises MCP 2025-03-26; it is not a claim of complete modern MCP/OAuth compliance.
- Add durable audit storage, rate limiting and monitoring without logging note text or secrets.
- Add bounded pagination continuation, historical search and permission-filtered indexing.
- Configure Copilot Studio agent and Claude connector only after authentication and permissions are validated.
- Add writes later as separate explicitly authorized tools, with idempotency, notification controls and read-back verification.
- Long imports/reconciliation require durable resumable jobs; never depend on function memory or local filesystem persistence.

## Live verification already performed manually
Operator's local PowerShell authenticated to hosted PSA and retrieved ticket details and five combined notes. This deployed code has not yet been tested with real credentials.
