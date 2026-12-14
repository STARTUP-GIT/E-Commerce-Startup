import crypto from "crypto";
import { prisma } from "../../../config/prisma.js";
import * as razorpayService from "./razorpay.service.js";
import * as phonepeService from "./phonepe.service.js";
import { sendPaymentNotification } from "../utils/paymentHelper.js";
import { IndianGstService, roundCurrency } from "../../../services/gst/gst.service.js";
import { RegionalServiceabilityEngine } from "../../../location-platform/serviceability/RegionalServiceabilityEngine.js";
import { canonicalizeDistrictName } from "../../../location-platform/address/AddressResolutionEngine.js";
import { FulfilmentService } from "../../../services/fulfilment/fulfilment.service.js";

// Helper to calculate payment totals (including packaging fees, shipping, platform fee placeholder, and GST)
export const calculateTotals = async (params: {
    customerId: string;
    couponCode?: string;
    packingFees?: { sellerId: string; amount: number }[];
    selectedPackaging?: { packagingOptionId: string; quantity?: number; sellerId?: string }[];
    shippingAddressId?: string;
    buyNow?: { productId: string; productVariantId?: string; quantity: number };
    selectedDeliveryMethod?: string;
}) => {
    const {
        customerId,
        couponCode,
        packingFees = [],
        selectedPackaging = [],
        shippingAddressId,
        buyNow,
        selectedDeliveryMethod
    } = params;

    let cart: any = null;
    if (buyNow) {
        const qty = Number(buyNow.quantity);
        if (!Number.isInteger(qty) || qty < 1 || qty > 1000) {
            throw new Error("Quantity must be an integer between 1 and 1000");
        }
        const product = await prisma.product.findUnique({
            where: { id: buyNow.productId },
            include: {
                seller: {
                    include: {
                        shop: true,
                        addresses: true
                    }
                }
            }
        });
        if (!product) {
            throw new Error(`Product not found`);
        }

        let productVariant = null;
        if (buyNow.productVariantId) {
            productVariant = await prisma.productVariant.findUnique({
                where: { id: buyNow.productVariantId }
            });
            if (!productVariant || productVariant.productId !== product.id) {
                throw new Error(`Product variant not found for this product`);
            }
        }

        cart = {
            id: "temp_buy_now_cart",
            customerId,
            items: [
                {
                    id: "temp_buy_now_item",
                    productId: buyNow.productId,
                    productVariantId: buyNow.productVariantId || null,
                    quantity: qty,
                    product,
                    productVariant
                }
            ]
        };
    } else {
        cart = await prisma.cart.findUnique({
            where: { customerId },
            include: {
                items: {
                    include: {
                        product: {
                            include: {
                                seller: {
                                    include: {
                                        shop: true,
                                        addresses: true
                                    }
                                }
                            }
                        },
                        productVariant: true
                    }
                }
            }
        });
    }

    let shippingAddressRecord: any = null;
    let shippingCity = "";
    if (shippingAddressId) {
        shippingAddressRecord = await prisma.customerAddress.findUnique({
            where: { id: shippingAddressId }
        });
        if (!shippingAddressRecord || shippingAddressRecord.customerId !== customerId) {
            throw new Error("Shipping address not found");
        }
    } else if (customerId) {
        shippingAddressRecord = await prisma.customerAddress.findFirst({
            where: { customerId, isDefault: true }
        }) || await prisma.customerAddress.findFirst({
            where: { customerId }
        });
    }

    if (shippingAddressRecord) {
        const address = shippingAddressRecord;
        shippingCity = canonicalizeDistrictName(address.district || address.city, address.city).toLowerCase();

        // Verify shipping location is serviceable using the authoritative RegionalServiceabilityEngine (coordinates first!)
        const serviceabilityResult = await RegionalServiceabilityEngine.check({
            state: address.state,
            district: address.district || address.city,
            city: address.city,
            locality: address.locality || address.area || undefined,
            pincode: address.postalCode,
            latitude: address.latitude != null ? Number(address.latitude) : undefined,
            longitude: address.longitude != null ? Number(address.longitude) : undefined,
            originalLatitude: address.originalLatitude != null ? Number(address.originalLatitude) : undefined,
            originalLongitude: address.originalLongitude != null ? Number(address.originalLongitude) : undefined,
            accuracyMeters: address.accuracyMeters != null ? Math.round(Number(address.accuracyMeters)) : null,
            placeId: address.placeId || undefined,
            source: address.locationSource || "SAVED_ADDRESS",
            userRole: "CUSTOMER",
            appSource: "CHECKOUT_PAYMENT_SERVICE",
        });

        if (!serviceabilityResult.serviceable) {
            throw new Error(serviceabilityResult.message || `Delivery is not currently available at your location (${address.city || address.district}, ${address.state}).`);
        }
    }

    if (!cart || cart.items.length === 0) {
        throw new Error("Cart is empty");
    }

    let productSubtotal = 0;
    const sellerSubtotals = new Map<string, number>();
    const sellerShopMap = new Map<string, any>();

    for (const item of cart.items) {
        const product = item.product;
        if (product.isDeleted || product.status !== "ACTIVE") {
            throw new Error(`Product '${product.name}' is no longer active.`);
        }

        const seller = product.seller;
        if (seller.isBanned || seller.status !== "ACTIVE") {
            throw new Error(`Seller of product '${product.name}' is not approved or is banned.`);
        }

        if (!seller.shop || seller.shop.status !== "APPROVED") {
            throw new Error(`Shop of product '${product.name}' is inactive.`);
        }

        if (seller.shop.isOnline === false) {
            throw new Error(`Shop '${seller.shop.name}' is currently offline and not accepting orders. Please remove items from this shop to proceed.`);
        }

        // Verify seller shop city matches shipping city
        const shopAddress = seller.addresses?.[0];
        if (!shopAddress) {
            throw new Error(`Seller shop address not found for product '${product.name}'`);
        }
        const shopCity = canonicalizeDistrictName(shopAddress.district || shopAddress.city, shopAddress.city).toLowerCase();

        const sellerStateRecord = await prisma.state.findFirst({
            where: { name: { equals: shopAddress.state.trim(), mode: "insensitive" as const }, isActive: true }
        });
        if (!sellerStateRecord) {
            throw new Error(`Shop of product '${product.name}' is located in an inactive state: ${shopAddress.state}`);
        }

        const activeShopCity = await prisma.city.findFirst({
            where: {
                state: { equals: sellerStateRecord.name, mode: "insensitive" as const },
                OR: [
                    { name: { equals: shopAddress.city.trim(), mode: "insensitive" as const } },
                    ...(shopAddress.district ? [{ name: { equals: shopAddress.district.trim(), mode: "insensitive" as const } }] : []),
                ],
                isActive: true
            }
        });
        if (!activeShopCity) {
            throw new Error(`Shop of product '${product.name}' is located in an inactive region: ${shopAddress.city || shopAddress.district}`);
        }

        if (shippingCity && shopCity !== shippingCity) {
            throw new Error(`Orders and deliveries are only allowed within the same city/district. Shop location '${shopAddress.district || shopAddress.city}' does not match shipping location.`);
        }

        sellerShopMap.set(seller.id, seller.shop);

        if (product.fulfilmentType === "MADE_TO_ORDER") {
            if (product.maxConcurrentOrders && product.maxConcurrentOrders > 0) {
                if (product.activeProductionOrders + item.quantity > product.maxConcurrentOrders) {
                    throw new Error(`Production capacity limit reached for Made to Order product '${product.name}' (${product.activeProductionOrders}/${product.maxConcurrentOrders} in production). Please try again later.`);
                }
            }
        } else {
            let availableStock = product.stockQuantity;
            if (item.productVariant) {
                if (!item.productVariant.isActive) {
                    throw new Error(`Product variant '${item.productVariant.name}' is inactive.`);
                }
                availableStock = item.productVariant.stockQuantity;
            }

            if (availableStock < item.quantity) {
                throw new Error(`Insufficient stock for product '${product.name}'. Available: ${availableStock}, requested: ${item.quantity}.`);
            }
        }

        const price = item.productVariant ? Number(item.productVariant.price) : Number(product.price);
        const itemTotal = price * item.quantity;
        productSubtotal += itemTotal;

        const currentSellerSubtotal = sellerSubtotals.get(seller.id) || 0;
        sellerSubtotals.set(seller.id, currentSellerSubtotal + itemTotal);
    }

    // 2. Determine and calculate Packaging Fees dynamically from Packaging Catalogue or fallback to legacy Shop configuration
    let packingFeeTotal = 0;
    const validatedPackingFeesBySeller = new Map<string, number>();
    const packagingSnapshotsList: Array<{
        packagingOptionId: string | null;
        name: string;
        price: number;
        quantity: number;
        totalFee: number;
        imageUrl: string | null;
        isOptional: boolean;
        sellerId: string;
        shopId: string;
    }> = [];
    const availablePackagingList: Array<{
        id: string;
        shopId: string;
        shopName: string;
        name: string;
        description: string | null;
        price: number;
        imageUrl: string | null;
        type: string | null;
        isOptional: boolean;
    }> = [];

    for (const sellerId of sellerSubtotals.keys()) {
        const shop = sellerShopMap.get(sellerId);
        if (!shop) {
            validatedPackingFeesBySeller.set(sellerId, 0);
            continue;
        }

        let sellerPackingFee = 0;

        // Query active approved packaging catalogue options for this shop
        const approvedOptions = await prisma.packagingOption.findMany({
            where: {
                shopId: shop.id,
                status: "APPROVED",
                isActive: true
            }
        });

        if (approvedOptions.length > 0) {
            // Find products in cart for this seller
            const sellerItems = cart.items.filter((item: any) => item.product?.sellerId === sellerId);
            const sellerProductIds = sellerItems.map((item: any) => item.productId);
            const sellerCategoryIds = sellerItems.map((item: any) => item.product?.categoryId).filter(Boolean);

            for (const option of approvedOptions) {
                // Check if this option applies to items in cart
                const appliesToProduct = option.applicableProductIds.length === 0 || 
                    option.applicableProductIds.some((pid: string) => sellerProductIds.includes(pid));
                const appliesToCategory = option.applicableCategoryIds.length === 0 || 
                    option.applicableCategoryIds.some((cid: string) => sellerCategoryIds.includes(cid));

                if (!appliesToProduct && !appliesToCategory) {
                    continue;
                }

                availablePackagingList.push({
                    id: option.id,
                    shopId: shop.id,
                    shopName: shop.name,
                    name: option.name,
                    description: option.description || null,
                    price: Number(option.price) || 0,
                    imageUrl: option.imageUrl || null,
                    type: option.type || null,
                    isOptional: option.isOptional,
                });

                if (!option.isOptional) {
                    // Mandatory packaging: automatically added and disclosed
                    const optPrice = Number(option.price) || 0;
                    const optQty = 1;
                    const itemFee = roundCurrency(optPrice * optQty);
                    sellerPackingFee += itemFee;
                    packagingSnapshotsList.push({
                        packagingOptionId: option.id,
                        name: option.name,
                        price: optPrice,
                        quantity: optQty,
                        totalFee: itemFee,
                        imageUrl: option.imageUrl || null,
                        isOptional: false,
                        sellerId,
                        shopId: shop.id
                    });
                } else {
                    // Optional packaging: customer must have selected it
                    const selected = selectedPackaging.find(sp => sp.packagingOptionId === option.id);
                    if (selected) {
                        const optPrice = Number(option.price) || 0;
                        const rawOptQty = selected.quantity === undefined ? 1 : Number(selected.quantity);
                        if (!Number.isInteger(rawOptQty) || rawOptQty < 1 || rawOptQty > 100) {
                            throw new Error(`Invalid packaging quantity for '${option.name}'`);
                        }
                        const optQty = rawOptQty;
                        const itemFee = roundCurrency(optPrice * optQty);
                        sellerPackingFee += itemFee;
                        packagingSnapshotsList.push({
                            packagingOptionId: option.id,
                            name: option.name,
                            price: optPrice,
                            quantity: optQty,
                            totalFee: itemFee,
                            imageUrl: option.imageUrl || null,
                            isOptional: true,
                            sellerId,
                            shopId: shop.id
                        });
                    }
                }
            }
        } else {
            // Backward compatibility fallback to legacy single maximum fee
            if (shop.packingFeeApprovalStatus === "APPROVED" && (shop.packingFeeEnabled || shop.enablePackingFee)) {
                const rawAmount = Number(shop.packingFeeAmount) || 0;
                const maxApproved = shop.packingFeeApprovedMaxAmount !== null && shop.packingFeeApprovedMaxAmount !== undefined
                    ? Number(shop.packingFeeApprovedMaxAmount)
                    : rawAmount;
                sellerPackingFee = Math.max(0, Math.min(rawAmount, maxApproved));
            }
        }

        sellerPackingFee = roundCurrency(sellerPackingFee);
        validatedPackingFeesBySeller.set(sellerId, sellerPackingFee);
        packingFeeTotal += sellerPackingFee;
    }
    packingFeeTotal = roundCurrency(packingFeeTotal);

    // 3. Shipping charges (0 if Seller Delivery is selected)
    const uniqueSellersCount = sellerSubtotals.size;
    let shippingTotal = 0;
    const isSellerFulfilled = selectedDeliveryMethod === "SELF_DELIVERY" || selectedDeliveryMethod === "SELLER_DELIVERY";
    if (!isSellerFulfilled) {
        shippingTotal = uniqueSellersCount > 0 ? 10 + (uniqueSellersCount - 1) * 5 : 0;
    }

    // 4. Coupon discount
    let discountTotal = 0;
    let isFreeShipping = false;
    let appliedCoupon = null;

    if (couponCode?.trim()) {
        const coupon = await prisma.coupon.findUnique({
            where: { code: couponCode.trim() }
        });

        if (coupon && coupon.isActive) {
            const now = new Date();
            const startsOk = !coupon.startsAt || coupon.startsAt <= now;
            const expiresOk = !coupon.expiresAt || coupon.expiresAt >= now;
            const minOk = !coupon.minOrderAmount || productSubtotal >= Number(coupon.minOrderAmount);
            const usageOk = coupon.usageLimit === null || coupon.usageCount < coupon.usageLimit;

            const customerUsageCount = await prisma.couponUsage.count({
                where: { couponId: coupon.id, customerId }
            });
            const custLimitOk = customerUsageCount < coupon.perCustomerLimit;

            if (startsOk && expiresOk && minOk && usageOk && custLimitOk) {
                appliedCoupon = coupon;
                if (coupon.discountType === "PERCENTAGE") {
                    let discount = productSubtotal * (Number(coupon.discountValue) / 100);
                    if (coupon.maxDiscount && discount > Number(coupon.maxDiscount)) {
                        discount = Number(coupon.maxDiscount);
                    }
                    discountTotal = Math.min(discount, productSubtotal);
                } else if (coupon.discountType === "FIXED_AMOUNT") {
                    discountTotal = Math.min(Number(coupon.discountValue), productSubtotal);
                } else if (coupon.discountType === "FREE_SHIPPING") {
                    isFreeShipping = true;
                }
            }
        }
    }

    if (isFreeShipping) {
        shippingTotal = 0;
    }

    // 5. Platform Fee Control (from authoritative database Settings)
    let platformFeeTotal = 10;
    let isFeeEnabled = true;

    try {
        const settingsRow = await prisma.marketplaceSetting.findUnique({ where: { id: 1 } });
        if (settingsRow && settingsRow.data) {
            const data = settingsRow.data as any;

            isFeeEnabled = data.platformFeeEnabled !== false;
            if (!isFeeEnabled) {
                platformFeeTotal = 0;
            } else if (typeof data.platformFee === 'number') {
                platformFeeTotal = Math.max(0, data.platformFee);
            } else if (data.platformFee && typeof data.platformFee.fixedAmount === 'number') {
                platformFeeTotal = Math.max(0, data.platformFee.fixedAmount);
            }
        }
    } catch (e) {
        console.error("Error reading platform settings, using defaults:", e);
    }

    // 6. Indian GST Architecture Calculation (Central Service)
    const effectiveAddress = shippingAddressRecord || { state: "Karnataka", country: "India" };
    const gstBreakdown = await IndianGstService.calculateOrderGst({
        cartItems: cart.items,
        shippingAddress: effectiveAddress,
        platformFeeAmount: platformFeeTotal,
        platformFeeEnabled: isFeeEnabled,
        deliveryFeeAmount: shippingTotal
    });

    const subtotalAfterDiscount = Math.max(0, productSubtotal - discountTotal);
    const grandTotal = roundCurrency(gstBreakdown.grandTotal - discountTotal + packingFeeTotal);

    return {
        cart,
        productSubtotal,
        discountTotal,
        subtotal: subtotalAfterDiscount,
        packingFeeTotal,
        shippingTotal,
        platformFeeTotal: isFeeEnabled ? platformFeeTotal : 0,
        gstPercentage: gstBreakdown.platformFeeGstRate,
        gstAmount: gstBreakdown.totalTaxAmount,
        grandTotal,
        appliedCoupon,
        sellerSubtotals,
        validatedPackingFeesBySeller,
        gstBreakdown,
        packagingSnapshots: packagingSnapshotsList,
        availablePackaging: availablePackagingList
    };
};

export const createPayment = async (paymentData: {
    customerId: string;
    shippingAddressId: string;
    billingAddressId?: string;
    couponCode?: string;
    packingFees?: { sellerId: string; amount: number }[];
    selectedPackaging?: { packagingOptionId: string; quantity?: number; sellerId?: string }[];
    buyNow?: { productId: string; productVariantId?: string; quantity: number };
}) => {
    const { customerId, shippingAddressId, couponCode, packingFees, selectedPackaging, buyNow } = paymentData;

    // 1. Calculate totals dynamically
    const totals = await calculateTotals({ customerId, couponCode, packingFees, selectedPackaging, shippingAddressId, buyNow });

    const receipt = `RCPT_${Date.now()}`;
    const gateway = process.env.PAYMENT_GATEWAY || "RAZORPAY";

    // 2. Delegate to respective gateway
    if (gateway === "RAZORPAY") {
        const order = await razorpayService.createPayment({
            amount: totals.grandTotal,
            currency: "INR",
            receipt
        });
        return {
            gateway,
            gatewayOrderId: order.id,
            amount: totals.grandTotal,
            currency: "INR",
            totals
        };
    } else if (gateway === "PHONEPE") {
        const order = await phonepeService.createPayment({
            amount: totals.grandTotal,
            transactionId: receipt,
            merchantUserId: customerId
        });
        return {
            gateway,
            gatewayOrderId: order.merchantTransactionId,
            amount: totals.grandTotal,
            currency: "INR",
            totals,
            phonepeDetails: order
        };
    }

    throw new Error("Unsupported payment gateway");
};

export const verifyPayment = async (paymentData: {
    customerId: string;
    shippingAddressId: string;
    billingAddressId?: string;
    couponCode?: string;
    packingFees?: { sellerId: string; amount: number }[];
    selectedPackaging?: { packagingOptionId: string; quantity?: number; sellerId?: string }[];
    buyNow?: { productId: string; productVariantId?: string; quantity: number };
    selectedDeliveryMethod?: string;
    // Gateway payload
    razorpayOrderId?: string;
    razorpayPaymentId?: string;
    razorpaySignature?: string;
    merchantTransactionId?: string;
}) => {
    const {
        customerId,
        shippingAddressId,
        billingAddressId,
        couponCode,
        packingFees,
        selectedPackaging,
        buyNow,
        selectedDeliveryMethod,
        razorpayOrderId,
        razorpayPaymentId,
        razorpaySignature,
        merchantTransactionId
    } = paymentData;

    const gateway = process.env.PAYMENT_GATEWAY || "RAZORPAY";

    // 1. Verify Gateway Signature
    let isValid = false;
    if (gateway === "RAZORPAY") {
        if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
            throw new Error("Missing Razorpay verification parameters");
        }
        isValid = await razorpayService.verifyPayment({
            razorpayOrderId,
            razorpayPaymentId,
            razorpaySignature
        });
    } else if (gateway === "PHONEPE") {
        if (!merchantTransactionId) {
            throw new Error("Missing PhonePe verification parameters");
        }
        const verifyResponse = await phonepeService.verifyPayment({ merchantTransactionId });
        isValid = verifyResponse.success;
    }

    if (!isValid) {
        throw new Error("Payment signature verification failed");
    }

    const gatewayOrderId = gateway === "RAZORPAY" ? razorpayOrderId : merchantTransactionId;
    const gatewayPaymentId = gateway === "RAZORPAY" ? razorpayPaymentId : `TXN_${merchantTransactionId}`;
    const gatewaySignature = gateway === "RAZORPAY" ? razorpaySignature : "PHONEPE_VERIFIED";

    // Prevent duplicate verification
    const existingPayment = await prisma.payment.findUnique({
        where: { gatewayPaymentId }
    });

    if (existingPayment) {
        throw new Error("Payment has already been processed and verified");
    }

    if (billingAddressId) {
        const billingAddr = await prisma.customerAddress.findUnique({
            where: { id: billingAddressId },
            select: { customerId: true }
        });
        if (!billingAddr || billingAddr.customerId !== customerId) {
            throw new Error("Billing address not found");
        }
    }

    // 2. Re-calculate totals and check stock levels

    const totals = await calculateTotals({ customerId, couponCode, packingFees, selectedPackaging, shippingAddressId, buyNow, selectedDeliveryMethod });
    const {
        cart,
        productSubtotal,
        discountTotal,
        packingFeeTotal,
        shippingTotal,
        platformFeeTotal,
        gstPercentage,
        gstAmount,
        grandTotal,
        appliedCoupon,
        sellerSubtotals,
        validatedPackingFeesBySeller,
        gstBreakdown
    } = totals;

    // 3. Atomically write the orders, reduce stock, clear cart
    const finalOrder = await prisma.$transaction(async (tx) => {
        const orderNumber = `ORD_${Date.now()}_${Math.floor(1000 + Math.random() * 9000)}`;

        // Create main Order
        const order = await tx.order.create({
            data: {
                orderNumber,
                customerId,
                shippingAddressId,
                billingAddressId: billingAddressId || null,
                couponId: appliedCoupon?.id || null,
                status: "CONFIRMED",
                paymentMethod: "RAZORPAY",
                selectedDeliveryMethod: selectedDeliveryMethod || "ATLASBASKET_DELIVERY",
                subtotal: productSubtotal,
                shippingTotal,
                taxTotal: gstBreakdown ? gstBreakdown.totalTaxAmount : gstAmount,
                discountTotal,
                packingFeeTotal,
                platformFeeTotal: platformFeeTotal > 0 ? platformFeeTotal : null,
                grandTotal,
                currency: "INR",
                placedAt: new Date(),
                placeOfSupplyState: gstBreakdown?.placeOfSupplyState || "Karnataka",
                placeOfSupplyCode: gstBreakdown?.placeOfSupplyCode || "29",
                isInterState: gstBreakdown?.isInterState || false,
                productCgstAmount: gstBreakdown?.productCgstTotal || 0,
                productSgstAmount: gstBreakdown?.productSgstTotal || 0,
                productIgstAmount: gstBreakdown?.productIgstTotal || 0,
                platformFeeCgstAmount: gstBreakdown?.platformFeeCgstAmount || 0,
                platformFeeSgstAmount: gstBreakdown?.platformFeeSgstAmount || 0,
                platformFeeIgstAmount: gstBreakdown?.platformFeeIgstAmount || 0,
                gstBreakdownSnapshot: gstBreakdown ? (gstBreakdown as any) : undefined
            }
        });

        // Create SellerOrders and OrderItems
        const createdSellerOrdersMap = new Map<string, string>();
        for (const [sellerId, sellerSubtotal] of sellerSubtotals.entries()) {
            const sellerPackingFee = validatedPackingFeesBySeller.get(sellerId) || 0;
            const sCalc = gstBreakdown?.sellers.find((s: any) => s.sellerId === sellerId);
            const sellerTax = sCalc ? sCalc.totalTaxAmount : ((sellerSubtotal + sellerPackingFee) * gstPercentage) / 100;

            const seller = cart.items.find((item: any) => item.product.sellerId === sellerId)!.product.seller;
            const pickupSellerAddressId = seller.shop?.defaultPickupAddressId
                || seller.addresses?.find((a: any) => a.id === seller.shop?.defaultPickupAddressId)?.id
                || seller.addresses?.find((a: any) => a.type === "PICKUP" && a.isDefault)?.id
                || seller.addresses?.find((a: any) => a.type === "PICKUP")?.id
                || seller.addresses?.[0]?.id;

            if (!pickupSellerAddressId) {
                throw new Error(`Seller does not have a registered pickup address.`);
            }

            const shop = seller.shop;
            const commissionPercent = shop && shop.commissionPercentage !== null && shop.commissionPercentage !== undefined 
                ? Number(shop.commissionPercentage) 
                : 10.0;
            const platformCommission = sCalc ? sCalc.platformCommission : sellerSubtotal * (commissionPercent / 100);
            const sellerEarnings = sCalc ? (sCalc.sellerEarnings + sellerPackingFee) : (sellerSubtotal - platformCommission + sellerPackingFee);
            const sellerInvoiceNumber = IndianGstService.generateInvoiceNumber("INV-SEL-", Date.now() % 1000000);

            // Calculate overall seller order target readiness date based on items
            const sellerItems = cart.items.filter((item: any) => item.product.sellerId === sellerId);
            const sellerReadiness = FulfilmentService.calculateOrderReadiness(new Date(), sellerItems.map((i: any) => i.product));

            const sellerOrder = await tx.sellerOrder.create({
                data: {
                    orderId: order.id,
                    sellerId,
                    pickupSellerAddressId,
                    status: "PENDING",
                    paymentMethod: "RAZORPAY",
                    selectedDeliveryMethod: selectedDeliveryMethod || "ATLASBASKET_DELIVERY",
                    subtotal: sellerSubtotal,
                    shippingAmount: shippingTotal / sellerSubtotals.size, // Distribute shipping charges equally
                    taxAmount: sellerTax,
                    packingFee: sellerPackingFee,
                    platformFee: null,
                    platformCommission,
                    sellerEarnings,
                    deliveryMode: (selectedDeliveryMethod === "SELF_DELIVERY" || selectedDeliveryMethod === "SELLER_DELIVERY") ? "SELF" : shop.deliveryMode,
                    isInterState: sCalc?.isInterState || false,
                    cgstAmount: sCalc?.cgstAmount || 0,
                    sgstAmount: sCalc?.sgstAmount || 0,
                    igstAmount: sCalc?.igstAmount || 0,
                    tcsCgstAmount: sCalc?.tcsCgstAmount || 0,
                    tcsSgstAmount: sCalc?.tcsSgstAmount || 0,
                    tcsIgstAmount: sCalc?.tcsIgstAmount || 0,
                    totalTcsAmount: sCalc?.totalTcsAmount || 0,
                    commissionGstAmount: sCalc?.commissionGstAmount || 0,
                    invoiceNumber: sellerInvoiceNumber,
                    readyByAt: sellerReadiness.targetReadyDate,
                    targetReadyDate: sellerReadiness.targetReadyDate,
                }
            });
            createdSellerOrdersMap.set(sellerId, sellerOrder.id);

            // Create items under this SellerOrder and reduce stock or reserve capacity
            for (const item of sellerItems) {
                const price = item.productVariant ? Number(item.productVariant.price) : Number(item.product.price);
                const total = price * item.quantity;
                const itemCalc = sCalc?.items.find((i: any) => i.productId === item.productId && (!item.productVariantId || i.productVariantId === item.productVariantId));
                const itemReadiness = FulfilmentService.calculateItemReadiness(new Date(), item.product);

                await tx.orderItem.create({
                    data: {
                        sellerOrderId: sellerOrder.id,
                        productId: item.productId,
                        productVariantId: item.productVariantId || null,
                        productName: item.product.name,
                        productSku: item.productVariant?.sku || item.product.sku || "GENERIC",
                        quantity: item.quantity,
                        unitPrice: price,
                        totalPrice: total,
                        taxableValue: itemCalc?.taxLine.taxableValue ?? total,
                        taxAmount: itemCalc?.taxLine.totalTax ?? 0,
                        hsnCode: itemCalc?.hsnCode || null,
                        taxRate: itemCalc?.taxLine.rate ?? 0,
                        cgstRate: itemCalc?.taxLine.cgstRate ?? 0,
                        cgstAmount: itemCalc?.taxLine.cgstAmount ?? 0,
                        sgstRate: itemCalc?.taxLine.sgstRate ?? 0,
                        sgstAmount: itemCalc?.taxLine.sgstAmount ?? 0,
                        igstRate: itemCalc?.taxLine.igstRate ?? 0,
                        igstAmount: itemCalc?.taxLine.igstAmount ?? 0,
                        isTaxInclusive: itemCalc?.isTaxInclusive ?? false,
                        fulfilmentType: item.product.fulfilmentType || "READY_TO_SHIP",
                        minPrepDays: item.product.minPrepDays ?? null,
                        maxPrepDays: item.product.maxPrepDays ?? null,
                        prepTimeType: item.product.prepTimeType ?? "BUSINESS_DAYS",
                        productionNotes: item.product.productionNotes ?? null,
                        estimatedReadyDate: itemReadiness.maxReadyDate,
                    }
                });

                // Reduce stock or track capacity safely
                if (item.product.fulfilmentType === "MADE_TO_ORDER") {
                    if (item.product.maxConcurrentOrders && item.product.maxConcurrentOrders > 0) {
                        const updated = await tx.product.updateMany({
                            where: {
                                id: item.productId,
                                activeProductionOrders: { lte: item.product.maxConcurrentOrders - item.quantity }
                            },
                            data: {
                                activeProductionOrders: { increment: item.quantity }
                            }
                        });
                        if (updated.count === 0) {
                            throw new Error(`Production capacity limit reached for Made to Order product '${item.product.name}'`);
                        }
                    }
                } else {
                    if (item.productVariantId) {
                        const updated = await tx.productVariant.updateMany({
                            where: { id: item.productVariantId, stockQuantity: { gte: item.quantity } },
                            data: { stockQuantity: { decrement: item.quantity } }
                        });
                        if (updated.count === 0) {
                            throw new Error(`Insufficient stock for product variant '${item.productVariant?.name || 'GENERIC'}'`);
                        }
                    } else {
                        const updated = await tx.product.updateMany({
                            where: { id: item.productId, stockQuantity: { gte: item.quantity } },
                            data: { stockQuantity: { decrement: item.quantity } }
                        });
                        if (updated.count === 0) {
                            throw new Error(`Insufficient stock for product '${item.product.name}'`);
                        }
                    }
                }
            }

            // Create timeline event for SellerOrder
            await tx.orderTimelineEvent.create({
                data: {
                    entityType: "SELLER_ORDER",
                    sellerOrderId: sellerOrder.id,
                    orderId: order.id,
                    status: "PENDING",
                    title: "Order Placed",
                    description: "Order placed successfully with the seller."
                }
            });
        }

        // Record TCS under Section 52 into ledger
        if (gstBreakdown?.sellers) {
            for (const s of gstBreakdown.sellers) {
                if (s.isTcsApplicable && s.totalTcsAmount > 0) {
                    await tx.gstTcsLedger.create({
                        data: {
                            sellerId: s.sellerId,
                            sellerOrderId: createdSellerOrdersMap.get(s.sellerId) || null,
                            orderId: order.id,
                            transactionType: "COLLECTION",
                            taxPeriodMonth: new Date().toISOString().slice(0, 7),
                            taxableSupplyValue: s.taxableAmount,
                            isInterState: s.isInterState,
                            placeOfSupplyStateCode: s.placeOfSupplyCode,
                            cgstTcsRate: s.tcsCgstRate,
                            cgstTcsAmount: s.tcsCgstAmount,
                            sgstTcsRate: s.tcsSgstRate,
                            sgstTcsAmount: s.tcsSgstAmount,
                            igstTcsRate: s.tcsIgstRate,
                            igstTcsAmount: s.tcsIgstAmount,
                            totalTcsAmount: s.totalTcsAmount,
                            remittedStatus: "PENDING"
                        }
                    });
                }
            }
        }

        // Create immutable OrderPackagingSnapshot records
        for (const snap of totals.packagingSnapshots || []) {
            const sOrderId = createdSellerOrdersMap.get(snap.sellerId);
            await tx.orderPackagingSnapshot.create({
                data: {
                    orderId: order.id,
                    sellerOrderId: sOrderId || null,
                    packagingOptionId: snap.packagingOptionId || null,
                    name: snap.name,
                    price: snap.price,
                    quantity: snap.quantity,
                    totalFee: snap.totalFee,
                    imageUrl: snap.imageUrl || null,
                    isOptional: snap.isOptional
                }
            });
        }

        const invoiceNumber = IndianGstService.generateInvoiceNumber("INV-AB-", Date.now() % 1000000);
        await tx.payment.create({
            data: {
                orderId: order.id,
                customerId,
                amount: grandTotal,
                currency: "INR",
                status: "COMPLETED",
                method: gateway === "RAZORPAY" ? "RAZORPAY" : "UPI",
                gatewayPaymentId,
                gatewayOrderId,
                gatewaySignature,
                packingFee: packingFeeTotal,
                shippingCharge: shippingTotal,
                gstPercentage: gstBreakdown ? gstBreakdown.platformFeeGstRate : gstPercentage,
                gstAmount: gstBreakdown ? gstBreakdown.totalTaxAmount : gstAmount,
                platformFee: platformFeeTotal > 0 ? platformFeeTotal : null,
                invoiceNumber,
                paidAt: new Date()
            }
        });

        // Increment coupon usage atomically
        if (appliedCoupon) {
            const couponWhere: any = { id: appliedCoupon.id };
            if (appliedCoupon.usageLimit !== null) {
                couponWhere.usageCount = { lt: appliedCoupon.usageLimit };
            }
            const couponUpdated = await tx.coupon.updateMany({
                where: couponWhere,
                data: { usageCount: { increment: 1 } }
            });
            if (couponUpdated.count !== 1) {
                throw new Error("Coupon usage limit reached");
            }
            await tx.couponUsage.create({
                data: {
                    couponId: appliedCoupon.id,
                    customerId,
                    orderId: order.id,
                    discountApplied: discountTotal,
                    usedAt: new Date()
                }
            });
        }

        // Clear Cart
        if (!buyNow) {
            await tx.cartItem.deleteMany({
                where: { cartId: cart.id }
            });
        }

        // Create timeline event for main Order
        await tx.orderTimelineEvent.create({
            data: {
                entityType: "ORDER",
                orderId: order.id,
                status: "CONFIRMED",
                title: "Payment Verified",
                description: "Customer payment was successfully verified and order is created."
            }
        });

        return { ...order, invoiceNumber };
    });

    // Notify Customer
    sendPaymentNotification({
        recipientId: customerId,
        recipientType: "CUSTOMER",
        type: "PAYMENT_SUCCESS",
        title: "Payment Successful",
        body: `Your payment of INR ${grandTotal.toFixed(2)} was successful. Invoice: ${finalOrder.invoiceNumber}`
    }).catch(err => console.error("Customer notify error:", err));

    // Notify Sellers
    for (const sellerId of sellerSubtotals.keys()) {
        sendPaymentNotification({
            recipientId: sellerId,
            recipientType: "SELLER",
            type: "ORDER_PLACED",
            title: "New Order Placed",
            body: `A new order (${finalOrder.orderNumber}) has been placed by a customer.`
        }).catch(err => console.error("Seller notify error:", err));
    }

    return finalOrder;
};

export const refundPayment = async (paymentData: {
    paymentId: string;
    amount?: number;
    idempotencyKey?: string;
    initiatedByAdminId?: string;
}) => {
    const { paymentId, amount, idempotencyKey, initiatedByAdminId } = paymentData;

    const payment = await prisma.payment.findUnique({
        where: { id: paymentId },
        include: {
            order: { select: { id: true, customerId: true } }
        }
    });

    if (!payment || !payment.orderId || !payment.customerId) {
        throw new Error("Completed payment record not found");
    }

    if (payment.order && payment.order.customerId !== payment.customerId) {
        throw new Error("Payment transaction ownership mismatch");
    }

    const previousStatus = payment.status;
    if (previousStatus !== "COMPLETED" && previousStatus !== "PARTIALLY_REFUNDED") {
        throw new Error("Payment is not eligible for refund (must be COMPLETED or PARTIALLY_REFUNDED)");
    }

    const totalPaid = Number(payment.amount);
    const alreadyRefunded = Number(payment.refundAmount || 0);
    const remainingRefundable = Number((totalPaid - alreadyRefunded).toFixed(2));
    if (remainingRefundable <= 0) {
        throw new Error("Payment has already been fully refunded");
    }

    const refundValue = amount !== undefined ? Number(amount) : remainingRefundable;
    if (!Number.isFinite(refundValue) || refundValue <= 0 || refundValue > remainingRefundable) {
        throw new Error(`Refund amount must be between 0.01 and ${remainingRefundable}`);
    }

    const existingMeta =
        payment.metadata && typeof payment.metadata === "object" && !Array.isArray(payment.metadata)
            ? (payment.metadata as Record<string, any>)
            : {};

    if (idempotencyKey && existingMeta.lastRefundIdempotencyKey === idempotencyKey && existingMeta.phonepeRefund) {
        return existingMeta.phonepeRefund;
    }

    // Atomically claim the payment for refunding so concurrent refund requests cannot double-refund
    const claimed = await prisma.payment.updateMany({
        where: { id: paymentId, status: previousStatus },
        data: { status: "REFUND_PENDING" }
    });
    if (claimed.count !== 1) {
        throw new Error("Payment has already been refunded or is currently being refunded");
    }

    const gateway = (process.env.PAYMENT_GATEWAY || "RAZORPAY").toUpperCase();

    try {
        if (gateway === "RAZORPAY") {
            if (!payment.gatewayPaymentId) {
                throw new Error("Missing gateway payment ID");
            }
            const refund = await razorpayService.refundPayment({
                paymentId: payment.gatewayPaymentId,
                amount: refundValue
            });

            const newRefundTotal = Number((alreadyRefunded + refundValue).toFixed(2));
            await prisma.payment.update({
                where: { id: paymentId },
                data: {
                    status: newRefundTotal < totalPaid ? "PARTIALLY_REFUNDED" : "REFUNDED",
                    refundAmount: newRefundTotal,
                    refundedAt: new Date(),
                    metadata: {
                        ...existingMeta,
                        lastRefundIdempotencyKey: idempotencyKey || existingMeta.lastRefundIdempotencyKey,
                        razorpayRefund: {
                            refundId: refund.id,
                            paymentId: refund.paymentId,
                            amount: refundValue,
                            status: refund.status,
                            initiatedByAdminId: initiatedByAdminId || null,
                            initiatedAt: new Date().toISOString(),
                        },
                    },
                }
            });

            return refund;
        } else if (gateway === "PHONEPE") {
            const originalTxId = payment.gatewayOrderId || payment.gatewayPaymentId;
            if (!originalTxId) {
                throw new Error("Missing PhonePe gateway transaction ID");
            }

            const refundTransactionId = idempotencyKey
                ? `RFND_${crypto
                      .createHash("sha256")
                      .update(`${payment.id}:${idempotencyKey}`)
                      .digest("hex")
                      .slice(0, 24)}`
                : `RFND_${payment.id.slice(-10)}_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;

            const refund = await phonepeService.refundPayment({
                originalTransactionId: originalTxId,
                refundTransactionId,
                merchantUserId: payment.customerId,
                amount: refundValue,
            });

            const isImmediatelyCompleted = refund.status === "COMPLETED";
            const newRefundTotal = isImmediatelyCompleted
                ? Number((alreadyRefunded + refundValue).toFixed(2))
                : alreadyRefunded;
            const nextStatus = isImmediatelyCompleted
                ? newRefundTotal < totalPaid
                    ? "PARTIALLY_REFUNDED"
                    : "REFUNDED"
                : "REFUND_PENDING";

            await prisma.payment.update({
                where: { id: paymentId },
                data: {
                    status: nextStatus,
                    refundAmount: newRefundTotal,
                    ...(isImmediatelyCompleted ? { refundedAt: new Date() } : {}),
                    metadata: {
                        ...existingMeta,
                        lastRefundIdempotencyKey: idempotencyKey || existingMeta.lastRefundIdempotencyKey,
                        phonepeRefund: {
                            refundTransactionId: refund.data.merchantTransactionId,
                            gatewayRefundId: refund.data.transactionId,
                            originalTransactionId: originalTxId,
                            requestedAmount: refundValue,
                            pendingAmount: isImmediatelyCompleted ? 0 : refundValue,
                            status: refund.status,
                            code: refund.code,
                            initiatedByAdminId: initiatedByAdminId || null,
                            initiatedAt: new Date().toISOString(),
                            ...(isImmediatelyCompleted ? { completedAt: new Date().toISOString() } : {}),
                        },
                    },
                }
            });

            await prisma.orderTimelineEvent.create({
                data: {
                    entityType: "PAYMENT",
                    orderId: payment.orderId,
                    paymentId: payment.id,
                    status: nextStatus,
                    title: isImmediatelyCompleted ? "PhonePe Refund Completed" : "PhonePe Refund Initiated",
                    description: `Refund ${refund.data.merchantTransactionId} for INR ${refundValue.toFixed(2)} (${refund.code}).`,
                },
            }).catch(() => {});

            return refund;
        }
        throw new Error("Unsupported payment gateway");
    } catch (err) {
        // Restore previous refundable status if gateway refund call failed before completing
        await prisma.payment.updateMany({
            where: { id: paymentId, status: "REFUND_PENDING" },
            data: { status: previousStatus }
        }).catch(() => {});
        throw err;
    }
};

export const reconcilePhonePeRefund = async (params: {
    paymentId?: string;
    refundTransactionId?: string;
    decodedCallback?: any;
}) => {
    const { paymentId, refundTransactionId, decodedCallback } = params;

    let callbackData = decodedCallback;
    const txIdFromCallback =
        callbackData?.data?.merchantTransactionId ||
        refundTransactionId;

    if (!paymentId && !txIdFromCallback) {
        throw new Error("paymentId or refundTransactionId is required to reconcile PhonePe refund");
    }

    let payment = paymentId
        ? await prisma.payment.findUnique({ where: { id: paymentId } })
        : null;

    if (!payment && txIdFromCallback) {
        const pendingPayments = await prisma.payment.findMany({
            where: { status: "REFUND_PENDING" },
            take: 100,
        });
        payment =
            pendingPayments.find((p) => {
                const meta = p.metadata as Record<string, any> | null;
                return meta?.phonepeRefund?.refundTransactionId === txIdFromCallback;
            }) || null;
    }

    if (!payment) {
        throw new Error("Pending PhonePe refund payment record not found");
    }

    if (payment.status === "REFUNDED") {
        return { status: "REFUNDED", paymentId: payment.id, alreadyReconciled: true };
    }

    if (payment.status !== "REFUND_PENDING") {
        throw new Error(`Payment ${payment.id} is in status ${payment.status}, not REFUND_PENDING`);
    }

    const existingMeta =
        payment.metadata && typeof payment.metadata === "object" && !Array.isArray(payment.metadata)
            ? (payment.metadata as Record<string, any>)
            : {};
    const phonepeMeta = existingMeta.phonepeRefund || {};
    const targetRefundTxId = txIdFromCallback || phonepeMeta.refundTransactionId;

    if (!targetRefundTxId) {
        throw new Error("No PhonePe refundTransactionId recorded on payment");
    }

    if (!callbackData) {
        callbackData = await phonepeService.verifyPayment({ merchantTransactionId: targetRefundTxId });
    }

    const codeUpper = String(callbackData?.code || "").toUpperCase();
    const stateUpper = String(callbackData?.data?.state || callbackData?.data?.status || "").toUpperCase();

    const isSuccess =
        callbackData?.success === true &&
        ["COMPLETED", "PAYMENT_SUCCESS", "SUCCESS"].includes(stateUpper || codeUpper);
    const isFailed =
        callbackData?.success === false ||
        ["FAILED", "PAYMENT_ERROR", "PAYMENT_DECLINED"].includes(stateUpper || codeUpper);

    if (isSuccess) {
        const pendingAmount = Number(phonepeMeta.pendingAmount ?? phonepeMeta.requestedAmount ?? 0);
        const alreadyRefunded = Number(payment.refundAmount || 0);
        const totalPaid = Number(payment.amount);
        const nextRefundTotal = Number(Math.min(totalPaid, alreadyRefunded + pendingAmount).toFixed(2));
        const finalStatus = nextRefundTotal < totalPaid ? "PARTIALLY_REFUNDED" : "REFUNDED";

        await prisma.payment.update({
            where: { id: payment.id },
            data: {
                status: finalStatus,
                refundAmount: nextRefundTotal,
                refundedAt: new Date(),
                metadata: {
                    ...existingMeta,
                    phonepeRefund: {
                        ...phonepeMeta,
                        gatewayRefundId: callbackData?.data?.transactionId || phonepeMeta.gatewayRefundId || null,
                        pendingAmount: 0,
                        status: "COMPLETED",
                        code: callbackData?.code || "PAYMENT_SUCCESS",
                        completedAt: new Date().toISOString(),
                    },
                },
            },
        });

        await prisma.orderTimelineEvent.create({
            data: {
                entityType: "PAYMENT",
                orderId: payment.orderId,
                paymentId: payment.id,
                status: finalStatus,
                title: "PhonePe Refund Reconciled",
                description: `Refund ${targetRefundTxId} confirmed completed by PhonePe.`,
            },
        }).catch(() => {});

        return { status: finalStatus, paymentId: payment.id, refundTransactionId: targetRefundTxId };
    }

    if (isFailed) {
        const alreadyRefunded = Number(payment.refundAmount || 0);
        const restoredStatus = alreadyRefunded > 0 ? "PARTIALLY_REFUNDED" : "COMPLETED";
        await prisma.payment.update({
            where: { id: payment.id },
            data: {
                status: restoredStatus,
                failureReason: `PhonePe refund failed: ${callbackData?.code || stateUpper}`,
                metadata: {
                    ...existingMeta,
                    phonepeRefund: {
                        ...phonepeMeta,
                        status: "FAILED",
                        code: callbackData?.code || stateUpper,
                        failedAt: new Date().toISOString(),
                    },
                },
            },
        });
        return { status: restoredStatus, paymentId: payment.id, refundFailed: true };
    }

    return { status: "REFUND_PENDING", paymentId: payment.id, code: callbackData?.code || "PAYMENT_PENDING" };
};

export const processCodPayment = async (paymentData: {
    customerId: string;
    shippingAddressId: string;
    billingAddressId?: string;
    couponCode?: string;
    packingFees?: { sellerId: string; amount: number }[];
    selectedPackaging?: { packagingOptionId: string; quantity?: number; sellerId?: string }[];
    buyNow?: { productId: string; productVariantId?: string; quantity: number };
    selectedDeliveryMethod?: string;
}) => {
    const {
        customerId,
        shippingAddressId,
        billingAddressId,
        couponCode,
        packingFees,
        selectedPackaging,
        buyNow,
        selectedDeliveryMethod = "PORTAL_DELIVERY"
    } = paymentData;

    // Check if COD is enabled globally
    const codSetting = await prisma.paymentMethodSetting.findUnique({
        where: { code: "COD" }
    });

    if (codSetting && !codSetting.enabled) {
        throw new Error("Cash on Delivery is currently disabled by administrator.");
    }

    if (billingAddressId) {
        const billingAddr = await prisma.customerAddress.findUnique({
            where: { id: billingAddressId },
            select: { customerId: true }
        });
        if (!billingAddr || billingAddr.customerId !== customerId) {
            throw new Error("Billing address not found");
        }
    }

    const totals = await calculateTotals({ customerId, couponCode, packingFees, selectedPackaging, shippingAddressId, buyNow, selectedDeliveryMethod });
    const {
        cart,
        productSubtotal,
        discountTotal,
        packingFeeTotal,
        shippingTotal,
        platformFeeTotal,
        gstPercentage,
        gstAmount,
        grandTotal,
        appliedCoupon,
        sellerSubtotals,
        validatedPackingFeesBySeller,
        gstBreakdown
    } = totals;

    const finalOrder = await prisma.$transaction(async (tx) => {
        const orderNumber = `ORD_${Date.now()}_${Math.floor(1000 + Math.random() * 9000)}`;

        const order = await tx.order.create({
            data: {
                orderNumber,
                customerId,
                shippingAddressId,
                billingAddressId: billingAddressId || null,
                couponId: appliedCoupon?.id || null,
                status: "PENDING_CONFIRMATION",
                paymentMethod: "COD",
                selectedDeliveryMethod: selectedDeliveryMethod || "ATLASBASKET_DELIVERY",
                subtotal: productSubtotal,
                shippingTotal,
                taxTotal: gstBreakdown ? gstBreakdown.totalTaxAmount : gstAmount,
                discountTotal,
                packingFeeTotal,
                platformFeeTotal: platformFeeTotal > 0 ? platformFeeTotal : null,
                grandTotal,
                currency: "INR",
                placedAt: new Date(),
                placeOfSupplyState: gstBreakdown?.placeOfSupplyState || "Karnataka",
                placeOfSupplyCode: gstBreakdown?.placeOfSupplyCode || "29",
                isInterState: gstBreakdown?.isInterState || false,
                productCgstAmount: gstBreakdown?.productCgstTotal || 0,
                productSgstAmount: gstBreakdown?.productSgstTotal || 0,
                productIgstAmount: gstBreakdown?.productIgstTotal || 0,
                platformFeeCgstAmount: gstBreakdown?.platformFeeCgstAmount || 0,
                platformFeeSgstAmount: gstBreakdown?.platformFeeSgstAmount || 0,
                platformFeeIgstAmount: gstBreakdown?.platformFeeIgstAmount || 0,
                gstBreakdownSnapshot: gstBreakdown ? (gstBreakdown as any) : undefined
            }
        });

        const createdSellerOrdersMap = new Map<string, string>();
        for (const [sellerId, sellerSubtotal] of sellerSubtotals.entries()) {
            const sellerPackingFee = validatedPackingFeesBySeller.get(sellerId) || 0;
            const sCalc = gstBreakdown?.sellers.find((s: any) => s.sellerId === sellerId);
            const sellerTax = sCalc ? sCalc.totalTaxAmount : ((sellerSubtotal + sellerPackingFee) * gstPercentage) / 100;

            const seller = cart.items.find((item: any) => item.product.sellerId === sellerId)!.product.seller;
            const pickupSellerAddressId = seller.shop?.defaultPickupAddressId
                || seller.addresses?.find((a: any) => a.id === seller.shop?.defaultPickupAddressId)?.id
                || seller.addresses?.find((a: any) => a.type === "PICKUP" && a.isDefault)?.id
                || seller.addresses?.find((a: any) => a.type === "PICKUP")?.id
                || seller.addresses?.[0]?.id;

            if (!pickupSellerAddressId) {
                throw new Error(`Seller does not have a registered pickup address.`);
            }

            const shop = seller.shop;
            const commissionPercent = shop && shop.commissionPercentage !== null && shop.commissionPercentage !== undefined 
                ? Number(shop.commissionPercentage) 
                : 10.0;
            const platformCommission = sCalc ? sCalc.platformCommission : sellerSubtotal * (commissionPercent / 100);
            const sellerEarnings = sCalc ? (sCalc.sellerEarnings + sellerPackingFee) : (sellerSubtotal - platformCommission + sellerPackingFee);
            const sellerInvoiceNumber = IndianGstService.generateInvoiceNumber("INV-SEL-", Date.now() % 1000000);

            // Calculate overall seller order target readiness date based on items
            const sellerItems = cart.items.filter((item: any) => item.product.sellerId === sellerId);
            const sellerReadiness = FulfilmentService.calculateOrderReadiness(new Date(), sellerItems.map((i: any) => i.product));

            const sellerOrder = await tx.sellerOrder.create({
                data: {
                    orderId: order.id,
                    sellerId,
                    pickupSellerAddressId,
                    status: "PENDING",
                    paymentMethod: "COD",
                    selectedDeliveryMethod: selectedDeliveryMethod || "ATLASBASKET_DELIVERY",
                    subtotal: sellerSubtotal,
                    shippingAmount: shippingTotal / sellerSubtotals.size,
                    taxAmount: sellerTax,
                    packingFee: sellerPackingFee,
                    platformFee: null,
                    platformCommission,
                    sellerEarnings,
                    deliveryMode: (selectedDeliveryMethod === "SELF_DELIVERY" || selectedDeliveryMethod === "SELLER_DELIVERY") ? "SELF" : shop.deliveryMode,
                    isInterState: sCalc?.isInterState || false,
                    cgstAmount: sCalc?.cgstAmount || 0,
                    sgstAmount: sCalc?.sgstAmount || 0,
                    igstAmount: sCalc?.igstAmount || 0,
                    tcsCgstAmount: sCalc?.tcsCgstAmount || 0,
                    tcsSgstAmount: sCalc?.tcsSgstAmount || 0,
                    tcsIgstAmount: sCalc?.tcsIgstAmount || 0,
                    totalTcsAmount: sCalc?.totalTcsAmount || 0,
                    commissionGstAmount: sCalc?.commissionGstAmount || 0,
                    invoiceNumber: sellerInvoiceNumber,
                    readyByAt: sellerReadiness.targetReadyDate,
                    targetReadyDate: sellerReadiness.targetReadyDate,
                }
            });
            createdSellerOrdersMap.set(sellerId, sellerOrder.id);

            for (const item of sellerItems) {
                const price = item.productVariant ? Number(item.productVariant.price) : Number(item.product.price);
                const total = price * item.quantity;
                const itemCalc = sCalc?.items.find((i: any) => i.productId === item.productId && (!item.productVariantId || i.productVariantId === item.productVariantId));
                const itemReadiness = FulfilmentService.calculateItemReadiness(new Date(), item.product);

                await tx.orderItem.create({
                    data: {
                        sellerOrderId: sellerOrder.id,
                        productId: item.productId,
                        productVariantId: item.productVariantId || null,
                        productName: item.product.name,
                        productSku: item.productVariant?.sku || item.product.sku || "GENERIC",
                        quantity: item.quantity,
                        unitPrice: price,
                        totalPrice: total,
                        taxableValue: itemCalc?.taxLine.taxableValue ?? total,
                        taxAmount: itemCalc?.taxLine.totalTax ?? 0,
                        hsnCode: itemCalc?.hsnCode || null,
                        taxRate: itemCalc?.taxLine.rate ?? 0,
                        cgstRate: itemCalc?.taxLine.cgstRate ?? 0,
                        cgstAmount: itemCalc?.taxLine.cgstAmount ?? 0,
                        sgstRate: itemCalc?.taxLine.sgstRate ?? 0,
                        sgstAmount: itemCalc?.taxLine.sgstAmount ?? 0,
                        igstRate: itemCalc?.taxLine.igstRate ?? 0,
                        igstAmount: itemCalc?.taxLine.igstAmount ?? 0,
                        isTaxInclusive: itemCalc?.isTaxInclusive ?? false,
                        fulfilmentType: item.product.fulfilmentType || "READY_TO_SHIP",
                        minPrepDays: item.product.minPrepDays ?? null,
                        maxPrepDays: item.product.maxPrepDays ?? null,
                        prepTimeType: item.product.prepTimeType ?? "BUSINESS_DAYS",
                        productionNotes: item.product.productionNotes ?? null,
                        estimatedReadyDate: itemReadiness.maxReadyDate,
                    }
                });

                // Reduce stock or track capacity safely
                if (item.product.fulfilmentType === "MADE_TO_ORDER") {
                    if (item.product.maxConcurrentOrders && item.product.maxConcurrentOrders > 0) {
                        const updated = await tx.product.updateMany({
                            where: {
                                id: item.productId,
                                activeProductionOrders: { lte: item.product.maxConcurrentOrders - item.quantity }
                            },
                            data: {
                                activeProductionOrders: { increment: item.quantity }
                            }
                        });
                        if (updated.count === 0) {
                            throw new Error(`Production capacity limit reached for Made to Order product '${item.product.name}'`);
                        }
                    }
                } else {
                    if (item.productVariantId) {
                        const updated = await tx.productVariant.updateMany({
                            where: { id: item.productVariantId, stockQuantity: { gte: item.quantity } },
                            data: { stockQuantity: { decrement: item.quantity } }
                        });
                        if (updated.count === 0) {
                            throw new Error(`Insufficient stock for product variant '${item.productVariant?.name || 'GENERIC'}'`);
                        }
                    } else {
                        const updated = await tx.product.updateMany({
                            where: { id: item.productId, stockQuantity: { gte: item.quantity } },
                            data: { stockQuantity: { decrement: item.quantity } }
                        });
                        if (updated.count === 0) {
                            throw new Error(`Insufficient stock for product '${item.product.name}'`);
                        }
                    }
                }
            }

            await tx.orderTimelineEvent.create({
                data: {
                    entityType: "SELLER_ORDER",
                    sellerOrderId: sellerOrder.id,
                    orderId: order.id,
                    status: "PENDING",
                    title: "COD Order Placed",
                    description: "Cash on delivery order placed successfully."
                }
            });
        }

        // Record TCS under Section 52 into ledger
        if (gstBreakdown?.sellers) {
            for (const s of gstBreakdown.sellers) {
                if (s.isTcsApplicable && s.totalTcsAmount > 0) {
                    await tx.gstTcsLedger.create({
                        data: {
                            sellerId: s.sellerId,
                            sellerOrderId: createdSellerOrdersMap.get(s.sellerId) || null,
                            orderId: order.id,
                            transactionType: "COLLECTION",
                            taxPeriodMonth: new Date().toISOString().slice(0, 7),
                            taxableSupplyValue: s.taxableAmount,
                            isInterState: s.isInterState,
                            placeOfSupplyStateCode: s.placeOfSupplyCode,
                            cgstTcsRate: s.tcsCgstRate,
                            cgstTcsAmount: s.tcsCgstAmount,
                            sgstTcsRate: s.tcsSgstRate,
                            sgstTcsAmount: s.tcsSgstAmount,
                            igstTcsRate: s.tcsIgstRate,
                            igstTcsAmount: s.tcsIgstAmount,
                            totalTcsAmount: s.totalTcsAmount,
                            remittedStatus: "PENDING"
                        }
                    });
                }
            }
        }

        // Create immutable OrderPackagingSnapshot records
        for (const snap of totals.packagingSnapshots || []) {
            const sOrderId = createdSellerOrdersMap.get(snap.sellerId);
            await tx.orderPackagingSnapshot.create({
                data: {
                    orderId: order.id,
                    sellerOrderId: sOrderId || null,
                    packagingOptionId: snap.packagingOptionId || null,
                    name: snap.name,
                    price: snap.price,
                    quantity: snap.quantity,
                    totalFee: snap.totalFee,
                    imageUrl: snap.imageUrl || null,
                    isOptional: snap.isOptional
                }
            });
        }

        const invoiceNumber = IndianGstService.generateInvoiceNumber("INV-AB-", Date.now() % 1000000);
        await tx.payment.create({
            data: {
                orderId: order.id,
                customerId,
                amount: grandTotal,
                currency: "INR",
                status: "PENDING_COD",
                method: "COD",
                gatewayPaymentId: `COD_${Date.now()}`,
                gatewayOrderId: orderNumber,
                packingFee: packingFeeTotal,
                shippingCharge: shippingTotal,
                gstPercentage: gstBreakdown ? gstBreakdown.platformFeeGstRate : gstPercentage,
                gstAmount: gstBreakdown ? gstBreakdown.totalTaxAmount : gstAmount,
                platformFee: platformFeeTotal > 0 ? platformFeeTotal : null,
                invoiceNumber
            }
        });

        if (appliedCoupon) {
            await tx.coupon.update({
                where: { id: appliedCoupon.id },
                data: { usageCount: { increment: 1 } }
            });
            await tx.couponUsage.create({
                data: {
                    couponId: appliedCoupon.id,
                    customerId,
                    orderId: order.id,
                    discountApplied: discountTotal,
                    usedAt: new Date()
                }
            });
        }

        if (!buyNow) {
            await tx.cartItem.deleteMany({
                where: { cartId: cart.id }
            });
        }

        await tx.orderTimelineEvent.create({
            data: {
                entityType: "ORDER",
                orderId: order.id,
                status: "PENDING_CONFIRMATION",
                title: "COD Order Placed",
                description: "Order placed using Cash on Delivery. Payment pending confirmation upon delivery."
            }
        });

        return { ...order, invoiceNumber };
    });

    sendPaymentNotification({
        recipientId: customerId,
        recipientType: "CUSTOMER",
        type: "ORDER_PLACED",
        title: "Order Placed (COD)",
        body: `Your Cash on Delivery order of INR ${grandTotal.toFixed(2)} was placed. Order Number: ${finalOrder.orderNumber}`
    }).catch(err => console.error("Customer notify error:", err));

    for (const sellerId of sellerSubtotals.keys()) {
        sendPaymentNotification({
            recipientId: sellerId,
            recipientType: "SELLER",
            type: "ORDER_PLACED",
            title: "New COD Order Placed",
            body: `A new Cash on Delivery order (${finalOrder.orderNumber}) has been placed.`
        }).catch(err => console.error("Seller notify error:", err));
    }

    return finalOrder;
};