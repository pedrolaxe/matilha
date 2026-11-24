"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, API_URL, refreshAccessToken, setAccessToken } from "./api";
import type { Me } from "./types";

type SessionState =
  | { status: "loading" }
  | { status: "anonymous" }
  | ({ status: "authenticated" } & Me);

interface SessionValue {
  session: SessionState;
  /** Recarrega usuário e empresas (após aceitar convite, criar empresa etc.). */
  reload: () => Promise<Me | null>;
  login: (email: string, password: string) => Promise<Me>;
  /** Usa um access token recebido de outra rota (ex.: aceite de convite). */
  signInWithToken: (accessToken: string) => Promise<Me>;
  logout: () => Promise<void>;
}

const SessionContext = createContext<SessionValue | null>(null);

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<SessionState>({ status: "loading" });
  const queryClient = useQueryClient();

  const loadMe = useCallback(async () => {
    const me = await api<Me>("/auth/me");
    setSession({ status: "authenticated", ...me });
    return me;
  }, []);

  const reload = useCallback(async () => {
    try {
      return await loadMe();
    } catch {
      setSession({ status: "anonymous" });
      return null;
    }
  }, [loadMe]);

  useEffect(() => {
    let cancelled = false;
    refreshAccessToken().then(async (token) => {
      if (cancelled) return;
      if (!token) return setSession({ status: "anonymous" });
      await reload();
    });
    return () => {
      cancelled = true;
    };
  }, [reload]);

  const signInWithToken = useCallback(
    async (accessToken: string) => {
      setAccessToken(accessToken);
      return loadMe();
    },
    [loadMe]
  );

  const login = useCallback(
    async (email: string, password: string) => {
      const { accessToken } = await api<{ accessToken: string }>("/auth/login", {
        method: "POST",
        body: { email, password },
      });
      return signInWithToken(accessToken);
    },
    [signInWithToken]
  );

  const logout = useCallback(async () => {
    await fetch(`${API_URL}/auth/logout`, { method: "POST", credentials: "include" }).catch(() => {});
    setAccessToken(null);
    queryClient.clear();
    setSession({ status: "anonymous" });
  }, [queryClient]);

  const value = useMemo(
    () => ({ session, reload, login, signInWithToken, logout }),
    [session, reload, login, signInWithToken, logout]
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession() {
  const value = useContext(SessionContext);
  if (!value) throw new Error("useSession fora do SessionProvider");
  return value;
}

/** Para onde mandar quem acabou de entrar. */
export function homePath(me: Me) {
  if (me.memberships.length > 0) return `/${me.memberships[0].tenant.slug}`;
  if (me.user.isSuperAdmin) return "/admin";
  return "/sem-empresa";
}
