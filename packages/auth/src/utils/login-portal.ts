export type LoginPortalMode = "erp" | "supplier";

export function canUseLoginPortal(
  roles: string[],
  portalMode: LoginPortalMode
) {
  return portalMode === "supplier"
    ? roles.includes("supplier")
    : roles.includes("employee");
}
