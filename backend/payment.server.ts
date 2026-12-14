import 'dotenv/config';
import { validateEnv } from './src/config/envValidator.js';

// Validate environment
validateEnv();

import http from 'http';
import express from 'express';
import { configureMiddlewares, configureErrorHandlers } from './src/app.js';
import { hardenHttpServer } from './src/config/trustedProxy.js';
import { prisma } from './src/config/prisma.js';
import { initRedis, closeRedis } from './src/config/redis.js';
import { subscribeToRedisChatEvents } from './src/services/chat/chat.service.js';
import { createHealthHandler } from './src/config/healthCheck.js';

// Payment routes
import customerPaymentRoutes from './src/modules/customer/routes/paymentRoute.js';
import corePaymentRoutes from './src/modules/payments/routes/paymentRoute.js';

const app = express();
configureMiddlewares(app, 'payment-api');

app.use('/users', customerPaymentRoutes);
app.use('/', corePaymentRoutes);

app.get('/api/health', createHealthHandler('payment-api'));

configureErrorHandlers(app);

const PORT = Number(process.env.PAYMENT_PORT || process.env.PORT || 3005);
const HOST = process.env.HOST || '0.0.0.0';
const server = http.createServer(app);
hardenHttpServer(server);

initRedis()
    .then(() => subscribeToRedisChatEvents())
    .catch((err) => console.warn('[PaymentServer] Redis initialization failed (continuing in fallback mode):', err?.message || err));

server.listen(PORT, HOST, () => {
    console.log(`Payment server is running on ${HOST}:${PORT}`);
});

// Graceful Shutdown
const gracefulShutdown = (signal: string) => {
    console.log(`Received ${signal}. Starting graceful shutdown...`);
    server.close(async () => {
        console.log("HTTP server closed.");
        try {
            await closeRedis();
            console.log("Redis closed.");
        } catch (err) {
            console.error("Error during Redis close:", err);
        }
        try {
            await prisma.$disconnect();
            console.log("Prisma disconnected.");
        } catch (err) {
            console.error("Error during Prisma disconnect:", err);
        }
        process.exit(0);
    });

    setTimeout(() => {
        console.error("Could not close connections in time, forcefully shutting down");
        process.exit(1);
    }, 10000);
};

process.on("SIGINT", () => gracefulShutdown("SIGINT"));
process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
