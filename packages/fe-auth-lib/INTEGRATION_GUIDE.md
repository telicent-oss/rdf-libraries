# Integration guide

## How do I wire it into an app?

**React apps wrap themselves in `AuthProvider` from `@telicent-oss/ds`, which does all of the steps below.** Other apps do them by hand:

1. Create one `AuthClient` for the whole app, outside any component.
2. Call `start()` on every page load, including at both return addresses. Show a loading screen until the status leaves `loading`.
3. Send every request to a protected API through the client:
   - `fetch` calls use `authClient.fetch`.
   - Each axios instance is passed to `authClient.attachTo(instance)` once.
   - `RdfService` and `OntologyService` take `{ fetch: authClient.fetch }` as their config.
4. React to the status and events:
   - `expired`: show a "You are not signed in" box with a button that calls `signInWithPopup()`.
   - `signedOut`: show a "You've signed out" screen with a button that calls `signInWithRedirect()`.
   - `userChanged`: clear cached data and go to the home page without a reload.
   - `resumed`: nothing. The library has already resent the requests that were waiting.

```ts
import axios from "axios";
import { AuthClient } from "@telicent-oss/fe-auth-lib";

export const authClient = new AuthClient(config);
export const api = axios.create({ baseURL: API_URL });
authClient.attachTo(api);

authClient.on("userChanged", () => {
  queryClient.clear();
  router.navigate({ to: "/" });
});
authClient.on("signedOut", () => queryClient.clear());

await authClient.start();
```

## What does the app no longer need?

- **Callback pages and routes.** The library reads the return itself. The web server must still serve the app at both return addresses.
- **An `isAuthenticated()` check before rendering.** `start()` replaces it.
- **Its own 401 handling.** A 401 now waits until the user signs back in.
- **Listeners on the `auth-events` channel or the `oauth-success` window event.** Use `subscribe` and `on` instead.
- **Reading tokens from `sessionStorage`.** Nothing is stored there now. `start()` removes the keys 2.x left behind.

## What was renamed or removed in 3.0.0?

| 2.x | 3.0.0 |
|---|---|
| `import AuthServerOAuth2Client from "@telicent-oss/fe-auth-lib"` | `import { AuthClient } from "@telicent-oss/fe-auth-lib"` |
| `@telicent-oss/fe-auth-lib/src/AuthServerOAuth2Client.js` | Removed. Import from the package root. |
| `onLogout` config option | `on("signedOut", handler)` |
| `login()` | `signInWithRedirect()` |
| `loginWithPopup()` and the `oauth-success` event | `signInWithPopup()`, which resolves with the user |
| `handleCallback()` | Removed. `start()` handles the return. |
| `isAuthenticated()` | `await start()`, then `getState().status === "signedIn"` |
| `getUserInfo()` | `getUserInfo()`, now read from state with no network call |
| `getUserInfoFromAPI()` | Removed. Use `getUserInfo()`. |
| `makeAuthenticatedRequest(url, options)` | `fetch(url, options)` |
| `beforeRequest()` and `afterRequest()` | `attachTo(axiosInstance)` |
| `logout()` | `signOut()` |
| `getRawIdToken()`, `getCsrfToken()`, `validateIdToken()`, `validateIdTokenForRecovery()`, `isIdTokenExpired()`, `decodeJWT()` | Removed. The library handles tokens itself. |
| `generateState()`, `generateNonce()`, `generateCodeVerifier()`, `generateCodeChallenge()` | Removed. |
| `detectCrossDomain()` | Removed. `getState().mode` gives the answer after sign-in. |
| `clearLocalStorage()`, `startPopupFlow()`, `finishPopupFlow()` | Removed. |
| `"auth-events"` channel | `AUTH_CHANNEL_NAME`, `"telicent-auth-v3"` |

`GetUserInfoSchema` and `UserInfo` are unchanged. Import them from `@telicent-oss/fe-auth-lib`. The `/schemas` path is gone, because it published five internal schemas as well.

## How do I run an app locally on the same site?

The login cookie is only sent to the same site as the auth server, over HTTPS. So local dev runs on a subdomain of the deployment's site.

1. Add `127.0.0.1 local.telicent.live` to `/etc/hosts`.
2. Make a certificate with `mkcert local.telicent.live`.
3. Run the dev server on that host with HTTPS.
4. Point the env config's return addresses at it, and register them for the client in the Admin app.
5. Ask for the origin to be added to the deployment's CORS allow-list.

Without these steps the app still works, but cross-site: each tab gets its own session, and a refresh does a silent redirect.

## How do I test code that uses it?

Use the real `AuthClient` and fake the network, rather than mocking the client. The library's own tests do this in `src/__tests__/test-utils.ts`. Call `dispose()` after each test.
