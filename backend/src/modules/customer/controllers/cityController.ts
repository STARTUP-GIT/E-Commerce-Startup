import type { Request, Response } from "express";
import { prisma } from "../../../config/prisma.js";

export const getActiveCities = async (req: Request, res: Response) => {
    try {
        const activeStates = await prisma.state.findMany({
            where: { isActive: true },
            select: { name: true },
        });
        const cities = await prisma.city.findMany({
            where: {
                isActive: true,
                maintenanceMode: false,
                launchStatus: "LAUNCHED",
                isCustomerEnabled: true,
                ...(activeStates.length > 0 ? { state: { in: activeStates.map((s) => s.name) } } : {}),
            },
            orderBy: { name: "asc" }
        });
        return res.status(200).json({ cities });
    } catch (error: any) {
        console.error("GET ACTIVE CITIES ERROR:", error);
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};
