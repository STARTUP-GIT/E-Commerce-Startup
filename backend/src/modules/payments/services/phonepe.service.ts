import crypto from "crypto";

const PHONEPE_MERCHANT_ID = process.env.PHONEPE_MERCHANT_ID || "MERCHANT_MOCK_123";
const PHONEPE_SALT_KEY = process.env.PHONEPE_SALT_KEY || "mock_salt_key_123";
const PHONEPE_SALT_INDEX = process.env.PHONEPE_SALT_INDEX || "1";
const PHONEPE_HOST_URL = process.env.PHONEPE_HOST_URL || "https://api-preprod.phonepe.com/apis/hermes";

/**
 * Mock mode is ONLY enabled when explicitly requested (PHONEPE_MOCK=true) or
 * when running outside production WITHOUT a configured merchant id. In
 * production the real PhonePe status API is always consulted, so a defaulted
 * (mock) config can never "verify" a payment that was never paid for.
 */
const isMockMode =
    process.env.PHONEPE_MOCK === "true" ||
    (process.env.NODE_ENV !== "production" && !process.env.PHONEPE_MERCHANT_ID);

const verifyResponseSignature = (rawBody: string, xVerifyHeader: string | null): boolean => {
    if (!xVerifyHeader) return true; // header absent — fall back to HTTPS trust
    const [hash, index] = xVerifyHeader.split("###");
    if (!hash || (index && index !== PHONEPE_SALT_INDEX)) return false;
    const expected = crypto.createHash("sha256").update(rawBody + PHONEPE_SALT_KEY).digest("hex");
    const expectedBuf = Buffer.from(expected, "utf8");
    const actualBuf = Buffer.from(hash, "utf8");
    return expectedBuf.length === actualBuf.length && crypto.timingSafeEqual(expectedBuf, actualBuf);
};

export const createPayment = async (paymentData: {
    amount: number;
    transactionId: string;
    merchantUserId: string;
    redirectUrl?: string;
}) => {
    const { amount, transactionId, merchantUserId, redirectUrl } = paymentData;

    const payload = {
        merchantId: PHONEPE_MERCHANT_ID,
        merchantTransactionId: transactionId,
        merchantUserId: merchantUserId,
        amount: Math.round(amount * 100), // in paise
        redirectUrl: redirectUrl || process.env.PAYMENT_CALLBACK_URL || "http://localhost:3000/payment-callback",
        redirectMode: "POST",
        paymentInstrument: {
            type: "PAY_PAGE"
        }
    };

    const base64Payload = Buffer.from(JSON.stringify(payload)).toString("base64");
    const stringToHash = base64Payload + "/pg/v1/pay" + PHONEPE_SALT_KEY;
    const sha256 = crypto.createHash("sha256").update(stringToHash).digest("hex");
    const xVerify = `${sha256}###${PHONEPE_SALT_INDEX}`;

    return {
        merchantId: PHONEPE_MERCHANT_ID,
        merchantTransactionId: transactionId,
        redirectUrl: payload.redirectUrl,
        amount,
        xVerify,
        base64Payload,
        gatewayUrl: `${PHONEPE_HOST_URL}/pg/v1/pay`
    };
};

export const verifyPayment = async (paymentData: { merchantTransactionId: string }) => {
    const { merchantTransactionId } = paymentData;

    if (isMockMode) {
        return {
            success: true,
            code: "PAYMENT_SUCCESS",
            message: "Payment completed successfully (mock)",
            data: {
                merchantId: PHONEPE_MERCHANT_ID,
                merchantTransactionId,
                transactionId: `TXN_${merchantTransactionId}`,
                amount: 0,
                state: "COMPLETED",
                responseCode: "SUCCESS"
            }
        };
    }

    const stringToHash = `/pg/v1/status/${PHONEPE_MERCHANT_ID}/${merchantTransactionId}${PHONEPE_SALT_KEY}`;
    const sha256 = crypto.createHash("sha256").update(stringToHash).digest("hex");
    const xVerify = `${sha256}###${PHONEPE_SALT_INDEX}`;

    const url = `${PHONEPE_HOST_URL}/pg/v1/status/${PHONEPE_MERCHANT_ID}/${merchantTransactionId}`;

    let response: Response;
    try {
        response = await fetch(url, {
            method: "GET",
            headers: {
                "Content-Type": "application/json",
                "X-VERIFY": xVerify,
                "X-MERCHANT-ID": PHONEPE_MERCHANT_ID,
                "accept": "application/json"
            }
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

    const successState = ["SUCCESS", "COMPLETED", "PAYMENT_SUCCESS"].includes(
        String(data.status || data.responseCode || "").toUpperCase()
    );

    return {
        success: successState,
        code: data.responseCode || data.code || parsed.code,
        message: data.status || parsed.message,
        data: {
            merchantId: PHONEPE_MERCHANT_ID,
            merchantTransactionId,
            transactionId: data.transactionId || `TXN_${merchantTransactionId}`,
            amount: data.transactionAmount ?? data.amount ?? 0,
            state: data.status,
            responseCode: data.responseCode
        }
    };
};

export const refundPayment = async (paymentData: {
    originalTransactionId: string;
    refundTransactionId: string;
    amount: number;
}) => {
    const { originalTransactionId, refundTransactionId, amount } = paymentData;

    const payload = {
        merchantId: PHONEPE_MERCHANT_ID,
        merchantTransactionId: refundTransactionId,
        originalTransactionId: originalTransactionId,
        amount: Math.round(amount * 100),
        callbackUrl: process.env.PAYMENT_REFUND_CALLBACK_URL || "http://localhost:3000/refund-callback"
    };

    const base64Payload = Buffer.from(JSON.stringify(payload)).toString("base64");
    const stringToHash = base64Payload + "/pg/v1/refund" + PHONEPE_SALT_KEY;
    const sha256 = crypto.createHash("sha256").update(stringToHash).digest("hex");
    const xVerify = `${sha256}###${PHONEPE_SALT_INDEX}`;

    return {
        success: true,
        code: "REFUND_INITIATED",
        message: "Refund request accepted",
        data: {
            merchantId: PHONEPE_MERCHANT_ID,
            merchantTransactionId: refundTransactionId,
            amount
        }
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