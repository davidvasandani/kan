import type { ReactNode } from "react";
import { expoClient } from "@better-auth/expo/client";
import { QueryClient } from "@tanstack/react-query";
import { emailOTPClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";
import * as SecureStore from "expo-secure-store";
import { createContext, use, useEffect, useState } from "react";

import { configureClient } from "@kan/api-client/config";

import type { discoverAccess } from "./cloudflare-access";
import {
  accessSession,
  authorizeAccess,
  restoreAccess,
} from "./cloudflare-access";

const SERVER_KEY = "kan_server";
const COOKIE_PREFIX_KEY = "kan_cookie_prefix";

// Self-hosters pick their own server from the sign-in screen. Builds can set
// EXPO_PUBLIC_KAN_SERVER to supply the initial server.
export const DEFAULT_SERVER =
  (process.env.EXPO_PUBLIC_KAN_SERVER as string | undefined) ??
  "https://kan.bn";
// The default server's; self-hosted servers report theirs from /sign-in-methods.
const DEFAULT_COOKIE_PREFIX = "kan";
const STORAGE_PREFIX = "kan";

export const queryClient = new QueryClient();

const createClient = (
  server: string,
  cookiePrefix: string,
  access: ReturnType<typeof accessSession>,
  hasSavedAccess: boolean,
) =>
  createAuthClient({
    baseURL: `${server}/api/auth`,
    fetchOptions: {
      async customFetchImpl(input, options) {
        const url = input instanceof Request ? input.url : input;
        // The Expo client sends its SecureStore cookie explicitly. On a first
        // launch there is no session to fetch, and Access may return HTML.
        if (
          new URL(url).pathname.endsWith("/get-session") &&
          !new Headers(options?.headers).has("cookie")
        ) {
          return new Response("null", {
            headers: { "content-type": "application/json" },
          });
        }
        return access.fetch(input, options);
      },
      async onRequest({ headers }) {
        const token = await access.token();
        if (token) {
          headers.set("authorization", `Bearer ${token}`);
          headers.set("origin", new URL(server).origin);
        }
      },
    },
    plugins: [
      expoClient({
        scheme: "kan",
        storagePrefix: STORAGE_PREFIX,
        cookiePrefix,
        storage: SecureStore,
        disableCache: hasSavedAccess,
      }),
      emailOTPClient(),
    ],
  });

export type AuthClient = ReturnType<typeof createClient>;

// Configured before anything renders, so no query runs against the wrong server.
const connect = async (server: string, cookiePrefix: string) => {
  const saved = await restoreAccess(server);
  const access = accessSession(saved);
  const auth = createClient(server, cookiePrefix, access, !!saved);
  let signingOut: Promise<void> | undefined;

  const signOut = () => {
    signingOut ??= (async () => {
      await auth.signOut().catch(() => undefined);
      await access.save(null);
      await SecureStore.deleteItemAsync(`${STORAGE_PREFIX}_cookie`);
      await SecureStore.deleteItemAsync(`${STORAGE_PREFIX}_session_data`);
      queryClient.clear();
      auth.$store.notify("$sessionSignal");
    })().finally(() => {
      signingOut = undefined;
    });
    return signingOut;
  };

  configureClient({
    baseUrl: `${server}/api/v1`,
    fetch: access.fetch,
    getHeaders: async (): Promise<Record<string, string>> => {
      const token = await access.token();
      const cookie = await auth.getCookie();
      return token ? { cookie, authorization: `Bearer ${token}` } : { cookie };
    },
    onUnauthorized: () => void signOut(),
  });

  const signInWithAccess = async (
    discovery: Awaited<ReturnType<typeof discoverAccess>>,
  ) => {
    const grant = await authorizeAccess(server, discovery);
    if (!grant) return;
    await access.save(grant);
    try {
      const result = await auth.$fetch("/cloudflare-access", {
        method: "POST",
        headers: { "x-kan-native-access": "1" },
      });
      if (result.error?.status === 409)
        throw new Error(
          "Ask the Kan administrator to link your existing account",
        );
      if (result.error)
        throw new Error("Kan could not establish an Access session");
      auth.$store.notify("$sessionSignal");
    } catch (error) {
      await access.save(null);
      throw error;
    }
  };

  return { server, auth, signInWithAccess, signOut };
};

interface Session extends Awaited<ReturnType<typeof connect>> {
  // null goes back to the default server
  setServer: (server: string | null, cookiePrefix?: string) => Promise<void>;
}

const SessionContext = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  // undefined until the saved server has been read
  const [state, setState] = useState<
    Awaited<ReturnType<typeof connect>> | undefined
  >();

  useEffect(() => {
    void Promise.all([
      SecureStore.getItemAsync(SERVER_KEY),
      SecureStore.getItemAsync(COOKIE_PREFIX_KEY),
    ]).then(async ([saved, prefix]) => {
      const server = saved ?? DEFAULT_SERVER;
      setState(await connect(server, prefix ?? DEFAULT_COOKIE_PREFIX));
    });
  }, []);

  if (!state) return null;

  const setServer = async (next: string | null, cookiePrefix?: string) => {
    await state.signOut();
    const prefix = (next && cookiePrefix) || DEFAULT_COOKIE_PREFIX;
    if (next) {
      await SecureStore.setItemAsync(SERVER_KEY, next);
      await SecureStore.setItemAsync(COOKIE_PREFIX_KEY, prefix);
    } else {
      await SecureStore.deleteItemAsync(SERVER_KEY);
      await SecureStore.deleteItemAsync(COOKIE_PREFIX_KEY);
    }
    const server = next ?? DEFAULT_SERVER;
    setState(await connect(server, prefix));
  };

  return (
    <SessionContext value={{ ...state, setServer }}>{children}</SessionContext>
  );
}

export function useSession() {
  const session = use(SessionContext);
  if (!session) throw new Error("useSession must be used in SessionProvider");
  return session;
}
