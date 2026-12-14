import crypto from "crypto";

const DEFAULT_MOCK_MERCHANT_ID = "MERCHANT_MOCK_123";
const DEFAULT_MOCK_SALT_KEY = "mock_salt_key_123";

const getPhonePeConfig = () => {
    const merchantId = (process.env.PHONEPE_MERCHANT_ID || "").trim();
    const saltKey = (process.env.PHONEPE_SALT_KEY || "").trim();
    const saltIndex = (process.env.PHONEPE_SALT_INDEX || "1").trim();
    const hostUrl = (process.env.PHONEPE_HOST_URL || "https://api-preprod.phonepe.com/apis/hermes").replace(/\/+$/, "");
    const isProduction = (process.env.NODE_ENV || "").toLowerCase() === "production";
    const explicitMock = (process.env.PHONEPE_MOCK || "").toLowerCase() === "true";

    const hasRealCredentials =
        Boolean(merchantId) &&
        Boolean(saltKey) &&
        merchantId !== DEFAULT_MOCK_MERCHANT_ID &&
        saltKey !== DEFAULT_MOCK_SALT_KEY;

    return {
        merchantId: merchantId || DEFAULT_MOCK_MERCHANT_ID,
        saltKey: saltKey || DEFAULT_MOCK_SALT_KEY,
        saltIndex,
        hostUrl,
        isProduction,
        explicitMock,
        hasRealCredentials,
    };
};

/**
 * Verify X-VERIFY signature (`SHA256(rawPayload + saltKey)###saltIndex`) using timing-safe comparison.
 */
export const verifyResponseSignature = (rawBody: string, xVerifyHeader: string | null): boolean => {
    if (!xVerifyHeader) return false;
    const { saltKey, saltIndex } = getPhonePeConfig();
    const [hash, index] = xVerifyHeader.split("###");
    if (!hash || (index && index !== saltIndex)) return false;
    const expected = crypto.createHash("sha256").update(rawBody + saltKey).digest("hex");
    const expectedBuf = Buffer.from(expected, "utf8");
    const actualBuf = Buffer.from(hash, "utf8");
    return expectedBuf.length === actualBuf.length && crypto.timingSafeEqual(expectedBuf, actualBuf);
};

export const verifyCallbackPayload = (
    base64Response: string,
    xVerifyHeader: string | null
): any => {
    if (!base64Response || typeof base64Response !== "string") {
        throw new Error("Missing PhonePe callback payload");
    }
    const { saltKey, saltIndex, isProduction, explicitMock, hasRealCredentials } = getPhonePeConfig();
    if (isProduction && (explicitMock || !hasRealCredentials)) {
        throw new Error("PhonePe callback processing is disabled until valid credentials are configured");
    }
    if (!xVerifyHeader) {
        throw new Error("Missing X-VERIFY signature on PhonePe callback");
    }
    const [hash, index] = xVerifyHeader.split("###");
    if (!hash || (index && index !== saltIndex)) {
        throw new Error("Invalid X-VERIFY header format on PhonePe callback");
    }
    const expected = crypto.createHash("sha256").update(base64Response + saltKey).digest("hex");
    const expectedBuf = Buffer.from(expected, "utf8");
    const actualBuf = Buffer.from(hash, "utf8");
    if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
        throw new Error("PhonePe callback signature verification failed");
    }
    try {
        const decodedJson = Buffer.from(base64Response, "base64").toString("utf8");
        return JSON.parse(decodedJson);
    } catch {
        throw new Error("Malformed PhonePe callback base64 JSON payload");
    }
};

export const createPayment = async (paymentData: {
    amount: number;
    transactionId: string;
    merchantUserId: string;
    redirectUrl?: string;
}) => {
    const { amount, transactionId, merchantUserId, redirectUrl } = paymentData;
    const { merchantId, saltKey, saltIndex, hostUrl, isProduction, hasRealCredentials, explicitMock } = getPhonePeConfig();

    if (isProduction && (explicitMock || !hasRealCredentials)) {
        throw new Error("PhonePe payment gateway is disabled in production until valid merchant credentials are configured");
    }

    const payload = {
        merchantId,
        merchantTransactionId: transactionId,
        merchantUserId,
        amount: Math.round(amount * 100), // in paise
        redirectUrl: redirectUrl || process.env.PAYMENT_CALLBACK_URL || "http://localhost:3000/payment-callback",
        redirectMode: "POST",
        paymentInstrument: {
            type: "PAY_PAGE"
        }
    };

    const base64Payload = Buffer.from(JSON.stringify(payload)).toString("base64");
    const stringToHash = base64Payload + "/pg/v1/pay" + saltKey;
    const sha256 = crypto.createHash("sha256").update(stringToHash).digest("hex");
    const xVerify = `${sha256}###${saltIndex}`;

    return {
        merchantId,
        merchantTransactionId: transactionId,
        redirectUrl: payload.redirectUrl,
        amount,
        xVerify,
        base64Payload,
        gatewayUrl: `${hostUrl}/pg/v1/pay`
    };
};

export const verifyPayment = async (paymentData: { merchantTransactionId: string }) => {
    const { merchantTransactionId } = paymentData;
    const { merchantId, saltKey, saltIndex, hostUrl, isProduction, explicitMock, hasRealCredentials } = getPhonePeConfig();

    if (isProduction && explicitMock) {
        throw new Error("PhonePe mock verification is forbidden in production");
    }

    const useMockMode = !isProduction && (explicitMock || !hasRealCredentials);
    if (useMockMode) {
        return {
            success: true,
            code: "PAYMENT_SUCCESS",
            message: "Payment completed successfully (mock)",
            data: {
                merchantId,
                merchantTransactionId,
                transactionId: `TXN_${merchantTransactionId}`,
                amount: 0,
                state: "COMPLETED",
                responseCode: "SUCCESS"
            }
        };
    }

    if (!hasRealCredentials) {
        throw new Error("PhonePe status check disabled: missing valid merchant credentials");
    }

    const stringToHash = `/pg/v1/status/${merchantId}/${merchantTransactionId}${saltKey}`;
    const sha256 = crypto.createHash("sha256").update(stringToHash).digest("hex");
    const xVerify = `${sha256}###${saltIndex}`;

    const url = `${hostUrl}/pg/v1/status/${merchantId}/${merchantTransactionId}`;

    let response: Response;
    try {
        response = await fetch(url, {
            method: "GET",
            headers: {
                "Content-Type": "application/json",
                "X-VERIFY": xVerify,
                "X-MERCHANT-ID": merchantId,
                "accept": "application/json"
            },
            signal: AbortSignal.timeout(15000),
        });
    } catch (err: any) {
        throw new Error(`PhonePe status API unreachable: ${err.message}`);
    }

    const rawBody = await response.text();

    if (!verifyResponseSignature(rawBody, response.headers.get("x-verify"))) {
        throw new Error("PhonePe status response signature verification failed");
    }

    let parsed: any;
    try {
        parsed = JSON.parse(rawBody);
    } catch {
        throw new Error(`Invalid response from PhonePe status API (HTTP ${response.status})`);
    }

    const data = parsed?.data;

    if (!parsed?.success || !data) {
        return {
            success: false,
            code: parsed?.code || "PAYMENT_NOT_FOUND",
            message: parsed?.message || "Payment not found or not completed",
            data: null
        };
    }

    const stateUpper = String(data.state || data.status || data.responseCode || "").toUpperCase();
    const successState = ["SUCCESS", "COMPLETED", "PAYMENT_SUCCESS"].includes(stateUpper);

    return {
        success: successState,
        code: data.responseCode || data.code || parsed.code,
        message: data.state || data.status || parsed.message,
        data: {
            merchantId,
            merchantTransactionId,
            transactionId: data.transactionId || `TXN_${merchantTransactionId}`,
            amount: data.transactionAmount ?? data.amount ?? 0,
            state: data.state || data.status,
            responseCode: data.responseCode
        }
    };
};

export interface PhonePeRefundResult {
    success: boolean;
    status: "COMPLETED" | "PENDING" | "FAILED";
    code: string;
    message: string;
    data: {
        merchantId: string;
        merchantTransactionId: string;
        transactionId: string | null;
        amount: number;
    };
}

export const refundPayment = async (paymentData: {
    originalTransactionId: string;
    refundTransactionId: string;
    amount: number;
    merchantUserId?: string;
    callbackUrl?: string;
}): Promise<PhonePeRefundResult> => {
    const {
        originalTransactionId,
        refundTransactionId,
        amount,
        merchantUserId = "ATLASBASKET_USER",
        callbackUrl,
    } = paymentData;

    if (!originalTransactionId || !originalTransactionId.trim()) {
        throw new Error("originalTransactionId is required for PhonePe refund");
    }
    if (!refundTransactionId || !refundTransactionId.trim()) {
        throw new Error("refundTransactionId is required for PhonePe refund");
    }
    if (!Number.isFinite(amount) || amount <= 0) {
        throw new Error("Refund amount must be a positive number");
    }

    const { merchantId, saltKey, saltIndex, hostUrl, isProduction, explicitMock, hasRealCredentials } = getPhonePeConfig();

    if (isProduction && explicitMock) {
        throw new Error("Simulated PhonePe refunds (PHONEPE_MOCK=true) are strictly forbidden in production");
    }

    if (!hasRealCredentials) {
        // Explicit mock opt-in is permitted ONLY outside production for offline testing; never fabricate success otherwise.
        if (!isProduction && explicitMock) {
            return {
                success: true,
                status: "PENDING",
                code: "PAYMENT_PENDING",
                message: "Refund initiated in explicit non-production mock mode",
                data: {
                    merchantId,
                    merchantTransactionId: refundTransactionId,
                    transactionId: `MOCK_RFND_${refundTransactionId}`,
                    amount,
                },
            };
        }
        throw new Error(
            "PhonePe refunds are disabled: valid PHONEPE_MERCHANT_ID and PHONEPE_SALT_KEY credentials must be configured"
        );
    }

    const resolvedCallbackUrl =
        callbackUrl ||
        process.env.PAYMENT_REFUND_CALLBACK_URL ||
        (process.env.BACKEND_PUBLIC_URL
            ? `${process.env.BACKEND_PUBLIC_URL.replace(/\/+$/, "")}/api/payment/phonepe/refund-callback`
            : "");

    if (!resolvedCallbackUrl) {
        throw new Error("PhonePe refund disabled: PAYMENT_REFUND_CALLBACK_URL or BACKEND_PUBLIC_URL must be configured");
    }

    const amountPaise = Math.round(amount * 100);
    if (amountPaise < 1) {
        throw new Error("Refund amount in paise must be at least 1");
    }

    const payload = {
        merchantId,
        merchantUserId,
        originalTransactionId: originalTransactionId.trim(),
        merchantTransactionId: refundTransactionId.trim(),
        amount: amountPaise,
        callbackUrl: resolvedCallbackUrl,
    };

    const base64Payload = Buffer.from(JSON.stringify(payload)).toString("base64");
    const stringToHash = base64Payload + "/pg/v1/refund" + saltKey;
    const sha256 = crypto.createHash("sha256").update(stringToHash).digest("hex");
    const xVerify = `${sha256}###${saltIndex}`;

    const url = `${hostUrl}/pg/v1/refund`;

    let response: Response;
    try {
        response = await fetch(url, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "X-VERIFY": xVerify,
                "X-MERCHANT-ID": merchantId,
                "accept": "application/json",
            },
            body: JSON.stringify({ request: base64Payload }),
            signal: AbortSignal.timeout(15000),
        });
    } catch (err: any) {
        throw new Error(`PhonePe refund API unreachable: ${err?.message || "Network error"}`);
    }

    const rawBody = await response.text();

    // Verify gateway response signature if present, or fail closed on invalid signature.
    // PhonePe PG v1 signs HTTP API responses cleanly when X-VERIFY header is sent; require valid X-VERIFY in production.
    const respXVerify = response.headers.get("x-verify");
    if (respXVerify) {
        if (!verifyResponseSignature(rawBody, respXVerify)) {
            throw new Error("PhonePe refund response signature verification failed");
        }
    } else if (isProduction) {
        throw new Error("PhonePe refund response missing required X-VERIFY signature");
    }

    let parsed: any;
    try {
        parsed = JSON.parse(rawBody);
    } catch {
        throw new Error(`Invalid response from PhonePe refund API (HTTP ${response.status})`);
    }

    if (!response.ok || !parsed?.success) {
        throw new Error(
            `PhonePe refund failed (code=${parsed?.code || response.status}): ${parsed?.message || "Gateway rejected refund"}`
        );
    }

    const codeUpper = String(parsed.code || "").toUpperCase();
    const stateUpper = String(parsed.data?.state || "").toUpperCase();

    let status: "COMPLETED" | "PENDING" | "FAILED" = "PENDING";
    if (
        stateUpper === "COMPLETED" ||
        codeUpper === "PAYMENT_SUCCESS" ||
        codeUpper === "SUCCESS"
    ) {
        status = "COMPLETED";
    } else if (
        stateUpper === "FAILED" ||
        codeUpper === "PAYMENT_ERROR" ||
        codeUpper === "PAYMENT_DECLINED"
    ) {
        throw new Error(
            `PhonePe refund rejected cleanly (code=${parsed.code}): ${parsed.message || "Refund failed"}`
        );
    }

    return {
        success: true,
        status,
        code: parsed.code || "PAYMENT_PENDING",
        message: parsed.message || "Refund request submitted to PhonePe",
        data: {
            merchantId,
            merchantTransactionId: parsed.data?.merchantTransactionId || refundTransactionId,
            transactionId: parsed.data?.transactionId || null,
            amount,
        },
    };
};

export const fetchPayment = async (transactionId: string) => {
    return await verifyPayment({ merchantTransactionId: transactionId });
};

export const createOrder = createPayment;
export const verifyPhonePePayment = verifyPayment;
export const refundPhonePePayment = refundPayment;
export const createPhonePeOrder = createPayment;
export const fetchPhonePePayment = fetchPayment;
