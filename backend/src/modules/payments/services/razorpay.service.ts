import Razorpay from "razorpay";
import crypto from "crypto";

let cachedClient: { client: Razorpay; keyId: string; keySecret: string } | null = null;

function getRazorpayClient(): Razorpay {
    const keyId = (process.env.RAZORPAY_KEY_ID || "").trim();
    const keySecret = (process.env.RAZORPAY_KEY_SECRET || "").trim();
    if (!keyId || !keySecret) {
        throw new Error("Razorpay is not configured (missing RAZORPAY_KEY_ID or RAZORPAY_KEY_SECRET)");
    }
    if (!cachedClient || cachedClient.keyId !== keyId || cachedClient.keySecret !== keySecret) {
        cachedClient = {
            client: new Razorpay({ key_id: keyId, key_secret: keySecret }),
            keyId,
            keySecret,
        };
    }
    return cachedClient.client;
}

export const createPayment = async (paymentData: { amount: number; currency: string; receipt: string }) => {
    const razorpay = getRazorpayClient();
    // Razorpay amount is in paise (1 INR = 100 paise)
    const options = {
        amount: Math.round(paymentData.amount * 100),
        currency: paymentData.currency || "INR",
        receipt: paymentData.receipt
    };
    const order = await razorpay.orders.create(options);
    return {
        id: order.id,
        entity: order.entity,
        amount: Number(order.amount) / 100,
        currency: order.currency,
        receipt: order.receipt,
        status: order.status
    };
};

export const verifyPayment = async (paymentData: {
    razorpayOrderId: string;
    razorpayPaymentId: string;
    razorpaySignature: string;
}) => {
    const { razorpayOrderId, razorpayPaymentId, razorpaySignature } = paymentData;
    const keySecret = process.env.RAZORPAY_KEY_SECRET;
    if (!keySecret || !razorpaySignature) return false;

    const generatedSignature = crypto
        .createHmac("sha256", keySecret)
        .update(`${razorpayOrderId}|${razorpayPaymentId}`)
        .digest("hex");

    const expectedBuf = Buffer.from(generatedSignature, "utf8");
    const actualBuf = Buffer.from(razorpaySignature, "utf8");
    return expectedBuf.length === actualBuf.length && crypto.timingSafeEqual(expectedBuf, actualBuf);
};

export const refundPayment = async (paymentData: { paymentId: string; amount?: number }) => {
    const razorpay = getRazorpayClient();
    const options: any = {};
    if (paymentData.amount) {
        options.amount = Math.round(paymentData.amount * 100);
    }
    const refund = await razorpay.payments.refund(paymentData.paymentId, options);
    return {
        id: refund.id,
        paymentId: refund.payment_id,
        amount: Number(refund.amount) / 100,
        status: refund.status,
        createdAt: refund.created_at
    };
};

export const capturePayment = async (paymentId: string, amount: number) => {
    const razorpay = getRazorpayClient();
    const paiseAmount = Math.round(amount * 100);
    const payment = await razorpay.payments.capture(paymentId, paiseAmount, "INR");
    return {
        id: payment.id,
        status: payment.status,
        amount: Number(payment.amount) / 100
    };
};

export const fetchPayment = async (paymentId: string) => {
    const razorpay = getRazorpayClient();
    const payment = await razorpay.payments.fetch(paymentId);
    return {
        id: payment.id,
        amount: Number(payment.amount) / 100,
        status: payment.status,
        orderId: payment.order_id,
        method: payment.method
    };
};

export const createOrder = createPayment;
export const verifySignature = verifyPayment;