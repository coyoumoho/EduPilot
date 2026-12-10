export interface RouteRegistryEntry {
  prefix: RegExp;
  load: () => Promise<Record<string, unknown>>;
}
