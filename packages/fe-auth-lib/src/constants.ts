// BroadcastChannel name for "signed in" / "signed out" tab messages.
// v3 keeps it apart from the 2.x apps' "auth-events" channel during rollout.
export const AUTH_CHANNEL_NAME = "telicent-auth-v3" as const;
