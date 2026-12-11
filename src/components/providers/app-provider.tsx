"use client";

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { getOutbox, dropOutboxItem, OutboxQueuedError, resolveConflict, syncNow, pullSince, registerDevice, getDeviceId, type OutboxItem, type ApiError } from "@/lib/offline";
import { useLang } from "./lang-provider";

export interface ToastMessage {
  id: number;
  kind: "success" | "error" | "info" | "offline";
  text: string;
}

interface AppContextValue {
  // toasts
  toasts: ToastMessage[];
  toast: (kind: ToastMessage["kind"], text: string) => void;
  dismissToast: (id: number) => void;
  // offline / sync
  online: boolean;
  pending: number;
  /** queued items whose last replay attempt failed (server rejected/errored) */
  failed: number;
  /** every queued outbox item — each carries its own status */
  items: OutboxItem[];
  conflicts: OutboxItem[];
  syncing: boolean;
  lastSync: number | null;
  lastPull: { at: number; counts: Record<string, number>; total: number } | null;
  doSync: () => Promise<void>;
  resolve: (uuid: string, mode: "keepServer" | "keepMine") => Promise<void>;
  dropItem: (uuid: string) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [online, setOnline] = useState(true);
  const [items, setItems] = useState<OutboxItem[]>([]);
  const [pending, setPending] = useState(0);
  const [conflicts, setConflicts] = useState<OutboxItem[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [lastSync, setLastSync] = useState<number | null>(null);
  const [lastPull, setLastPull] = useState<{ at: number; counts: Record<string, number>; total: number } | null>(null);

  const refreshOutbox = useCallback(() => {
    const all = getOutbox();
    setItems(all);
    setPending(all.filter((i) => i.status === "pending").length);
    setConflicts(all.filter((i) => i.status === "conflict"));
  }, []);

  const toast = useCallback((kind: ToastMessage["kind"], text: string) => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, kind, text }]);
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 4200);
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Upgrade 0006 — background revocation probe: whenever the browser is
  // online (launch, regaining connectivity, periodic cycle) the server
  // re-checks the signed-in user's entitlement against the backend. If the
  // Super Admin revoked the account, the server kills the session and we
  // land on the login page with a clear revoked message. Best effort: a
  // network failure simply means "still offline, retry next cycle".
  const entitlementRecheck = useCallback(async () => {
    try {
      const res = await fetch("/api/entitlement/recheck", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deviceId: getDeviceId() }),
      });
      const json = (await res.json().catch(() => null)) as { ok?: boolean; code?: string } | null;
      if (json && json.ok === false && (json.code === "account_revoked" || json.code === "entitlement_revoked")) {
        window.location.href = "/login?revoked=1";
      }
    } catch {
      /* offline — retried on the next cycle */
    }
  }, []);

  // Upgrade 0008 — Hostinger central sync tick. Pings the local server,
  // which performs one push+pull cycle against the Hostinger MySQL backend
  // (no-op when Hostinger is not configured). Fired on launch, on regain
  // of connectivity, after every outbox replay, and every 5 minutes while
  // online. Best-effort: failures are silently retried on the next cycle.
  const hostingerTick = useCallback(async () => {
    try {
      await fetch("/api/sync/hostinger/tick", { method: "POST" });
    } catch {
      /* offline — retried on the next cycle */
    }
  }, []);

  const doSync = useCallback(async () => {
    if (syncing) return;
    setSyncing(true);
    try {
      // 1) device heartbeat so the central server knows this client
      await registerDevice();
      // 2) replay queued mutations (idempotent)
      await syncNow();
      // 3) incremental download of authorized changes
      const pull = await pullSince();
      if (pull) setLastPull({ at: Date.now(), counts: pull.counts, total: pull.total });
      // 4) Upgrade 0008 — push local mutations to Hostinger MySQL + pull
      //    remote changes from other devices. No-op when Hostinger is not
      //    configured (standalone mode); best-effort when offline.
      await hostingerTick();
      setLastSync(Date.now());
    } finally {
      setSyncing(false);
      refreshOutbox();
    }
  }, [syncing, refreshOutbox, hostingerTick]);

  const resolve = useCallback(
    async (uuid: string, mode: "keepServer" | "keepMine") => {
      await resolveConflict(uuid, mode);
      refreshOutbox();
    },
    [refreshOutbox]
  );

  const dropItem = useCallback(
    (uuid: string) => {
      dropOutboxItem(uuid);
      refreshOutbox();
    },
    [refreshOutbox]
  );

  useEffect(() => {
    refreshOutbox();
    // register this device once per session, then sync — but never kick off a
    // replay when the device is already known to be offline: a doomed replay
    // would only mark the queued items as failed for no reason.
    void registerDevice();
    void entitlementRecheck(); // launch-time revocation probe (0006)
    void hostingerTick(); // launch-time Hostinger sync tick (0008)
    if (navigator.onLine) void doSync();
    const onOutbox = () => refreshOutbox();
    const onOnline = () => {
      setOnline(true);
      void entitlementRecheck(); // regained connectivity → probe again
      void hostingerTick(); // regained connectivity → central sync (0008)
      void doSync();
    };
    const onOffline = () => setOnline(false);
    setOnline(navigator.onLine);
    window.addEventListener("edupilot-outbox", onOutbox);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    // periodic retry while online: outbox replay every 30s when pending,
    // incremental pull every 5 minutes otherwise
    const timer = window.setInterval(() => {
      if (navigator.onLine && getOutbox().some((i) => i.status === "pending")) void doSync();
    }, 30000);
    const pullTimer = window.setInterval(() => {
      if (navigator.onLine) {
        void doSync();
        void entitlementRecheck(); // periodic revocation probe alongside sync
      }
    }, 300000);
    return () => {
      window.removeEventListener("edupilot-outbox", onOutbox);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      window.clearInterval(timer);
      window.clearInterval(pullTimer);
    };
  }, [refreshOutbox, doSync, entitlementRecheck, hostingerTick]);

  const failed = items.filter((i) => i.status === "pending" && i.attempts > 0).length;

  const value: AppContextValue = {
    toasts,
    toast,
    dismissToast,
    online,
    pending,
    failed,
    items,
    conflicts,
    syncing,
    lastSync,
    lastPull,
    doSync,
    resolve,
    dropItem,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp must be used inside AppProvider");
  return ctx;
}

/** Convenience: run an async action with standard error/offline toasts. */
export function useAction() {
  const { toast } = useApp();
  const { t } = useLang();
  return useCallback(
    async (fn: () => Promise<unknown>, opts?: { success?: string }) => {
      try {
        await fn();
        if (opts?.success) toast("success", opts.success);
        return true;
      } catch (err) {
        if (err instanceof OutboxQueuedError) {
          toast("offline", t("att.savedOffline"));
          return true; // saved locally, considered a local success
        }
        if ((err as { code?: string; message?: string }).code) {
          const e = err as ApiError;
          toast("error", e.code === "forbidden" ? t("common.notAuthorized") : e.message || e.code);
          return false;
        }
        toast("error", t("common.error"));
        return false;
      }
    },
    [toast, t]
  );
}
