# How the login flow works

Each section covers one moment in the flow. The auth server endpoints are named so the steps can be matched to network traffic.

## Page load

1. `start()` calls `GET /session/check` with the cookie only.
2. If the cookie is valid, the server returns an id token. The user is read from it, and the status becomes `signedIn` in same-site mode.
3. If not, the library saves one-time values (state, nonce and PKCE verifier) in `sessionStorage`. These are not tokens.
4. It then redirects to `/oauth2/authorize`. If the auth server remembers the user, it returns straight away with no login screen.

## Return from the login page

1. `start()` sees the return address and reads the saved values. It deletes them at once.
2. It swaps the code for tokens with `POST /oauth2/token`, and checks the id token's nonce, audience and times.
3. It calls `GET /session/check` with the cookie only, once more:
   - **Yes:** same-site. The token is dropped, and the cookie carries the session.
   - **No:** cross-site. The session token is kept in memory only.
4. It puts the address back to the page the user asked for, without a reload.

## Sending a request

1. **Same-site:** the request carries the cookie and no `Authorization` header. Writes add `X-XSRF-TOKEN`.
2. **Cross-site:** the request carries `Authorization: Bearer <token>`.

Same-site never sends the header. The auth server reads a header before the cookie, so an old token in a header would beat a newer session in the cookie.

## Session expiry

1. A 401 makes the status `expired`. The request waits with no time limit.
2. The app shows a box, and the user signs in through a popup at the popup return address.
3. The popup passes its result to the opening window and closes. The opener swaps the code.
4. **Same user:** waiting requests are resent once. **Different user:** they're cancelled, and `userChanged` fires.

## Sign-out

1. `signOut()` calls `POST /session/logout`.
2. This tab signs out. Waiting requests are cancelled, and `signedOut` fires.
3. A "signed out" message goes to every same-site tab on the `telicent-auth-v3` channel. Each one signs out too.
4. If the server names an outside login provider, the browser goes to its logout page last.

## Other tabs (same-site only)

1. Tabs share the session through the cookie, so they only need to hear about changes.
2. "Signed in" as the same user closes an expired tab's box and resends its requests.
3. "Signed in" as a different user cancels waiting requests, and fires `userChanged`.
4. A tab that is loading or signed out ignores the messages. It waits for its own sign-in.

## Closing or restoring a page

1. **Cross-site:** closing or refreshing a tab ends its session with a background `POST /session/logout`. This keeps the user under the auth server's session limit.
2. **Back button:** a page restored from the browser's cache checks `/session/check` again, because the session may have ended while it was away.

## What is stored where?

| Where | What |
|---|---|
| `sessionStorage` | One-time sign-in values, during the trip to the login page only. |
| Memory | The cross-site session token. |
| Cookies | Set by the auth server, never read or written by the library apart from reading `XSRF-TOKEN`. |
| `localStorage` | Nothing. |
