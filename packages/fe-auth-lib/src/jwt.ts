import { GetUserInfoSchema, type UserInfo } from "./schemas";

// Reads the claims from an id_token. Returns null if it isn't a JWT or the
// claims don't match GetUserInfoSchema. The signature isn't checked: the token
// came straight from the auth server over HTTPS.
export const decodeIdToken = (idToken: string): UserInfo | null => {
  const payload = idToken.split(".")[1];
  if (!payload) return null;
  try {
    const binary = atob(payload.replace(/-/g, "+").replace(/_/g, "/"));
    const json = decodeURIComponent(
      Array.from(
        binary,
        (char) => `%${char.charCodeAt(0).toString(16).padStart(2, "0")}`
      ).join("")
    );
    const result = GetUserInfoSchema.safeParse(JSON.parse(json));
    return result.success ? result.data : null;
  } catch {
    return null;
  }
};
