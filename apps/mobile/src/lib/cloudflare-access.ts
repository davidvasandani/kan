import { AuthRequest, ResponseType } from "expo-auth-session";
import Constants from "expo-constants";
import * as SecureStore from "expo-secure-store";
import { fetch as expoFetch } from "expo/fetch";
import { Platform } from "react-native";

const REDIRECT_URI = "dev.vasandani.kan:/oauth/callback";
const STORAGE_KEY = "kan_cloudflare_access";

export function supportsAccess() {
  const schemes = Constants.expoConfig?.scheme;
  return (
    Platform.OS === "ios" &&
    Array.isArray(schemes) &&
    schemes.includes(new URL(REDIRECT_URI).protocol.slice(0, -1))
  );
}

interface AccessDiscovery {
  authorizationEndpoint: string;
  tokenEndpoint: string;
  registrationEndpoint: string;
}

interface AccessGrant {
  server: string;
  clientId: string;
  tokenEndpoint: string;
  accessToken: string;
  expiresAt: number;
  refreshToken?: string;
}

const getEndpoint = (value: unknown, allowedOrigins: Set<string>) => {
  if (typeof value !== "string") throw new Error("Missing Access endpoint");
  const url = new URL(value);
  if (
    !allowedOrigins.has(url.origin) ||
    url.username ||
    url.password ||
    url.hash
  )
    throw new Error("Unexpected Access endpoint");
  return url.href;
};

const request = (url: string, options?: RequestInit) =>
  expoFetch(url, { ...options, credentials: "omit", redirect: "error" });

export async function discoverAccess(server: string): Promise<AccessDiscovery> {
  if (!server.startsWith("https://")) throw new Error("Access requires HTTPS");
  const response = await request(
    `${server}/.well-known/oauth-authorization-server`,
    { headers: { accept: "application/json" } },
  );
  if (!response.ok) throw new Error("Access discovery unavailable");
  const metadata = (await response.json()) as Record<string, unknown>;
  const allowedOrigins = new Set([new URL(server).origin]);
  // Cloudflare can advertise endpoints at the application or the team domain.
  for (const endpoint of [metadata.issuer, metadata.authorization_endpoint]) {
    if (typeof endpoint !== "string") continue;
    const url = new URL(endpoint);
    if (/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(url.origin))
      allowedOrigins.add(url.origin);
  }
  return {
    authorizationEndpoint: getEndpoint(
      metadata.authorization_endpoint,
      allowedOrigins,
    ),
    tokenEndpoint: getEndpoint(metadata.token_endpoint, allowedOrigins),
    registrationEndpoint: getEndpoint(
      metadata.registration_endpoint,
      allowedOrigins,
    ),
  };
}

async function exchange(
  grant: Pick<AccessGrant, "server" | "clientId" | "tokenEndpoint">,
  body: Record<string, string>,
  refreshToken?: string,
): Promise<AccessGrant | null> {
  const response = await request(grant.tokenEndpoint, {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      client_id: grant.clientId,
      resource: grant.server,
      ...body,
    }).toString(),
  });
  if (response.status === 400 || response.status === 401) return null;
  if (!response.ok) throw new Error("Access token exchange failed");
  const data = (await response.json()) as Record<string, unknown>;
  if (
    typeof data.access_token !== "string" ||
    typeof data.expires_in !== "number" ||
    !Number.isFinite(data.expires_in) ||
    data.expires_in <= 0
  )
    throw new Error("Invalid Access token response");
  return {
    ...grant,
    accessToken: data.access_token,
    expiresAt: Date.now() + data.expires_in * 1000,
    refreshToken:
      typeof data.refresh_token === "string"
        ? data.refresh_token
        : refreshToken,
  };
}

export async function authorizeAccess(
  server: string,
  discovery: AccessDiscovery,
) {
  const response = await request(discovery.registrationEndpoint, {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify({
      client_name: "Kan for iOS",
      redirect_uris: [REDIRECT_URI],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    }),
  });
  if (!response.ok) throw new Error("Access client registration failed");
  const { client_id: clientId } = (await response.json()) as {
    client_id?: string;
  };
  if (!clientId) throw new Error("Access did not register the client");

  const auth = new AuthRequest({
    clientId,
    redirectUri: REDIRECT_URI,
    responseType: ResponseType.Code,
    usePKCE: true,
    extraParams: { resource: server },
  });
  const result = await auth.promptAsync(discovery);
  if (result.type === "cancel" || result.type === "dismiss") return null;
  if (result.type !== "success" || !result.params.code || !auth.codeVerifier)
    throw new Error("Access did not authorize the app");

  const grant = await exchange(
    { server, clientId, tokenEndpoint: discovery.tokenEndpoint },
    {
      grant_type: "authorization_code",
      code: result.params.code,
      code_verifier: auth.codeVerifier,
      redirect_uri: REDIRECT_URI,
    },
  );
  if (!grant) throw new Error("Access rejected the authorization code");
  return grant;
}

export async function restoreAccess(server: string) {
  const raw = await SecureStore.getItemAsync(STORAGE_KEY);
  const saved = raw ? (JSON.parse(raw) as AccessGrant) : null;
  return saved?.server === server ? saved : null;
}

export function accessSession(initial: AccessGrant | null) {
  let grant = initial;
  let managed = !!initial;
  let refreshing: Promise<void> | undefined;

  const save = async (next: AccessGrant | null) => {
    grant = next;
    if (next) managed = true;
    if (next) await SecureStore.setItemAsync(STORAGE_KEY, JSON.stringify(next));
    else await SecureStore.deleteItemAsync(STORAGE_KEY);
  };

  return {
    save,
    fetch: (async (url, options) => {
      if (!managed) return globalThis.fetch(url, options);
      if (!new Headers(options?.headers).has("authorization"))
        return new Response(null, { status: 401 });
      // Expo's fetch honors redirect:error on native. Its FetchResponse
      // implements the standard Response methods used by both clients.
      return (await expoFetch(url, {
        ...options,
        credentials: "omit",
        redirect: "error",
      })) as unknown as Response;
    }) satisfies typeof globalThis.fetch,
    async token() {
      const current = grant;
      if (!current) return;
      if (current.expiresAt > Date.now() + 15_000) return current.accessToken;
      refreshing ??= (async () => {
        const next = current.refreshToken
          ? await exchange(
              {
                server: current.server,
                clientId: current.clientId,
                tokenEndpoint: current.tokenEndpoint,
              },
              {
                grant_type: "refresh_token",
                refresh_token: current.refreshToken,
              },
              current.refreshToken,
            )
          : null;
        if (grant === current) await save(next);
      })().finally(() => {
        refreshing = undefined;
      });
      await refreshing;
      return grant?.accessToken;
    },
  };
}
