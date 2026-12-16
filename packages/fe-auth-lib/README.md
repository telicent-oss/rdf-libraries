# @telicent-oss/fe-auth-lib

![License](https://img.shields.io/badge/license-Apache%202.0-blue.svg)
![Node Version](https://img.shields.io/badge/node-%3E%3D20.14.0-brightgreen.svg)

Browser login for apps that use the Telicent auth server.

## What does it do?

**`AuthClient` runs the whole login flow, so the app only starts it and sends requests through it.**

1. On page load it asks the auth server "am I logged in?", sending the login cookie only.
2. If not, it redirects to the login page, then brings the user back to the page they asked for.
3. Requests sent through `authClient.fetch`, or an axios instance passed to `attachTo`, carry the login.
4. If the session expires, requests wait. The app shows a sign-in popup, and the requests are resent for the same user.
5. Signing out in one tab signs out every tab of every app on the same origin.

No tokens are kept in browser storage.

## Same-site and cross-site

**The library works out which one applies from whether the login cookie gets through.** There's no setting for it.

- **Same-site:** the app is on the same site as the auth server, for example `search.example.telicent.live` and `auth.example.telicent.live`. The cookie carries the session, and tabs share it. All Telicent apps work this way.
- **Cross-site:** the app is on another site, so the browser blocks the cookie. The token is kept in memory and sent as an `Authorization` header. Each tab has its own session, and a refresh does a silent redirect of about 2 seconds.

## Install

```bash
yarn add @telicent-oss/fe-auth-lib
```

## Usage

```ts
import { AuthClient } from "@telicent-oss/fe-auth-lib";

const authClient = new AuthClient({
  clientId: "search",
  authServerUrl: "https://auth.example.telicent.live",
  redirectUri: "https://search.example.telicent.live/callback",
  popupRedirectUri: "https://search.example.telicent.live/popup-callback",
  scope: "openid email profile",
});

await authClient.start();

const response = await authClient.fetch("https://api.example.telicent.live/data");
```

- The return addresses must match the ones registered for the client on the auth server.
- The app must load at both return addresses and call `start()` there. The library handles the return itself, so the app needs no callback pages or routes.
- React apps use `AuthProvider` from `@telicent-oss/ds`, which does this for them.

## Where next?

- [API_REFERENCE.md](API_REFERENCE.md): every export.
- [INTEGRATION_GUIDE.md](INTEGRATION_GUIDE.md): wiring it into an app, and moving from 2.x.
- [INSTRUCTIONS.md](INSTRUCTIONS.md): the flow step by step.

## Related repositories

- [rdf-libraries](https://github.com/telicent-oss/rdf-libraries): the parent monorepo.
