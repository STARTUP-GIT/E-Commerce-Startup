import 'dotenv/config';

export const validateEnv = () => {
    const isProduction = (process.env.NODE_ENV || '').toLowerCase() === 'production';

    const requiredEnv = [
        'DATABASE_URL',
        'JWT_SECRET_KEY',
        'GOOGLE_CLIENT_ID',
        'PAYMENT_GATEWAY',
        'CUSTOMER_FRONTEND_URL',
        'SELLER_FRONTEND_URL',
        'ADMIN_FRONTEND_URL'
    ];

    const missing = requiredEnv.filter(name => !process.env[name]);

    // DIRECT_URL is required in production so Prisma Migrate/CLI can reach the
    // database directly. In development only, the runtime falls back to DATABASE_URL (see prisma.ts).
    if (isProduction && !process.env.DIRECT_URL) {
        console.error("FATAL: Missing environment variable DIRECT_URL. Expected a direct PostgreSQL connection string.");
        process.exit(1);
    }

    for (const dbVar of ['DATABASE_URL', ...(process.env.DIRECT_URL ? ['DIRECT_URL'] : [])]) {
        const val = process.env[dbVar];
        if (val) {
            try {
                const parsed = new URL(val);
                if (!['postgres:', 'postgresql:'].includes(parsed.protocol)) {
                    console.error(`FATAL: Invalid ${dbVar} protocol. Expected postgres:// or postgresql://`);
                    process.exit(1);
                }
            } catch {
                console.error(`FATAL: Malformed ${dbVar} provided.`);
                process.exit(1);
            }
        }
    }

    const gateway = (process.env.PAYMENT_GATEWAY || '').toUpperCase();
    if (gateway === 'RAZORPAY') {
        if (!process.env.RAZORPAY_KEY_ID) missing.push('RAZORPAY_KEY_ID');
        if (!process.env.RAZORPAY_KEY_SECRET) missing.push('RAZORPAY_KEY_SECRET');
        if (!process.env.RAZORPAY_WEBHOOK_SECRET) missing.push('RAZORPAY_WEBHOOK_SECRET');
    } else if (gateway === 'PHONEPE') {
        if (!process.env.PHONEPE_MERCHANT_ID) missing.push('PHONEPE_MERCHANT_ID');
        if (!process.env.PHONEPE_SALT_KEY) missing.push('PHONEPE_SALT_KEY');
    }

    const provider = (process.env.DELIVERY_PROVIDER || '').toUpperCase();
    if (provider === 'PORTER') {
        if (!process.env.PORTER_API_KEY) missing.push('PORTER_API_KEY');
        if (!process.env.PORTER_API_URL) missing.push('PORTER_API_URL');
        if (!process.env.PORTER_WEBHOOK_SECRET) missing.push('PORTER_WEBHOOK_SECRET');
    }

    const s3Bucket = process.env.S3_BUCKET_NAME || process.env.S3_BUCKET;
    if (process.env.AWS_ACCESS_KEY_ID || process.env.AWS_SECRET_ACCESS_KEY || s3Bucket) {
        if (!process.env.AWS_ACCESS_KEY_ID) missing.push('AWS_ACCESS_KEY_ID');
        if (!process.env.AWS_SECRET_ACCESS_KEY) missing.push('AWS_SECRET_ACCESS_KEY');
        if (!process.env.AWS_REGION) missing.push('AWS_REGION');
        if (!s3Bucket) missing.push('S3_BUCKET_NAME');
    }

    if (!process.env.CLOUDINARY_CLOUD_NAME) missing.push('CLOUDINARY_CLOUD_NAME');
    if (!process.env.CLOUDINARY_API_KEY) missing.push('CLOUDINARY_API_KEY');
    if (!process.env.CLOUDINARY_API_SECRET) missing.push('CLOUDINARY_API_SECRET');

    if (!process.env.RESEND_API_KEY) missing.push('RESEND_API_KEY');
    if (!process.env.EMAIL_FROM) missing.push('EMAIL_FROM');

    if (process.env.REDIS_URL) {
        try {
            const parsed = new URL(process.env.REDIS_URL);
            if (!['redis:', 'rediss:'].includes(parsed.protocol)) {
                console.error("FATAL: Invalid REDIS_URL protocol. Expected redis:// or rediss://");
                process.exit(1);
            }
        } catch {
            console.error("FATAL: Malformed REDIS_URL provided.");
            process.exit(1);
        }
    } else if (isProduction) {
        console.warn("[EnvValidator] Notice: REDIS_URL not configured. Shared caching and cross-process Pub/Sub will run in fallback mode.");
    }

    if (missing.length > 0) {
        console.error(`FATAL: Missing required environment variables on startup: ${missing.join(', ')}`);
        process.exit(1);
    }

    // Validate Google Maps Platform server configuration safely without exposing secrets
    const rawMapsKey = (process.env.GOOGLE_MAPS_SERVER_API_KEY || process.env.GOOGLE_MAPS_API_KEY || '').trim();
    const isMapsPlaceholder =
        !rawMapsKey ||
        rawMapsKey.toLowerCase().startsWith('your_') ||
        rawMapsKey.toLowerCase().includes('replace_with');
    const geocodingEnabled = (process.env.GOOGLE_MAPS_GEOCODING_ENABLED || 'true').toLowerCase() !== 'false';
    const routesEnabled = (process.env.GOOGLE_MAPS_ROUTES_ENABLED || 'true').toLowerCase() !== 'false';
    const roadsEnabled = (process.env.GOOGLE_MAPS_ROADS_ENABLED || 'true').toLowerCase() !== 'false';

    if (isMapsPlaceholder) {
        console.warn('[EnvValidator] Notice: GOOGLE_MAPS_SERVER_API_KEY is missing or a placeholder. Backend geocoding/routing will use fallback heuristics.');
    } else if (!process.env.GOOGLE_MAPS_SERVER_API_KEY && process.env.GOOGLE_MAPS_API_KEY) {
        console.warn('[EnvValidator] Notice: Using legacy GOOGLE_MAPS_API_KEY fallback; prefer dedicated GOOGLE_MAPS_SERVER_API_KEY.');
    } else {
        console.info(`[EnvValidator] Google Maps Platform server config ready (geocoding=${geocodingEnabled}, routes=${routesEnabled}, roads=${roadsEnabled}).`);
    }
};
