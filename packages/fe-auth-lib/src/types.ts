import type { UserInfo } from "./schemas";
import type { AuthSignInError } from "./errors";

export type AuthStatus = "loading" | "signedIn" | "expired" | "signedOut";

// sameSite: the cookie carries the session. crossSite: a token is sent as a header.
export type AuthMode = "sameSite" | "crossSite";

export interface AuthState {
  readonly status: AuthStatus;
  readonly user: UserInfo | null;
  readonly mode: AuthMode | null;
  readonly error: AuthSignInError | null;
}

export interface AuthEventMap {
  userChanged: { previous: UserInfo; current: UserInfo };
  resumed: { user: UserInfo };
  signedOut: { source: "thisTab" | "otherTab" };
}

// The parts of axios that attachTo uses, so axios isn't a dependency.
export interface AxiosLikeInterceptorManager<V> {
  use(
    onFulfilled?: (value: V) => V | Promise<V>,
    onRejected?: (error: unknown) => unknown
  ): number;
  eject(id: number): void;
}

// C and R come from the interceptors. request() takes a looser config in
// axios, so it mustn't decide them, or a real axios instance won't fit.
export interface AxiosLikeInstance<C, R> {
  interceptors: {
    request: AxiosLikeInterceptorManager<C>;
    response: AxiosLikeInterceptorManager<R>;
  };
  request(config: NoInfer<C>): Promise<NoInfer<R>>;
}
