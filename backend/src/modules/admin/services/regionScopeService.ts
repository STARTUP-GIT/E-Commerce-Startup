import { prisma } from "../../../config/prisma.js";
import { UNRESTRICTED_ROLES } from "./permissionCatalog.js";

export type RegionScopeLevel = "GLOBAL" | "STATE" | "DISTRICT" | "TOWN" | "LOCALITY" | "SERVICE_AREA";
export type RegionRoleType =
  | "SUPER_ADMIN"
  | "STATE_ADMIN"
  | "DISTRICT_ADMIN"
  | "TOWN_ADMIN"
  | "LOCALITY_MANAGER"
  | "GEOGRAPHY_AUDITOR";
export type RegionAction = "READ" | "WRITE" | "PUBLISH" | "MANAGE_PERMISSIONS";

export interface RegionScopeRecord {
  id: string;
  adminId: string;
  scopeLevel: RegionScopeLevel;
  regionRole: RegionRoleType;
  stateId: string | null;
  stateName: string | null;
  districtId: string | null;
  townId: string | null;
  localityId: string | null;
  serviceAreaId: string | null;
  canRead: boolean;
  canWrite: boolean;
  canPublish: boolean;
  canManagePermissions: boolean;
  isActive: boolean;
  reason?: string | null;
}

export interface EffectiveRegionAccess {
  adminId: string;
  roleName: string;
  isSuperAdmin: boolean;
  isGlobal: boolean;
  isReadOnly: boolean;
  canReadGlobal: boolean;
  canWriteGlobal: boolean;
  canPublishGlobal: boolean;
  canManagePermissionsGlobal: boolean;
  scopes: RegionScopeRecord[];
}

export interface RegionTarget {
  stateId?: string | null;
  stateName?: string | null;
  districtId?: string | null;
  townId?: string | null;
  localityId?: string | null;
  serviceAreaId?: string | null;
  geometryId?: string | null;
}

const SCOPED_ONLY_ROLES = new Set([
  "STATE_ADMIN",
  "DISTRICT_ADMIN",
  "TOWN_ADMIN",
  "LOCALITY_MANAGER",
  "GEOGRAPHY_AUDITOR",
]);

const READ_ONLY_ROLES = new Set(["ANALYST", "GEOGRAPHY_AUDITOR"]);

const SCOPE_RANK: Record<RegionScopeLevel, number> = {
  GLOBAL: 5,
  STATE: 4,
  DISTRICT: 3,
  TOWN: 2,
  LOCALITY: 1,
  SERVICE_AREA: 0,
};

export class RegionPermissionError extends Error {
  statusCode: number;
  code: string;
  constructor(message: string, statusCode = 403, code = "REGION_PERMISSION_DENIED") {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

function normalizeScopeLevel(raw?: string | null): RegionScopeLevel {
  const s = String(raw || "DISTRICT").trim().toUpperCase();
  if (s === "GLOBAL" || s === "STATE" || s === "DISTRICT" || s === "TOWN" || s === "LOCALITY" || s === "SERVICE_AREA") {
    return s;
  }
  return "DISTRICT";
}

function normalizeRegionRole(raw?: string | null): RegionRoleType {
  const s = String(raw || "GEOGRAPHY_AUDITOR").trim().toUpperCase();
  if (
    s === "SUPER_ADMIN" ||
    s === "STATE_ADMIN" ||
    s === "DISTRICT_ADMIN" ||
    s === "TOWN_ADMIN" ||
    s === "LOCALITY_MANAGER" ||
    s === "GEOGRAPHY_AUDITOR"
  ) {
    return s;
  }
  return "GEOGRAPHY_AUDITOR";
}

export async function getEffectiveRegionAccess(adminId: string): Promise<EffectiveRegionAccess> {
  const admin = await prisma.admin.findUnique({
    where: { id: adminId },
    select: {
      id: true,
      isActive: true,
      isSuperAdmin: true,
      role: true,
      adminRole: { select: { name: true } },
    },
  });

  if (!admin || !admin.isActive) {
    throw new RegionPermissionError("Admin account is inactive or not found.", 401, "ADMIN_INACTIVE");
  }

  const roleName = String(admin.adminRole?.name || admin.role || "").trim().toUpperCase();
  const isSuper = Boolean(admin.isSuperAdmin || UNRESTRICTED_ROLES.has(roleName));

  if (isSuper) {
    return {
      adminId: admin.id,
      roleName: roleName || "SUPER_ADMIN",
      isSuperAdmin: true,
      isGlobal: true,
      isReadOnly: false,
      canReadGlobal: true,
      canWriteGlobal: true,
      canPublishGlobal: true,
      canManagePermissionsGlobal: true,
      scopes: [
        {
          id: "implicit-super-admin",
          adminId: admin.id,
          scopeLevel: "GLOBAL",
          regionRole: "SUPER_ADMIN",
          stateId: null,
          stateName: null,
          districtId: null,
          townId: null,
          localityId: null,
          serviceAreaId: null,
          canRead: true,
          canWrite: true,
          canPublish: true,
          canManagePermissions: true,
          isActive: true,
        },
      ],
    };
  }

  let rawScopes: any[] = [];
  try {
    const model = (prisma as any).adminRegionScope;
    if (model && typeof model.findMany === "function") {
      rawScopes = await model.findMany({
        where: { adminId: admin.id, isActive: true },
        orderBy: { createdAt: "asc" },
      });
    }
  } catch {
    rawScopes = [];
  }

  const isRoleReadOnly = READ_ONLY_ROLES.has(roleName);
  const scopes: RegionScopeRecord[] = rawScopes.map((r) => {
    const regionRole = normalizeRegionRole(r.regionRole);
    const auditorReadOnly = isRoleReadOnly || regionRole === "GEOGRAPHY_AUDITOR";
    return {
      id: r.id,
      adminId: r.adminId,
      scopeLevel: normalizeScopeLevel(r.scopeLevel),
      regionRole,
      stateId: r.stateId || null,
      stateName: r.stateName || null,
      districtId: r.districtId || null,
      townId: r.townId || null,
      localityId: r.localityId || null,
      serviceAreaId: r.serviceAreaId || null,
      canRead: Boolean(r.canRead),
      canWrite: auditorReadOnly ? false : Boolean(r.canWrite),
      canPublish: auditorReadOnly ? false : Boolean(r.canPublish),
      canManagePermissions: auditorReadOnly ? false : Boolean(r.canManagePermissions),
      isActive: Boolean(r.isActive),
      reason: r.reason || null,
    };
  });

  // Explicit scoped roles with zero active scope rows fail closed
  if (SCOPED_ONLY_ROLES.has(roleName) && scopes.length === 0) {
    return {
      adminId: admin.id,
      roleName,
      isSuperAdmin: false,
      isGlobal: false,
      isReadOnly: isRoleReadOnly,
      canReadGlobal: false,
      canWriteGlobal: false,
      canPublishGlobal: false,
      canManagePermissionsGlobal: false,
      scopes: [],
    };
  }

  // Legacy platform admins without explicit region scopes remain global (except read-only analysts)
  if (scopes.length === 0) {
    return {
      adminId: admin.id,
      roleName,
      isSuperAdmin: false,
      isGlobal: true,
      isReadOnly: isRoleReadOnly,
      canReadGlobal: true,
      canWriteGlobal: !isRoleReadOnly,
      canPublishGlobal: !isRoleReadOnly,
      canManagePermissionsGlobal: false,
      scopes: [],
    };
  }

  const globalScopes = scopes.filter((s) => s.scopeLevel === "GLOBAL");
  const isGlobal = globalScopes.length > 0;

  return {
    adminId: admin.id,
    roleName,
    isSuperAdmin: false,
    isGlobal,
    isReadOnly: isRoleReadOnly || scopes.every((s) => !s.canWrite),
    canReadGlobal: globalScopes.some((s) => s.canRead),
    canWriteGlobal: !isRoleReadOnly && globalScopes.some((s) => s.canWrite),
    canPublishGlobal: !isRoleReadOnly && globalScopes.some((s) => s.canPublish),
    canManagePermissionsGlobal: !isRoleReadOnly && globalScopes.some((s) => s.canManagePermissions),
    scopes,
  };
}

/**
 * Resolves full parent hierarchy for any target entity so descendant permissions work cleanly
 * while parent entities remain strictly out of reach for lower-scope admins.
 */
async function resolveTargetChain(target: RegionTarget): Promise<{
  stateId: string | null;
  stateName: string | null;
  districtId: string | null;
  townId: string | null;
  localityId: string | null;
  serviceAreaId: string | null;
  deepestLevel: RegionScopeLevel;
}> {
  let stateId = target.stateId || null;
  let stateName = target.stateName || null;
  let districtId = target.districtId || null;
  let townId = target.townId || null;
  let localityId = target.localityId || null;
  let serviceAreaId = target.serviceAreaId || null;

  if (target.geometryId && !serviceAreaId) {
    const sag = await (prisma as any).serviceAreaGeometry?.findUnique?.({
      where: { id: target.geometryId },
      select: { serviceAreaId: true },
    });
    if (sag?.serviceAreaId) serviceAreaId = sag.serviceAreaId;
  }

  if (serviceAreaId) {
    const area = await prisma.serviceArea.findUnique({
      where: { id: serviceAreaId },
      select: { districtId: true, cityTownId: true, localityId: true },
    });
    if (area) {
      districtId = districtId || area.districtId;
      townId = townId || area.cityTownId;
      localityId = localityId || area.localityId;
    }
  }

  if (localityId && (!townId || !districtId)) {
    const loc = await prisma.locality.findUnique({
      where: { id: localityId },
      select: { districtId: true, cityTownId: true },
    });
    if (loc) {
      districtId = districtId || loc.districtId;
      townId = townId || loc.cityTownId;
    }
  }

  if (townId && !districtId) {
    const town = await prisma.cityTown.findUnique({
      where: { id: townId },
      select: { districtId: true },
    });
    if (town) districtId = town.districtId;
  }

  if (districtId && !stateName) {
    const dist = await prisma.city.findUnique({
      where: { id: districtId },
      select: { state: true },
    });
    if (dist) stateName = dist.state;
  }

  if (stateName && !stateId) {
    const st = await prisma.state.findFirst({
      where: { name: { equals: stateName, mode: "insensitive" } },
      select: { id: true, name: true },
    });
    if (st) {
      stateId = st.id;
      stateName = st.name;
    }
  } else if (stateId && !stateName) {
    const st = await prisma.state.findUnique({
      where: { id: stateId },
      select: { name: true },
    });
    if (st) stateName = st.name;
  }

  const deepestLevel: RegionScopeLevel = serviceAreaId
    ? "SERVICE_AREA"
    : localityId
    ? "LOCALITY"
    : townId
    ? "TOWN"
    : districtId
    ? "DISTRICT"
    : stateId || stateName
    ? "STATE"
    : "GLOBAL";

  return { stateId, stateName, districtId, townId, localityId, serviceAreaId, deepestLevel };
}

function scopeAllowsAction(scope: RegionScopeRecord, action: RegionAction): boolean {
  if (!scope.isActive) return false;
  if (action === "READ") return scope.canRead;
  if (action === "WRITE") return scope.canWrite;
  if (action === "PUBLISH") return scope.canPublish || scope.canWrite;
  if (action === "MANAGE_PERMISSIONS") return scope.canManagePermissions;
  return false;
}

function scopeMatchesResolvedChain(
  scope: RegionScopeRecord,
  chain: Awaited<ReturnType<typeof resolveTargetChain>>
): boolean {
  if (scope.scopeLevel === "GLOBAL") return true;

  if (scope.scopeLevel === "STATE") {
    if (scope.stateId && chain.stateId && scope.stateId === chain.stateId) return true;
    if (scope.stateName && chain.stateName && scope.stateName.toLowerCase() === chain.stateName.toLowerCase()) {
      return true;
    }
    return false;
  }

  if (scope.scopeLevel === "DISTRICT") {
    return Boolean(scope.districtId && chain.districtId && scope.districtId === chain.districtId);
  }

  if (scope.scopeLevel === "TOWN") {
    return Boolean(scope.townId && chain.townId && scope.townId === chain.townId);
  }

  if (scope.scopeLevel === "LOCALITY") {
    return Boolean(scope.localityId && chain.localityId && scope.localityId === chain.localityId);
  }

  if (scope.scopeLevel === "SERVICE_AREA") {
    return Boolean(scope.serviceAreaId && chain.serviceAreaId && scope.serviceAreaId === chain.serviceAreaId);
  }

  return false;
}

export async function assertRegionAccess(
  adminId: string | undefined,
  target: RegionTarget,
  action: RegionAction
): Promise<EffectiveRegionAccess> {
  if (!adminId) {
    throw new RegionPermissionError("Authentication required.", 401, "UNAUTHORIZED");
  }

  const access = await getEffectiveRegionAccess(adminId);
  if (access.isSuperAdmin) return access;

  if (access.isGlobal) {
    const allowed =
      action === "READ"
        ? access.canReadGlobal
        : action === "WRITE"
        ? access.canWriteGlobal
        : action === "PUBLISH"
        ? access.canPublishGlobal
        : access.canManagePermissionsGlobal;
    if (!allowed) {
      throw new RegionPermissionError(
        `Your role (${access.roleName}) does not allow ${action.toLowerCase()} operations.`,
        403,
        "READ_ONLY_ROLE"
      );
    }
    return access;
  }

  if (access.scopes.length === 0) {
    throw new RegionPermissionError(
      "No geographic region scope is assigned to your administrator account.",
      403,
      "NO_REGION_SCOPE_ASSIGNED"
    );
  }

  const chain = await resolveTargetChain(target);
  const matching = access.scopes.filter(
    (s) => scopeAllowsAction(s, action) && scopeMatchesResolvedChain(s, chain)
  );

  if (matching.length === 0) {
    throw new RegionPermissionError(
      `Access denied: your region scope does not authorize ${action.toLowerCase()} access for this ${chain.deepestLevel.toLowerCase()} resource.`,
      403,
      "REGION_SCOPE_FORBIDDEN"
    );
  }

  return access;
}

/**
 * Checks whether an admin can read a specific state, district, town, locality, or service area
 * for filtering list endpoints (GET /states, GET /cities, GET /hierarchy, GET /location-requests).
 */
export function canAccessStateSync(
  access: EffectiveRegionAccess,
  state: { id?: string | null; name?: string | null }
): boolean {
  if (access.isSuperAdmin || (access.isGlobal && access.canReadGlobal)) return true;
  return access.scopes.some((s) => {
    if (!s.isActive || !s.canRead) return false;
    if (s.scopeLevel === "GLOBAL") return true;
    if (s.stateId && state.id && s.stateId === state.id) return true;
    if (s.stateName && state.name && s.stateName.toLowerCase() === state.name.toLowerCase()) return true;
    return false;
  });
}

export function canAccessDistrictSync(
  access: EffectiveRegionAccess,
  district: { id: string; state?: string | null }
): boolean {
  if (access.isSuperAdmin || (access.isGlobal && access.canReadGlobal)) return true;
  return access.scopes.some((s) => {
    if (!s.isActive || !s.canRead) return false;
    if (s.scopeLevel === "GLOBAL") return true;
    if (s.scopeLevel === "STATE" && s.stateName && district.state) {
      return s.stateName.toLowerCase() === district.state.toLowerCase();
    }
    return s.districtId === district.id;
  });
}

export function canAccessTownSync(
  access: EffectiveRegionAccess,
  town: { id: string; districtId: string; stateName?: string | null }
): boolean {
  if (access.isSuperAdmin || (access.isGlobal && access.canReadGlobal)) return true;
  return access.scopes.some((s) => {
    if (!s.isActive || !s.canRead) return false;
    if (s.scopeLevel === "GLOBAL") return true;
    if (s.scopeLevel === "STATE" && s.stateName && town.stateName) {
      return s.stateName.toLowerCase() === town.stateName.toLowerCase();
    }
    if (s.scopeLevel === "DISTRICT") return s.districtId === town.districtId;
    if (s.scopeLevel === "TOWN" || s.scopeLevel === "LOCALITY" || s.scopeLevel === "SERVICE_AREA") {
      return s.townId === town.id;
    }
    return false;
  });
}

export function canAccessLocalitySync(
  access: EffectiveRegionAccess,
  loc: { id: string; cityTownId?: string | null; districtId: string; stateName?: string | null }
): boolean {
  if (access.isSuperAdmin || (access.isGlobal && access.canReadGlobal)) return true;
  return access.scopes.some((s) => {
    if (!s.isActive || !s.canRead) return false;
    if (s.scopeLevel === "GLOBAL") return true;
    if (s.scopeLevel === "STATE" && s.stateName && loc.stateName) {
      return s.stateName.toLowerCase() === loc.stateName.toLowerCase();
    }
    if (s.scopeLevel === "DISTRICT") return s.districtId === loc.districtId;
    if (s.scopeLevel === "TOWN") return Boolean(loc.cityTownId && s.townId === loc.cityTownId);
    if (s.scopeLevel === "LOCALITY" || s.scopeLevel === "SERVICE_AREA") return s.localityId === loc.id;
    return false;
  });
}

export function canAccessServiceAreaSync(
  access: EffectiveRegionAccess,
  area: {
    id: string;
    localityId?: string | null;
    cityTownId?: string | null;
    districtId: string;
    stateName?: string | null;
  }
): boolean {
  if (access.isSuperAdmin || (access.isGlobal && access.canReadGlobal)) return true;
  return access.scopes.some((s) => {
    if (!s.isActive || !s.canRead) return false;
    if (s.scopeLevel === "GLOBAL") return true;
    if (s.scopeLevel === "STATE" && s.stateName && area.stateName) {
      return s.stateName.toLowerCase() === area.stateName.toLowerCase();
    }
    if (s.scopeLevel === "DISTRICT") return s.districtId === area.districtId;
    if (s.scopeLevel === "TOWN") return Boolean(area.cityTownId && s.townId === area.cityTownId);
    if (s.scopeLevel === "LOCALITY") return Boolean(area.localityId && s.localityId === area.localityId);
    if (s.scopeLevel === "SERVICE_AREA") return s.serviceAreaId === area.id;
    return false;
  });
}

/**
 * Prevents privilege escalation when granting or updating regional administrator scopes.
 */
export async function assertCanAssignRegionScope(
  actorAdminId: string,
  payload: {
    targetAdminId: string;
    scopeLevel: RegionScopeLevel;
    regionRole: RegionRoleType;
    stateId?: string | null;
    stateName?: string | null;
    districtId?: string | null;
    townId?: string | null;
    localityId?: string | null;
    serviceAreaId?: string | null;
    canManagePermissions?: boolean;
  }
): Promise<EffectiveRegionAccess> {
  const actor = await getEffectiveRegionAccess(actorAdminId);

  if (!actor.isSuperAdmin) {
    if (actorAdminId === payload.targetAdminId) {
      throw new RegionPermissionError(
        "Administrators cannot elevate or modify their own region permissions.",
        403,
        "SELF_ESCALATION_FORBIDDEN"
      );
    }
    if (!actor.canManagePermissionsGlobal && !actor.scopes.some((s) => s.canManagePermissions)) {
      throw new RegionPermissionError(
        "You do not have permission to manage regional administrator scopes.",
        403,
        "PERMISSION_MANAGEMENT_FORBIDDEN"
      );
    }
    if (payload.scopeLevel === "GLOBAL" || payload.regionRole === "SUPER_ADMIN") {
      throw new RegionPermissionError(
        "Only Super Admins can assign Global scope or Super Admin region roles.",
        403,
        "ESCALATION_TO_GLOBAL_FORBIDDEN"
      );
    }
    if (payload.canManagePermissions) {
      throw new RegionPermissionError(
        "Only Super Admins can delegate permission-management authority.",
        403,
        "DELEGATION_FORBIDDEN"
      );
    }

    const chain = await resolveTargetChain(payload);
    const coveringActorScopes = actor.scopes.filter(
      (s) =>
        s.canManagePermissions &&
        SCOPE_RANK[s.scopeLevel] > SCOPE_RANK[payload.scopeLevel] &&
        scopeMatchesResolvedChain(s, chain)
    );
    if (coveringActorScopes.length === 0) {
      throw new RegionPermissionError(
        "You can only assign narrower child scopes strictly inside your own authorized region.",
        403,
        "OUTSIDE_ACTOR_SCOPE"
      );
    }
  }

  return actor;
}

export function formatRegionScopeLabel(target: {
  scopeLevel?: string;
  stateName?: string | null;
  districtId?: string | null;
  townId?: string | null;
  localityId?: string | null;
  serviceAreaId?: string | null;
}): string {
  if (!target.scopeLevel || target.scopeLevel === "GLOBAL") return "GLOBAL";
  const parts = [target.scopeLevel];
  if (target.stateName) parts.push(target.stateName);
  if (target.districtId) parts.push(`district:${target.districtId}`);
  if (target.townId) parts.push(`town:${target.townId}`);
  if (target.localityId) parts.push(`locality:${target.localityId}`);
  if (target.serviceAreaId) parts.push(`area:${target.serviceAreaId}`);
  return parts.join(" / ");
}
