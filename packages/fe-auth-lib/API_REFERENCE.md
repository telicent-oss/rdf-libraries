# API reference

Everything is a named export from `@telicent-oss/fe-auth-lib`.

## `new AuthClient(config)`

Checks the config with `AuthClientConfigSchema`, and throws if it's wrong. Nothing is sent until `start()`.

| Field | What it is |
|---|---|
| `clientId` | The client's id on the auth server. |
| `authServerUrl` | The auth server's base address. |
| `redirectUri` | Where the login page returns to after a redirect sign-in. |
| `popupRedirectUri` | Where the login page returns to inside the sign-in popup. |
| `scope` | The scopes to ask for, such as `"openid email profile"`. |

All addresses must be absolute. Both return addresses must be registered for the client on the auth server.

## Starting and signing in

### `start(): Promise<void>`

Call it once on page load, before showing the app. Calling it again returns the same promise.

- **Already logged in:** the status becomes `signedIn`.
- **Not logged in:** redirects to the login page. The promise doesn't settle before the page leaves.
- **Back from the login page:** swaps the code for a token. Then it puts the address back to the page the user asked for, without a reload.
- **Inside the sign-in popup:** passes the result to the window that opened it.
- **Auth server unreachable, or login refused:** the status becomes `signedOut`, and `error` says why.

### `signInWithRedirect(): Promise<void>`

Goes to the login page and comes back to the current page. Use it for a "Sign in" button on the signed-out screen. If the browser blocks sessionStorage, it doesn't go: the status becomes `signedOut` with error code `storageBlocked`.

### `signInWithPopup(): Promise<UserInfo>`

Opens the login page in a popup. Use it when the session has expired, so the page and its work stay put. A second call while the popup is open returns the same promise.

It resolves with the signed-in user. It rejects with an `AuthSignInError`:

| `code` | What happens to waiting requests |
|---|---|
| `popupBlocked` | They keep waiting, so the user can try again. |
| `popupClosed` | Cancelled, with reason `signInCancelled`. |
| Anything else | Cancelled, with reason `signedOut`. The status becomes `signedOut`. |

### `signOut(): Promise<void>`

Ends the session on the auth server. Then it signs out this tab and every same-site tab. It signs out locally even if the server can't be reached. If the server names an outside login provider's logout page, it goes there last.

## Sending requests

### `fetch(input, init?): Promise<Response>`

Works like the global `fetch`, and adds the login.

- **Same-site:** sends the cookie, and adds `X-XSRF-TOKEN` from the `XSRF-TOKEN` cookie when it exists.
- **Cross-site:** adds `Authorization: Bearer <token>`.

A 401 makes the status `expired`, and the request waits with no time limit:
- **The same user signs back in:** it's resent once. A second 401 is returned to the caller.
- **A different user signs in, or the user signs out:** it rejects with an `AuthCancelledError`.

It's an arrow function, so it can be passed on its own. For example, `new RdfService(..., { fetch: authClient.fetch })`.

### `attachTo(instance): () => void`

Adds the same login headers and 401 handling to an axios instance. It returns a function that takes them off again. Attaching the same instance twice does nothing more. Only the parts of axios in `AxiosLikeInstance` are used, so axios isn't a dependency.

## Reading state

### `getState(): AuthState`

```ts
interface AuthState {
  status: "loading" | "signedIn" | "expired" | "signedOut";
  user: UserInfo | null;
  mode: "sameSite" | "crossSite" | null;
  error: AuthSignInError | null;
}
```

It returns the same object until something changes, so it works with React's `useSyncExternalStore`. All public methods are bound, so they can be passed on their own.

### `getUserInfo(): UserInfo | null`

The signed-in user, or `null`. It's the same as `getState().user`.

### `subscribe(listener): () => void`

Calls `listener` after every state change. Returns a function that stops it.

### `on(name, handler): () => void`

Calls `handler` when an event happens. Returns a function that stops it.

| Event | When | The app should |
|---|---|---|
| `userChanged` | A different user signed in, in this tab or another. | Clear its cached data and go to its home page. |
| `resumed` | The same user signed back in after `expired`. | Nothing. The waiting requests were already resent. |
| `signedOut` | Signed out, with `source` set to `"thisTab"` or `"otherTab"`. | Clear its cached data and show the signed-out screen. |

### `dispose(): void`

Stops listening to the page and other tabs, cancels waiting requests with reason `signedOut`, and drops all listeners. Use it in tests, or when the app unmounts. A later `start()` listens again and reuses the first session check, so React StrictMode's double mount in development is fine.

## Errors

- **`AuthCancelledError`:** a waiting request was cancelled. `code` is `"cancelled"`. `reason` is `userChanged`, `signedOut` or `signInCancelled`.
- **`AuthSignInError`:** sign-in failed. `code` is `popupBlocked`, `popupClosed`, `accountInactive`, `consentRequired`, `exchangeFailed`, `network` or `storageBlocked`. `serverError` is the auth server's own error word, such as `access_denied`, or `null` when the failure happened before the server answered. The message includes both.
- **`isAuthCancelledError(value)` and `isAuthSignInError(value)`:** type guards. They also work across two copies of the library, where `instanceof` doesn't.

## Other exports

- **`GetUserInfoSchema` and `UserInfo`:** the user, read from the auth server's id token.
- **`AuthClientConfigSchema` and `AuthClientConfig`:** the constructor config.
- **`AUTH_CHANNEL_NAME`:** the tab-message channel, `"telicent-auth-v3"`. It differs from 2.x's `"auth-events"`, so old and new apps don't talk over each other.
- **Types:** `AuthStatus`, `AuthMode`, `AuthState`, `AuthEventMap`, `AxiosLikeInstance` and `AxiosLikeInterceptorManager`.
