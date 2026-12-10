/**
 * Per-module sync route registries. Each build module owns ONE file and lists
 * the mutating API routes it created so /api/sync/push can replay offline
 * mutations through the exact same handlers. Keep entries static (bundler-safe).
 * Pattern: prefix regex on the URL path, import of the route module.
 */
import type { RouteRegistryEntry } from "./types";

export const finance: RouteRegistryEntry[] = [
  { prefix: /^\/api\/payments$/, load: () => import("@/app/api/payments/route") },
  { prefix: /^\/api\/payments\/\d+$/, load: () => import("@/app/api/payments/[id]/route") },
  { prefix: /^\/api\/expenses$/, load: () => import("@/app/api/expenses/route") },
  { prefix: /^\/api\/expenses\/\d+$/, load: () => import("@/app/api/expenses/[id]/route") },
];

export const teacher: RouteRegistryEntry[] = [
  { prefix: /^\/api\/attendance$/, load: () => import("@/app/api/attendance/route") },
  { prefix: /^\/api\/attendance\/scan$/, load: () => import("@/app/api/attendance/scan/route") },
  { prefix: /^\/api\/grades$/, load: () => import("@/app/api/grades/route") },
  { prefix: /^\/api\/assignments$/, load: () => import("@/app/api/assignments/route") },
  { prefix: /^\/api\/assignments\/\d+$/, load: () => import("@/app/api/assignments/[id]/route") },
  { prefix: /^\/api\/observations$/, load: () => import("@/app/api/observations/route") },
];

export const people: RouteRegistryEntry[] = [
  { prefix: /^\/api\/profile$/, load: () => import("@/app/api/profile/route") },
  { prefix: /^\/api\/parents$/, load: () => import("@/app/api/parents/route") },
  { prefix: /^\/api\/parents\/\d+$/, load: () => import("@/app/api/parents/[id]/route") },
  { prefix: /^\/api\/teachers$/, load: () => import("@/app/api/teachers/route") },
  { prefix: /^\/api\/teachers\/\d+$/, load: () => import("@/app/api/teachers/[id]/route") },
];

// upgrade 0003: School License & User Management — direct account creation,
// relationship changes and account lifecycle changes queue offline and replay
// through the exact same handlers (license re-checked at replay time).
export const accounts: RouteRegistryEntry[] = [
  { prefix: /^\/api\/users$/, load: () => import("@/app/api/users/route") },
  { prefix: /^\/api\/users\/\d+$/, load: () => import("@/app/api/users/[id]/route") },
  { prefix: /^\/api\/accounts\/teacher$/, load: () => import("@/app/api/accounts/teacher/route") },
  { prefix: /^\/api\/accounts\/parent$/, load: () => import("@/app/api/accounts/parent/route") },
  { prefix: /^\/api\/accounts\/relations$/, load: () => import("@/app/api/accounts/relations/route") },
];

export const academics: RouteRegistryEntry[] = [
  { prefix: /^\/api\/timetable$/, load: () => import("@/app/api/timetable/route") },
  { prefix: /^\/api\/timetable\/\d+$/, load: () => import("@/app/api/timetable/[id]/route") },
  { prefix: /^\/api\/timetable\/generate$/, load: () => import("@/app/api/timetable/generate/route") },
  { prefix: /^\/api\/timetable\/constraints$/, load: () => import("@/app/api/timetable/constraints/route") },
  { prefix: /^\/api\/classes$/, load: () => import("@/app/api/classes/route") },
  { prefix: /^\/api\/classes\/\d+$/, load: () => import("@/app/api/classes/[id]/route") },
];

export const communication: RouteRegistryEntry[] = [
  { prefix: /^\/api\/announcements$/, load: () => import("@/app/api/announcements/route") },
  { prefix: /^\/api\/announcements\/\d+$/, load: () => import("@/app/api/announcements/[id]/route") },
];

// upgrade 0002: QR credentials + parent messaging center
export const upgrade: RouteRegistryEntry[] = [
  { prefix: /^\/api\/qr$/, load: () => import("@/app/api/qr/route") },
  { prefix: /^\/api\/messages$/, load: () => import("@/app/api/messages/route") },
  { prefix: /^\/api\/messages\/conversations$/, load: () => import("@/app/api/messages/conversations/route") },
];
