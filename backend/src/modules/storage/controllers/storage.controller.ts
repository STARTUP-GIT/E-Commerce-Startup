import type { Request, Response } from "express";

import storageService from "../services/storage.service.js";
import { prisma } from "../../../config/prisma.js";

import type {
  DeleteFileRequest,
  ReplaceImageRequest,
  UploadFolder,
} from "../types/storage.types.js";

type AuthStorageRequest = Request & {
  adminId?: string;
  sellerId?: string;
  customerId?: string;
};

async function verifyAssetOwnership(
  req: AuthStorageRequest,
  publicId: string
): Promise<boolean> {
  if (!publicId) return false;
  if (req.adminId) return true;

  if (req.sellerId) {
    const [sellerMatch, shopMatch, productMainMatch, productImageMatch, packagingMatch, verificationMatch] =
      await Promise.all([
        prisma.seller.findFirst({
          where: { id: req.sellerId, avatarUrl: { contains: publicId } },
          select: { id: true },
        }),
        prisma.shop.findFirst({
          where: {
            sellerId: req.sellerId,
            OR: [
              { logoUrl: { contains: publicId } },
              { bannerUrl: { contains: publicId } },
            ],
          },
          select: { id: true },
        }),
        prisma.product.findFirst({
          where: {
            sellerId: req.sellerId,
            imageUrl: { contains: publicId },
          },
          select: { id: true },
        }),
        prisma.productImage.findFirst({
          where: {
            url: { contains: publicId },
            product: { sellerId: req.sellerId },
          },
          select: { id: true },
        }),
        prisma.packagingOption.findFirst({
          where: {
            shop: { sellerId: req.sellerId },
            OR: [
              { imagePublicId: publicId },
              { imageUrl: { contains: publicId } },
            ],
          },
          select: { id: true },
        }),
        prisma.sellerVerification.findFirst({
          where: { sellerId: req.sellerId, documentUrl: { contains: publicId } },
          select: { id: true },
        }),
      ]);

    return Boolean(
      sellerMatch ||
        shopMatch ||
        productMainMatch ||
        productImageMatch ||
        packagingMatch ||
        verificationMatch
    );
  }

  if (req.customerId) {
    const [customerMatch, customOrderMatch] = await Promise.all([
      prisma.customer.findFirst({
        where: { id: req.customerId, avatarUrl: { contains: publicId } },
        select: { id: true },
      }),
      prisma.customOrderFile.findFirst({
        where: {
          fileUrl: { contains: publicId },
          customOrder: { customerId: req.customerId },
        },
        select: { id: true },
      }),
    ]);

    return Boolean(customerMatch || customOrderMatch);
  }

  return false;
}

class StorageController {
  /**
   * Upload Single Image
   */
  async uploadImage(req: Request, res: Response) {
    try {
      if (!req.file) {
        return res.status(400).json({
          success: false,
          message: "No image uploaded.",
        });
      }

      const folder = req.body.folder as UploadFolder;

      const uploaded = await storageService.uploadImage(req.file, folder);

      return res.status(200).json({
        success: true,
        message: "Image uploaded successfully.",
        data: uploaded,
      });
    } catch (error: any) {
      console.error("[Storage] Upload Image:", error);

      return res.status(500).json({
        success: false,
        message: "Unable to upload image. Please try again.",
      });
    }
  }

  /**
   * Upload Multiple Images
   */
  async uploadMultipleImages(req: Request, res: Response) {
    try {
      const files = req.files as Express.Multer.File[];

      if (!files || files.length === 0) {
        return res.status(400).json({
          success: false,
          message: "No images uploaded.",
        });
      }

      const folder = req.body.folder as UploadFolder;

      const uploaded = await storageService.uploadMultipleImages(
        files,
        folder
      );

      return res.status(200).json({
        success: true,
        message: "Images uploaded successfully.",
        data: uploaded,
      });
    } catch (error: any) {
      console.error("[Storage] Upload Multiple Images:", error);

      return res.status(500).json({
        success: false,
        message: "Multiple image upload failed. Please try again.",
      });
    }
  }

  /**
   * Upload Document
   */
  async uploadDocument(req: Request, res: Response) {
    try {
      if (!req.file) {
        return res.status(400).json({
          success: false,
          message: "No document uploaded.",
        });
      }

      const folder = req.body.folder as UploadFolder;

      const uploaded = await storageService.uploadDocument(
        req.file,
        folder
      );

      return res.status(200).json({
        success: true,
        message: "Document uploaded successfully.",
        data: uploaded,
      });
    } catch (error: any) {
      console.error("[Storage] Upload Document:", error);

      return res.status(500).json({
        success: false,
        message: "Document upload failed. Please try again.",
      });
    }
  }

  /**
   * Delete Image
   */
  async deleteImage(req: AuthStorageRequest, res: Response) {
    try {
      const body: DeleteFileRequest = req.body;
      const authorized = await verifyAssetOwnership(req, body.publicId);
      if (!authorized) {
        return res.status(403).json({
          success: false,
          message: "You are not authorized to delete this image.",
        });
      }

      const deleted = await storageService.deleteImage(body);

      return res.status(200).json({
        success: true,
        message: "Image deleted successfully.",
        data: deleted,
      });
    } catch (error: any) {
      console.error("[Storage] Delete Image:", error);

      return res.status(500).json({
        success: false,
        message: "Unable to delete image. Please try again.",
      });
    }
  }

  /**
   * Delete Document
   */
  async deleteDocument(req: AuthStorageRequest, res: Response) {
    try {
      const body: DeleteFileRequest = req.body;
      const authorized = await verifyAssetOwnership(req, body.publicId);
      if (!authorized) {
        return res.status(403).json({
          success: false,
          message: "You are not authorized to delete this document.",
        });
      }

      const deleted = await storageService.deleteDocument(body);

      return res.status(200).json({
        success: true,
        message: "Document deleted successfully.",
        data: deleted,
      });
    } catch (error: any) {
      console.error("[Storage] Delete Document:", error);

      return res.status(500).json({
        success: false,
        message: "Unable to delete document. Please try again.",
      });
    }
  }

  /**
   * Replace Image
   */
  async replaceImage(req: AuthStorageRequest, res: Response) {
    try {
      if (!req.file) {
        return res.status(400).json({
          success: false,
          message: "No image uploaded.",
        });
      }

      const rawBody = req.body as ReplaceImageRequest & { publicId?: string };
      const targetPublicId = rawBody.oldPublicId || rawBody.publicId || "";
      const authorized = await verifyAssetOwnership(req, targetPublicId);
      if (!authorized) {
        return res.status(403).json({
          success: false,
          message: "You are not authorized to replace this image.",
        });
      }

      const uploaded = await storageService.replaceImage(req.file, {
        ...rawBody,
        oldPublicId: targetPublicId,
      });

      return res.status(200).json({
        success: true,
        message: "Image replaced successfully.",
        data: uploaded,
      });
    } catch (error: any) {
      console.error("[Storage] Replace Image:", error);

      return res.status(500).json({
        success: false,
        message: "Unable to upload image. Please try again.",
      });
    }
  }

  /**
   * Replace Document
   */
  async replaceDocument(req: AuthStorageRequest, res: Response) {
    try {
      if (!req.file) {
        return res.status(400).json({
          success: false,
          message: "No document uploaded.",
        });
      }

      const rawBody = req.body as ReplaceImageRequest & { publicId?: string };
      const targetPublicId = rawBody.oldPublicId || rawBody.publicId || "";
      const authorized = await verifyAssetOwnership(req, targetPublicId);
      if (!authorized) {
        return res.status(403).json({
          success: false,
          message: "You are not authorized to replace this document.",
        });
      }

      const uploaded = await storageService.replaceDocument(req.file, {
        ...rawBody,
        oldPublicId: targetPublicId,
      });

      return res.status(200).json({
        success: true,
        message: "Document replaced successfully.",
        data: uploaded,
      });
    } catch (error: any) {
      console.error("[Storage] Replace Document:", error);

      return res.status(500).json({
        success: false,
        message: "Unable to replace document. Please try again.",
      });
    }
  }

  async generateUploadUrl(req: Request, res: Response) {
    try {
      const body = req.body as {
        filename: string;
        contentType?: string;
      };

      const presigned = await storageService.generateUploadUrl(
        body.filename,
        body.contentType
      );

      return res.status(200).json({
        success: true,
        message: "Upload URL generated successfully.",
        data: presigned,
      });
    } catch (error: any) {
      console.error("[Storage] Generate Upload URL:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to generate upload URL. Please try again.",
      });
    }
  }
}

export default new StorageController();
