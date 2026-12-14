import type { Request, Response, NextFunction } from "express";
import { z } from "zod";
import {
  DOCUMENT_MIME_TYPES,
  IMAGE_MIME_TYPES,
  MAX_FILE_SIZE,
  STORAGE_ERRORS,
} from "../constants/storage.constants.js";

/**
 * Validate Single Image
 */
export const validateSingleImage = (
  req: Request,
  res: Response,
  next: NextFunction
): void => {
  if (!req.file) {
    res.status(400).json({
      success: false,
      message: STORAGE_ERRORS.FILE_REQUIRED,
    });
    return;
  }

  if (!IMAGE_MIME_TYPES.includes(req.file.mimetype)) {
    res.status(400).json({
      success: false,
      message: STORAGE_ERRORS.INVALID_IMAGE,
    });
    return;
  }

  if (req.file.size > MAX_FILE_SIZE.IMAGE) {
    res.status(400).json({
      success: false,
      message: `Image size must be less than ${
        MAX_FILE_SIZE.IMAGE / 1024 / 1024
      } MB.`,
    });
    return;
  }

  next();
};

/**
 * Validate Multiple Images
 */
export const validateMultipleImages = (
  req: Request,
  res: Response,
  next: NextFunction
): void => {
  if (!req.files || !Array.isArray(req.files)) {
    res.status(400).json({
      success: false,
      message: STORAGE_ERRORS.FILE_REQUIRED,
    });
    return;
  }

  for (const file of req.files) {
    if (!IMAGE_MIME_TYPES.includes(file.mimetype)) {
      res.status(400).json({
        success: false,
        message: STORAGE_ERRORS.INVALID_IMAGE,
      });
      return;
    }

    if (file.size > MAX_FILE_SIZE.IMAGE) {
      res.status(400).json({
        success: false,
        message: `One or more images exceed ${
          MAX_FILE_SIZE.IMAGE / 1024 / 1024
        } MB.`,
      });
      return;
    }
  }

  next();
};

/**
 * Validate Document
 */
export const validateDocument = (
  req: Request,
  res: Response,
  next: NextFunction
): void => {
  if (!req.file) {
    res.status(400).json({
      success: false,
      message: STORAGE_ERRORS.FILE_REQUIRED,
    });
    return;
  }

  if (!DOCUMENT_MIME_TYPES.includes(req.file.mimetype)) {
    res.status(400).json({
      success: false,
      message: STORAGE_ERRORS.INVALID_DOCUMENT,
    });
    return;
  }

  if (req.file.size > MAX_FILE_SIZE.DOCUMENT) {
    res.status(400).json({
      success: false,
      message: `Document size must be less than ${
        MAX_FILE_SIZE.DOCUMENT / 1024 / 1024
      } MB.`,
    });
    return;
  }

  next();
};

/**
 * Validate Folder Parameter
 */
/**
 * Role-based Folder Allowlists
 */
const ALL_ALLOWED_FOLDERS = [
  "products",
  "product-gallery",
  "seller-profile",
  "customer-profile",
  "shop-logo",
  "shop-banner",
  "gst-documents",
  "identity-documents",
  "delivery-proof",
  "packing-proof",
  "reviews",
  "categories",
  "banners",
  "branding",
  "delivery-branding",
  "delivery_branding",
  "admin-profile",
  "reports",
  "evidence",
  "support",
  "policies",
  "guidelines",
  "postmortems",
  "appeals",
] as const;

const SELLER_ALLOWED_FOLDERS = new Set<string>([
  "products",
  "product-gallery",
  "seller-profile",
  "shop-logo",
  "shop-banner",
  "gst-documents",
  "identity-documents",
  "packing-proof",
  "delivery-proof",
  "evidence",
  "support",
  "appeals",
]);

const CUSTOMER_ALLOWED_FOLDERS = new Set<string>([
  "customer-profile",
  "products",
  "reviews",
  "reports",
  "evidence",
  "support",
  "appeals",
]);

export const validateFolder = (
  req: Request,
  res: Response,
  next: NextFunction
): void => {
  const { folder } = req.body;

  if (
    !folder ||
    typeof folder !== "string" ||
    !(ALL_ALLOWED_FOLDERS as readonly string[]).includes(folder)
  ) {
    res.status(400).json({
      success: false,
      message: "A valid upload folder is required.",
    });
    return;
  }

  next();
};

export const authorizeStorageFolder = (
  req: Request & { adminId?: string; sellerId?: string; customerId?: string },
  res: Response,
  next: NextFunction
): void => {
  const { folder } = req.body;

  if (req.adminId) {
    next();
    return;
  }

  if (req.sellerId && SELLER_ALLOWED_FOLDERS.has(folder)) {
    next();
    return;
  }

  if (req.customerId && CUSTOMER_ALLOWED_FOLDERS.has(folder)) {
    next();
    return;
  }

  res.status(403).json({
    success: false,
    message: "You are not authorized to upload to this folder.",
  });
};

/**
 * Validate Public ID
 */
export const validatePublicId = (
  req: Request,
  res: Response,
  next: NextFunction
): void => {
  const oldPublicId = req.body?.oldPublicId;
  const directPublicId =
    req.body?.publicId || req.params?.publicId || req.query?.publicId;

  if (
    typeof oldPublicId === "string" &&
    typeof directPublicId === "string" &&
    oldPublicId !== directPublicId
  ) {
    res.status(400).json({
      success: false,
      message: "Mismatched publicId and oldPublicId.",
    });
    return;
  }

  const publicId = oldPublicId || directPublicId;

  if (
    !publicId ||
    typeof publicId !== "string" ||
    publicId.length > 300 ||
    publicId.startsWith("/") ||
    publicId.includes("..") ||
    /\s/.test(publicId)
  ) {
    res.status(400).json({
      success: false,
      message: "A valid publicId is required.",
    });
    return;
  }

  next();
};

export const PresignSchema = z.object({
  filename: z.string().min(1),
  contentType: z.string().min(1).optional(),
});

export const validatePresignRequest = (
  req: Request,
  res: Response,
  next: NextFunction
): void => {
  const result = PresignSchema.safeParse(req.body);

  if (!result.success) {
    res.status(400).json({
      success: false,
      message: result.error.issues.map((e) => e.message).join(", "),
    });
    return;
  }

  next();
};
