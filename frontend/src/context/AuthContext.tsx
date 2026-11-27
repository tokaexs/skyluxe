"use client";

import React, { createContext, useContext, useState, useEffect, useCallback, startTransition } from "react";
import { useSkyLuxeStore } from "@/store/skyluxeStore";
import { useUser, useClerk, useAuth as useClerkAuth } from "@clerk/nextjs";

// Utility to manage cookies on the client side
function setCookie(name: string, value: string, days: number) {
  let expires = "";
  if (days) {
    const date = new Date();
    date.setTime(date.getTime() + days * 24 * 60 * 60 * 1000);
    expires = "; expires=" + date.toUTCString();
  }
  document.cookie = name + "=" + (value || "") + expires + "; path=/";
}

function getCookie(name: string) {
  const nameEQ = name + "=";
  const ca = document.cookie.split(";");
  for (let i = 0; i < ca.length; i++) {
    let c = ca[i];
    while (c.charAt(0) == " ") c = c.substring(1, c.length);
    if (c.indexOf(nameEQ) == 0) return c.substring(nameEQ.length, c.length);
  }
  return null;
}

function eraseCookie(name: string) {
  document.cookie = name + "=; Path=/; Expires=Thu, 01 Jan 1970 00:00:01 GMT;";
}

function hasFreshBackendJwt(token: string | null): boolean {
  if (!token) return false;
  try {
    const encodedClaims = token.split(".")[1];
    if (!encodedClaims) return false;
    const normalized = encodedClaims.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
    const claims = JSON.parse(window.atob(padded));
    return typeof claims.exp === "number" && claims.exp * 1000 > Date.now() + 60_000;
  } catch {
    return false;
  }
}

interface AuthContextType {
  isAuthenticated: boolean;
  login: (token: string) => void;
  refreshBackendToken: () => Promise<string | null>;
  logout: () => Promise<void>;
  isLoading: boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const { user, isSignedIn, isLoaded } = useUser();
  const { getToken } = useClerkAuth();
  const { signOut } = useClerk();
  const [hasLegacyToken, setHasLegacyToken] = useState<boolean>(() =>
    typeof document !== "undefined" && hasFreshBackendJwt(getCookie("skyluxe_auth_token"))
  );

  const login = useCallback((token: string) => {
    // Express currently issues SkyLuxe JWTs with a 24-hour lifetime.
    setCookie("skyluxe_auth_token", token, 1);
    setHasLegacyToken(true);
    useSkyLuxeStore.getState().fetchInitialData();
  }, []);

  const refreshBackendToken = useCallback(async (): Promise<string | null> => {
    if (!isLoaded) return null;
    if (!isSignedIn || !user) {
      eraseCookie("skyluxe_auth_token");
      setHasLegacyToken(false);
      return null;
    }
    try {
      const clerkToken = await getToken();
      if (!clerkToken) return null;
      const response = await fetch(
        `${process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:5000"}/api/v1/auth/clerk/exchange`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${clerkToken}`,
            "Content-Type": "application/json",
          },
        }
      );
      const data = await response.json().catch(() => ({}));
      if (!response.ok || typeof data.token !== "string") return null;
      login(data.token);
      return data.token;
    } catch (error) {
      console.error("Clerk authentication exchange error:", error);
      return null;
    }
  }, [getToken, isLoaded, isSignedIn, user, login]);

  useEffect(() => {
    if (!isLoaded) return;
    const token = getCookie("skyluxe_auth_token");
    if (hasFreshBackendJwt(token)) {
      startTransition(() => setHasLegacyToken(true));
      useSkyLuxeStore.getState().fetchInitialData();
      return;
    }
    if (token) {
      eraseCookie("skyluxe_auth_token");
    }
    if (isSignedIn && user) {
      const timer = window.setTimeout(() => void refreshBackendToken(), 0);
      return () => window.clearTimeout(timer);
    }
  }, [isLoaded, isSignedIn, user, refreshBackendToken]);

  const isAuthenticated = Boolean(isSignedIn || hasLegacyToken);
  const isLoading = !isLoaded;

  const logout = async () => {
    eraseCookie("skyluxe_auth_token");
    setHasLegacyToken(false);
    try {
      await signOut({ redirectUrl: "/" });
    } catch (e) {
      console.error("Clerk sign out error:", e);
      window.location.href = "/";
    }
  };

  return (
    <AuthContext.Provider value={{ isAuthenticated, login, refreshBackendToken, logout, isLoading }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
