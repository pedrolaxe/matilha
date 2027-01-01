// Cliente HTTP da API. O access token fica só em memória; o refresh token
// fica num cookie httpOnly que o navegador manda sozinho para /api/auth.

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4100/api";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly body?: unknown
  ) {
    super(message);
  }
}

let accessToken: string | null = null;
let refreshing: Promise<string | null> | null = null;

export function setAccessToken(token: string | null) {
  accessToken = token;
}

export function getAccessToken() {
  return accessToken;
}

/** Troca o cookie de refresh por um access token novo (uma chamada por vez). */
export function refreshAccessToken(): Promise<string | null> {
  refreshing ??= fetch(`${API_URL}/auth/refresh`, { method: "POST", credentials: "include" })
    .then(async (res) => {
      if (!res.ok) return null;
      const body = (await res.json()) as { accessToken: string };
      return body.accessToken;
    })
    .catch(() => null)
    .then((token) => {
      accessToken = token;
      return token;
    })
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

export interface ApiOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  /** Blob vai como arquivo (octet-stream); o resto, como JSON. */
  body?: unknown;
  /** Slug da empresa: vira o header x-tenant. */
  tenant?: string;
}

async function send(path: string, { method = "GET", body, tenant }: ApiOptions) {
  const headers: Record<string, string> = {};
  const file = body instanceof Blob;
  if (body !== undefined) headers["content-type"] = file ? "application/octet-stream" : "application/json";
  if (accessToken) headers.authorization = `Bearer ${accessToken}`;
  if (tenant) headers["x-tenant"] = tenant;
  return fetch(`${API_URL}${path}`, {
    method,
    headers,
    credentials: "include",
    body: file ? body : body === undefined ? undefined : JSON.stringify(body),
  });
}

function errorMessage(body: unknown, status: number) {
  const message = (body as { message?: unknown } | null)?.message;
  if (Array.isArray(message)) return message.join("\n");
  if (typeof message === "string") return message;
  return `Erro ${status}`;
}

async function request(path: string, options: ApiOptions) {
  const res = await send(path, options);
  if (res.status === 401 && !path.startsWith("/auth/login") && (await refreshAccessToken())) return send(path, options);
  return res;
}

/** Baixa um arquivo da API. */
export async function apiFile(path: string): Promise<Blob> {
  const res = await request(path, {});
  if (!res.ok) throw new ApiError(res.status, errorMessage(await res.json().catch(() => null), res.status));
  return res.blob();
}

export async function api<T>(path: string, options: ApiOptions = {}): Promise<T> {
  const res = await request(path, options);
  if (res.status === 204) return undefined as T;
  const body = res.headers.get("content-type")?.includes("json") ? await res.json() : null;
  if (!res.ok) throw new ApiError(res.status, errorMessage(body, res.status), body);
  return body as T;
}
