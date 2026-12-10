import type { Request, Response } from "express";
import { prisma } from "../../../config/prisma.js";
import { invalidatePublicCache } from "../../../middleware/cache.js";
import { LocationConfigService } from "../../../services/location/locationConfig.service.js";
import {
    assertRegionAccess,
    canAccessStateSync,
    getEffectiveRegionAccess,
    RegionPermissionError,
} from "../services/regionScopeService.js";

async function recordStateAudit(req: Request, entityId: string, action: string, prevVal: any, nextVal: any, stateName: string, version?: number) {
    try {
        const adminId = (req as any).adminId || null;
        let adminEmail: string | null = null;
        let adminName: string | null = null;
        if (adminId) {
            const admin = await prisma.admin.findUnique({ where: { id: adminId }, select: { email: true, firstName: true, lastName: true } });
            if (admin) {
                adminEmail = admin.email;
                adminName = `${admin.firstName} ${admin.lastName || ""}`.trim();
            }
        }
        await (prisma.locationAuditLog as any).create({
            data: {
                adminId,
                adminEmail,
                adminName,
                entityType: "STATE",
                entityId,
                action,
                previousValues: prevVal ? JSON.parse(JSON.stringify(prevVal)) : null,
                newValues: nextVal ? JSON.parse(JSON.stringify(nextVal)) : null,
                regionScope: `STATE / ${stateName}`,
                reason: typeof req.body?.reason === "string" ? req.body.reason.trim() : null,
                ...(version !== undefined ? { configurationVersion: version } : {}),
            },
        });
    } catch {
        // Non-blocking audit
    }
}

export const createState = async (req: Request, res: Response) => {
    try {
        await assertRegionAccess((req as any).adminId, {}, "WRITE");

        const { name, isActive } = req.body;
        if (!name?.trim()) {
            return res.status(400).json({ message: "State name is required" });
        }

        const normalized = name.trim();
        const existing = await prisma.state.findUnique({ where: { name: normalized } });
        if (existing) {
            return res.status(400).json({ message: "State already exists" });
        }

        const state = await prisma.state.create({
            data: {
                name: normalized,
                isActive: isActive !== undefined ? !!isActive : true,
            },
        });

        invalidatePublicCache();
        const configurationVersion = await LocationConfigService.bumpVersion({
            entityType: "STATE",
            entityId: state.id,
            stateName: state.name,
            reason: req.body?.reason || "State created",
        });

        await recordStateAudit(req, state.id, "CREATE_STATE", null, state, state.name, configurationVersion);

        return res.status(201).json({ message: "State created successfully", state, configurationVersion });
    } catch (error: any) {
        if (error instanceof RegionPermissionError) {
            return res.status(error.statusCode).json({ message: error.message, code: error.code });
        }
        console.error("CREATE STATE ERROR:", error);
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

export const getStates = async (req: Request, res: Response) => {
    try {
        const access = await getEffectiveRegionAccess((req as any).adminId);
        const states = await prisma.state.findMany({
            orderBy: { name: "asc" },
        });
        const visibleStates = states.filter((s) => canAccessStateSync(access, s));
        return res.status(200).json({ states: visibleStates });
    } catch (error: any) {
        if (error instanceof RegionPermissionError) {
            return res.status(error.statusCode).json({ message: error.message, code: error.code });
        }
        console.error("GET STATES ERROR:", error);
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

export const updateState = async (req: Request, res: Response) => {
    try {
        const id = req.params.id as string;
        const { name, isActive } = req.body;

        if (!id) {
            return res.status(400).json({ message: "State ID is required" });
        }

        const existing = await prisma.state.findUnique({ where: { id } });
        if (!existing) {
            return res.status(404).json({ message: "State not found" });
        }

        await assertRegionAccess((req as any).adminId, { stateId: id, stateName: existing.name }, "WRITE");

        const data: any = {};
        if (name?.trim()) {
            const normalized = name.trim();
            const duplicate = await prisma.state.findFirst({ where: { name: normalized, NOT: { id } } });
            if (duplicate) {
                return res.status(400).json({ message: "Another state with this name already exists" });
            }
            data.name = normalized;
        }

        if (isActive !== undefined) {
            data.isActive = !!isActive;
        }

        const updated = await prisma.state.update({
            where: { id },
            data,
        });

        invalidatePublicCache();
        const configurationVersion = await LocationConfigService.bumpVersion({
            entityType: "STATE",
            entityId: updated.id,
            stateName: updated.name,
            reason: req.body?.reason || (isActive !== undefined ? `State ${Boolean(isActive) ? "enabled" : "disabled"}` : "State updated"),
        });

        await recordStateAudit(
            req,
            id,
            isActive !== undefined ? (Boolean(isActive) ? "ENABLE_STATE" : "DISABLE_STATE") : "UPDATE_STATE",
            existing,
            updated,
            updated.name,
            configurationVersion
        );

        return res.status(200).json({ message: "State updated successfully", state: updated, configurationVersion });
    } catch (error: any) {
        if (error instanceof RegionPermissionError) {
            return res.status(error.statusCode).json({ message: error.message, code: error.code });
        }
        console.error("UPDATE STATE ERROR:", error);
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

export const deleteState = async (req: Request, res: Response) => {
    try {
        const id = req.params.id as string;
        if (!id) {
            return res.status(400).json({ message: "State ID is required" });
        }

        const existing = await prisma.state.findUnique({ where: { id } });
        if (!existing) {
            return res.status(404).json({ message: "State not found" });
        }

        await assertRegionAccess((req as any).adminId, { stateId: id, stateName: existing.name }, "WRITE");

        await prisma.state.delete({ where: { id } });
        invalidatePublicCache();
        const configurationVersion = await LocationConfigService.bumpVersion({
            entityType: "STATE",
            entityId: id,
            stateName: existing.name,
            reason: req.body?.reason || "State deleted",
        });

        await recordStateAudit(req, id, "DELETE_STATE", existing, null, existing.name, configurationVersion);

        return res.status(200).json({ message: "State deleted successfully", configurationVersion });
    } catch (error: any) {
        if (error instanceof RegionPermissionError) {
            return res.status(error.statusCode).json({ message: error.message, code: error.code });
        }
        console.error("DELETE STATE ERROR:", error);
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};
