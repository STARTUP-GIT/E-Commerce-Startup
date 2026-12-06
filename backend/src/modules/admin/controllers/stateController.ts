import type { Request, Response } from "express";
import { prisma } from "../../../config/prisma.js";
import { invalidatePublicCache } from "../../../middleware/cache.js";
import { LocationConfigService } from "../../../services/location/locationConfig.service.js";

export const createState = async (req: Request, res: Response) => {
    try {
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
                isActive: isActive !== undefined ? !!isActive : true
            }
        });

        invalidatePublicCache();
        const configurationVersion = await LocationConfigService.bumpVersion({
            entityType: "STATE",
            entityId: state.id,
            stateName: state.name,
            reason: "State created",
        });

        return res.status(201).json({ message: "State created successfully", state, configurationVersion });
    } catch (error: any) {
        console.error("CREATE STATE ERROR:", error);
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

export const getStates = async (req: Request, res: Response) => {
    try {
        const states = await prisma.state.findMany({
            orderBy: { name: "asc" }
        });
        return res.status(200).json({ states });
    } catch (error: any) {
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
            data
        });

        invalidatePublicCache();
        const configurationVersion = await LocationConfigService.bumpVersion({
            entityType: "STATE",
            entityId: updated.id,
            stateName: updated.name,
            reason: isActive !== undefined ? `State ${Boolean(isActive) ? "enabled" : "disabled"}` : "State updated",
        });

        try {
            await prisma.locationAuditLog.create({
                data: {
                    adminId: (req as any).adminId || null,
                    entityType: "STATE",
                    entityId: id,
                    action: isActive !== undefined ? (Boolean(isActive) ? "ENABLE_STATE" : "DISABLE_STATE") : "UPDATE_STATE",
                    previousValues: existing,
                    newValues: updated,
                }
            });
        } catch {
            // Non-blocking audit log
        }

        return res.status(200).json({ message: "State updated successfully", state: updated, configurationVersion });
    } catch (error: any) {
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

        await prisma.state.delete({ where: { id } });
        invalidatePublicCache();
        const configurationVersion = await LocationConfigService.bumpVersion({
            entityType: "STATE",
            entityId: id,
            stateName: existing.name,
            reason: "State deleted",
        });
        return res.status(200).json({ message: "State deleted successfully", configurationVersion });
    } catch (error: any) {
        console.error("DELETE STATE ERROR:", error);
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};
