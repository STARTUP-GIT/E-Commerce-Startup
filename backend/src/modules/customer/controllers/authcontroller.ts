import type { Request, Response } from 'express';
import { prisma } from '../../../config/prisma.js'
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { getJwtSecret, signAccessToken, signRefreshToken, verifyAccessToken, verifyRefreshToken } from '../../../config/token.js'
import { setAuthCookie, clearAuthCookie, setRefreshCookie, clearRefreshCookie, customersessionCookie } from '../../../config/sessionCookies.js'
import { AuthProvider } from "@prisma/client";
import { OAuth2Client } from "google-auth-library";
import EmailService from '../../../services/email/email.service.js';
import { disconnectActorSockets } from '../../../services/chat/chat.service.js';
import { extractCandidateTokens } from '../../../middleware/tokenExtractor.js';
import { getAllowedOrigins, extractOriginFromHeader } from '../../../config/corsOrigins.js';
import { getRedisClient, isRedisReady } from '../../../config/redis.js';
import {
    validateEmailInput,
    validatePasswordInput,
    validatePersonName,
    validateUsernameInput,
} from '../../../utils/inputValidation.js';

const googleClient = new OAuth2Client();
const OAUTH_STATE_COOKIE = 'customer_oauth_state';
const usedOAuthJtis = new Map<string, number>();

async function consumeOneTimeJti(namespace: string, jti: string, ttlSeconds: number): Promise<boolean> {
    if (!jti) return false;
    if (isRedisReady()) {
        try {
            const client = getRedisClient();
            if (client) {
                const res = await client.set(`oauth:jti:${namespace}:${jti}`, '1', { NX: true, EX: ttlSeconds });
                return res === 'OK';
            }
        } catch {
            // Fall through to in-memory replay map
        }
    }
    const now = Date.now();
    for (const [k, exp] of usedOAuthJtis.entries()) {
        if (exp <= now) usedOAuthJtis.delete(k);
    }
    const key = `${namespace}:${jti}`;
    if (usedOAuthJtis.has(key)) return false;
    usedOAuthJtis.set(key, now + ttlSeconds * 1000);
    return true;
}

function resolveCustomerFrontendOrigin(requested?: string | null): string {
    const allowed = getAllowedOrigins();
    const isCustomerOrigin = (origin: string) =>
        allowed.has(origin) &&
        !origin.includes('seller.') &&
        !origin.includes('sellers.') &&
        !origin.includes('admin.') &&
        !origin.includes('delivery.');

    if (requested) {
        const extracted = extractOriginFromHeader(requested);
        if (extracted && isCustomerOrigin(extracted)) {
            return extracted;
        }
    }

    const envCandidate = (
        process.env.CUSTOMER_WEB_URL ||
        process.env.FRONTEND_CUSTOMER_URL ||
        process.env.CUSTOMER_FRONTEND_URL ||
        ''
    ).trim();
    const normalizedEnv = envCandidate ? extractOriginFromHeader(envCandidate) : null;
    if (normalizedEnv && isCustomerOrigin(normalizedEnv)) {
        // Bare apex atlasbasket.com points to registrar parking; www.atlasbasket.com serves live Next.js
        if (normalizedEnv === 'https://atlasbasket.com') {
            return 'https://www.atlasbasket.com';
        }
        return normalizedEnv;
    }
    return process.env.NODE_ENV?.toLowerCase() === 'production'
        ? 'https://www.atlasbasket.com'
        : 'http://localhost:3000';
}

function sanitizeRelativeNextPath(raw: unknown): string {
    if (typeof raw !== 'string') return '/';
    const trimmed = raw.trim();
    if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('\\')) {
        return '/';
    }
    return trimmed;
}

function resolveGoogleCallbackUri(req: Request): string {
    const configured = (process.env.GOOGLE_CUSTOMER_CALLBACK_URL || '').trim();
    if (configured) return configured;

    const isProd = process.env.NODE_ENV?.toLowerCase() === 'production';
    if (isProd) {
        const publicApi = (process.env.BACKEND_PUBLIC_URL || process.env.API_URL || 'https://api.atlasbasket.com').replace(/\/+$/, '');
        return `${publicApi}/api/auth/callback/google`;
    }

    const proto = (req.headers['x-forwarded-proto'] as string)?.split(',')[0]?.trim() || req.protocol || 'http';
    const host = (req.headers['x-forwarded-host'] as string)?.split(',')[0]?.trim() || req.get('host') || 'localhost:3001';
    return `${proto}://${host}/api/auth/callback/google`;
}

function getAllowedGoogleAudiences(): string[] {
    return [
        process.env.GOOGLE_CLIENT_ID,
        process.env.GOOGLE_IOS_CLIENT_ID,
        process.env.GOOGLE_ANDROID_CLIENT_ID,
        process.env.GOOGLE_CUSTOMER_ANDROID_CLIENT_ID,
        process.env.GOOGLE_CUSTOMER_IOS_CLIENT_ID,
    ].filter((clientId): clientId is string => Boolean(clientId));
}

function clearOAuthStateCookie(req: Request, res: Response): void {
    const isSecure = req.secure || req.headers['x-forwarded-proto'] === 'https' || process.env.NODE_ENV?.toLowerCase() === 'production';
    res.clearCookie(OAUTH_STATE_COOKIE, {
        httpOnly: true,
        secure: isSecure,
        sameSite: 'lax',
        path: '/',
    });
}

function sendOAuthErrorResponse(req: Request, res: Response, targetOrigin: string, errorCode: string, statusCode: number) {
    clearOAuthStateCookie(req, res);
    const accept = String(req.headers.accept || '');
    if (accept.includes('application/json') && !accept.includes('text/html')) {
        return res.status(statusCode).json({ message: errorCode });
    }
    return res.redirect(302, `${targetOrigin}/login?error=${encodeURIComponent(errorCode)}`);
}

async function issueCustomerSession(res: Response, customerId: string) {
    const accessToken = signAccessToken(customerId);
    const refreshToken = signRefreshToken(customerId);
    const refreshHash = crypto.createHash("sha256").update(refreshToken).digest("hex");
    const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * 30); // 30 days

    await prisma.refreshToken.create({
        data: {
            userId: customerId,
            userType: "CUSTOMER",
            tokenHash: refreshHash,
            expiresAt
        }
    });

    setAuthCookie(res, 'customer_session', accessToken);
    setRefreshCookie(res, refreshToken, 'customer_refresh');

    return { token: accessToken, refreshToken };
}




export const register = async (req: Request, res: Response) => {
    try {
        const { username, email, password, firstName, lastName } = req.body;

        const missingFields: string[] = [];
        if (!username?.trim()) missingFields.push('username');
        if (!email?.trim()) missingFields.push('email');
        if (!password) missingFields.push('password');
        if (!firstName?.trim()) missingFields.push('firstName');

        if (missingFields.length > 0) {
            console.warn('[REGISTER] Validation failed - missing fields:', missingFields);
            return res.status(400).json({
                message: `Missing required fields: ${missingFields.join(', ')}`,
                fields: missingFields,
            });
        }

        const usernameCheck = validateUsernameInput(username);
        if (!usernameCheck.valid) {
            return res.status(400).json({ message: usernameCheck.message });
        }
        const emailCheck = validateEmailInput(email);
        if (!emailCheck.valid) {
            return res.status(400).json({ message: emailCheck.message });
        }
        const passwordCheck = validatePasswordInput(password, 6);
        if (!passwordCheck.valid) {
            return res.status(400).json({ message: passwordCheck.message });
        }
        const firstNameCheck = validatePersonName(firstName, 'First name');
        if (!firstNameCheck.valid) {
            return res.status(400).json({ message: firstNameCheck.message });
        }
        let cleanLastName: string | null = null;
        if (lastName !== undefined && lastName !== null && String(lastName).trim() !== '') {
            const lastNameCheck = validatePersonName(lastName, 'Last name');
            if (!lastNameCheck.valid) {
                return res.status(400).json({ message: lastNameCheck.message });
            }
            cleanLastName = lastNameCheck.value!;
        }

        const cleanUsername = usernameCheck.value!;
        const cleanEmail = emailCheck.value!;
        const cleanFirstName = firstNameCheck.value!;

        const existingUser = await prisma.customer.findFirst({
            where: { OR: [{ email: cleanEmail }, { username: cleanUsername }] }
        });

        if (existingUser) {
            const conflictField = existingUser.email === cleanEmail ? 'email' : 'username';
            return res.status(409).json({
                message: `A customer with this ${conflictField} already exists`,
                field: conflictField,
            });
        }

        const existingSeller = await prisma.seller.findFirst({
            where: { OR: [{ email: cleanEmail }, { username: cleanUsername }] }
        });

        if (existingSeller) {
            return res.status(409).json({
                message: 'A seller account already exists with this email or username',
            });
        }

        const salt = await bcrypt.genSalt(10);
        const hashedPassword = await bcrypt.hash(passwordCheck.value!, salt);

                const newuser = await prisma.customer.create({
            data: {
                firstName: cleanFirstName,
                lastName: cleanLastName,
                username: cleanUsername,
                email: cleanEmail,
                passwordHash: hashedPassword,
                authProvider: AuthProvider.EMAIL,
            }
        });

        const customerFrontendUrl = (process.env.CUSTOMER_FRONTEND_URL || '').replace(/\/$/, '');
        try {
            await EmailService.sendVerificationEmail(newuser.email, {
                firstName,
                verificationUrl: `${customerFrontendUrl}/verify-email?email=${encodeURIComponent(newuser.email)}`
            });
        } catch (emailErr) {
            console.warn('[REGISTER] Verification email failed (non-blocking):', emailErr);
        }
        try {
            await EmailService.sendWelcomeEmail(newuser.email, {
                firstName,
                loginUrl: `${customerFrontendUrl}/login`
            });
        } catch (emailErr) {
            console.warn('[REGISTER] Welcome email failed (non-blocking):', emailErr);
        }

        const { token, refreshToken } = await issueCustomerSession(res, newuser.id);

        return res.status(201).json({
            message: 'Registration successful',
            token,
            refreshToken,
            user: {
                id: newuser.id,
                email: newuser.email,
                username: newuser.username,
                fullname: `${newuser.firstName} ${newuser.lastName ?? ''}`.trim(),
            }
        });
    } catch (error: any) {
        console.error('[REGISTER] Unhandled error:', {
            message: error?.message,
            code: error?.code,
            meta: error?.meta,
            stack: error?.stack,
        });

        if (error?.code === 'P2002') {
            const target = error?.meta?.target as string[] | undefined;
            const field = target?.[0] || 'field';
            return res.status(409).json({
                message: `A user with this ${field} already exists`,
                field,
            });
        }

        return res.status(500).json({ message: 'Internal server error during registration' });
    }
};

export const login = async (req: Request, res: Response) => {
    try {
        const loginIdentifier = typeof req.body.identifier === 'string' ? req.body.identifier.trim() : '';
        const { password } = req.body;

        if (!loginIdentifier || typeof password !== 'string' || !password) {
            return res.status(400).json({ message: 'Identifier and password are required' });
        }
        if (loginIdentifier.length > 254 || Buffer.byteLength(password, 'utf8') > 72) {
            return res.status(401).json({ message: 'Invalid credentials' });
        }

        // Check if user exists by email or username
        const customer = await prisma.customer.findFirst({
            where: {
                OR: [
                    { email: loginIdentifier },
                    { username: loginIdentifier }
                ]
            }
        });

        if (!customer) {
            // Check if seller exists with this email or username
            const existingSeller = await prisma.seller.findFirst({
                where: {
                    OR: [
                        { email: loginIdentifier },
                        { username: loginIdentifier }
                    ]
                }
            });
            if (existingSeller) {
                return res.status(400).json({
                    message: "This account is registered under the Seller Portal. Please log in through the Seller Portal."
                });
            }
            return res.status(404).json({ message: 'User not found' });
        }

        if (customer.isBanned || customer.isDeactivated) {
            return res.status(403).json({
                message: "Account has been deactivated or banned"
            });
        }

        if (!customer.passwordHash) {
            return res.status(401).json({
                message: 'This account uses Google sign-in. Please sign in with Google.'
            });
        }

        // Check if the password is correct
        const isMatch = await bcrypt.compare(password, customer.passwordHash);
        if (!isMatch) {
            return res.status(401).json({ message: 'Invalid credentials' });
        }

        const { token, refreshToken } = await issueCustomerSession(res, customer.id);

        return res.status(200).json({
            message: "Login successful",
            token,
            refreshToken,
            user: {
                id: customer.id,
                email: customer.email,
                username: customer.username,
                firstName: customer.firstName,
                lastName: customer.lastName
            }
        });
    } catch (error) {
        console.error('CUSTOMER LOGIN ERROR:', {
            route: req.originalUrl,
            method: req.method,
            payload: { ...req.body, password: req.body?.password ? '[redacted]' : undefined },
            error
        });
        return res.status(500).json({ message: 'Internal Server Error' });
    }
}

export const forgotPassword = async (req: Request, res: Response) => {
    try {
        const { identifier } = req.body;

        if (!identifier) {
            return res.status(400).json({ message: 'Identifier is required' });
        }

        const customer = await prisma.customer.findFirst({
            where: {
                OR: [
                    { email: identifier },
                    { username: identifier }
                ]
            }
        });

        if (!customer) {
            // Return a generic success to prevent account enumeration.
            return res.status(200).json({
                message: 'Password reset instructions have been sent.',
                email: identifier,
                emailDelivery: 'sent',
            });
        }

        if (!customer.passwordHash) {
            // Do not reveal that this account exists or uses Google sign-in.
            return res.status(200).json({
                message: 'Password reset instructions have been sent.',
                email: customer.email,
                emailDelivery: 'sent',
            });
        }

        const resetToken = crypto.randomBytes(32).toString('hex');
        const tokenHash = await bcrypt.hash(resetToken, 10);
        const expiresAt = new Date(Date.now() + 30 * 60 * 1000);

        await prisma.otp.create({
            data: {
                entityType: 'CUSTOMER',
                entityId: customer.id,
                email: customer.email,
                codeHash: tokenHash,
                purpose: 'PASSWORD_RESET',
                expiresAt,
            }
        });

        const customerFrontendUrl = process.env.CUSTOMER_FRONTEND_URL!.replace(/\/$/, '');
        const resetUrl = `${customerFrontendUrl}/forgot-password?token=${encodeURIComponent(resetToken)}&identifier=${encodeURIComponent(customer.email)}`;
        const emailResult = await EmailService.sendForgotPassword(customer.email, resetToken, {
            firstName: customer.firstName as string,
            resetUrl,
        });

        if (!emailResult.success) {
            console.warn(`[CUSTOMER FORGOT PASSWORD] Reset token generated but email delivery failed for customer: ${customer.id}`);
        }

        return res.status(200).json({
            message: 'Password reset instructions have been sent.',
            email: customer.email,
            emailDelivery: 'sent',
        });
    } catch (error) {
        console.error('CUSTOMER FORGOT PASSWORD ERROR:', error);
        return res.status(500).json({ message: 'Internal Server Error' });
    }
};

export const resetPassword = async (req: Request, res: Response) => {
    try {
        const { identifier, resetToken, newPassword } = req.body;

        if (!identifier || !resetToken || !newPassword) {
            return res.status(400).json({ message: 'Identifier, reset token, and new password are required' });
        }

        if (typeof newPassword !== 'string' || newPassword.length < 6 || Buffer.byteLength(newPassword, 'utf8') > 72) {
            return res.status(400).json({ message: 'Password must be 6 to 72 bytes long' });
        }

        const customer = await prisma.customer.findFirst({
            where: {
                OR: [
                    { email: identifier },
                    { username: identifier }
                ]
            }
        });

        if (!customer) {
            return res.status(400).json({ message: 'Reset token is invalid or expired' });
        }

        const resetRecord = await prisma.otp.findFirst({
            where: {
                entityType: 'CUSTOMER',
                entityId: customer.id,
                email: customer.email,
                purpose: 'PASSWORD_RESET',
                expiresAt: { gt: new Date() },
                usedAt: null
            },
            orderBy: { createdAt: 'desc' }
        });

        if (!resetRecord || resetRecord.attempts >= resetRecord.maxAttempts) {
            return res.status(400).json({ message: 'Reset token is invalid or expired' });
        }

        const isTokenValid = await bcrypt.compare(resetToken, resetRecord.codeHash);
        if (!isTokenValid) {
            await prisma.otp.update({
                where: { id: resetRecord.id },
                data: { attempts: { increment: 1 } }
            });
            return res.status(400).json({ message: 'Reset token is invalid or expired' });
        }

        const passwordHash = await bcrypt.hash(newPassword, 10);

        const claimed = await prisma.$transaction(async (tx) => {
            const claimRes = await tx.otp.updateMany({
                where: { id: resetRecord.id, usedAt: null },
                data: { usedAt: new Date() }
            });
            if (claimRes.count !== 1) return false;

            await tx.customer.update({
                where: { id: customer.id },
                data: {
                    passwordHash,
                    authProvider: customer.authProvider === AuthProvider.GOOGLE ? AuthProvider.EMAIL_AND_GOOGLE : customer.authProvider
                }
            });
            await tx.refreshToken.updateMany({
                where: { userId: customer.id, userType: 'CUSTOMER', revoked: false },
                data: { revoked: true }
            });
            return true;
        });

        if (!claimed) {
            return res.status(400).json({ message: 'Reset token is invalid or expired' });
        }

        return res.status(200).json({
            message: 'Password updated successfully. Please log in with your new password.'
        });
    } catch (error) {
        console.error('CUSTOMER RESET PASSWORD ERROR:', {
            route: req.originalUrl,
            method: req.method,
            payload: { ...req.body, newPassword: req.body?.newPassword ? '[redacted]' : undefined },
            error
        });
        return res.status(500).json({ message: 'Internal Server Error' });
    }
};



async function findOrCreateVerifiedGoogleCustomer(input: {
    email: string;
    googleId: string;
    firstName: string;
    lastName: string;
    avatarUrl: string;
    linkProvider?: boolean;
}) {
    const email = input.email.trim().toLowerCase();
    const googleSub = input.googleId.trim();

    if (!email || !googleSub) {
        const err: any = new Error("Google identity verification failed");
        err.statusCode = 400;
        err.oauthError = "GoogleAuthFailed";
        throw err;
    }

    const existingSeller = await prisma.seller.findUnique({
        where: { email }
    });

    if (existingSeller) {
        const err: any = new Error("This account is registered under the Seller Portal. Please log in through the Seller Portal.");
        err.statusCode = 400;
        err.oauthError = "SellerAccountExists";
        throw err;
    }

    let customer = await prisma.customer.findUnique({
        where: { email }
    });

    if (customer) {
        if (customer.googleId && customer.googleId !== googleSub) {
            const err: any = new Error("Google account identity mismatch for this customer email");
            err.statusCode = 403;
            err.oauthError = "GoogleAccountConflict";
            throw err;
        }

        if (customer.isBanned || customer.isDeactivated || customer.scheduledDeleteAt !== null) {
            const err: any = new Error("Account has been deactivated or banned");
            err.statusCode = 403;
            err.oauthError = "AccessDenied";
            throw err;
        }

        const wasUnverifiedLocalAccount = Boolean(customer.passwordHash && !customer.emailVerified && !customer.googleId);
        const nextProvider =
            customer.authProvider === AuthProvider.EMAIL
                ? AuthProvider.EMAIL_AND_GOOGLE
                : input.linkProvider
                ? AuthProvider.GOOGLE
                : customer.authProvider;

        customer = await prisma.customer.update({
            where: { id: customer.id },
            data: {
                googleId: customer.googleId || googleSub,
                emailVerified: true,
                authProvider: nextProvider,
                ...(wasUnverifiedLocalAccount ? { passwordHash: null } : {}),
                firstName: input.firstName || customer.firstName,
                lastName: input.lastName || customer.lastName,
                avatarUrl: input.avatarUrl || customer.avatarUrl,
            }
        });

        if (wasUnverifiedLocalAccount) {
            await prisma.refreshToken.updateMany({
                where: { userId: customer.id, userType: "CUSTOMER", revoked: false },
                data: { revoked: true }
            }).catch(() => {});
        }

        return { customer, isNew: false };
    }

    const usernameBase = email.split("@")[0];
    if (!usernameBase) {
        const err: any = new Error("Invalid email");
        err.statusCode = 400;
        err.oauthError = "GoogleAuthFailed";
        throw err;
    }

    let baseUser = usernameBase.replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || 'user';
    let isUnique = false;
    let suffix = 0;
    let finalUsername = baseUser;
    while (!isUnique) {
        const checkUsername = suffix === 0 ? baseUser : `${baseUser}${suffix}`;
        const existing = await prisma.customer.findUnique({ where: { username: checkUsername } });
        const existingInSeller = await prisma.seller.findUnique({ where: { username: checkUsername } });
        if (!existing && !existingInSeller) {
            finalUsername = checkUsername;
            isUnique = true;
        } else {
            suffix += crypto.randomInt(1, 11);
        }
    }

    customer = await prisma.customer.create({
        data: {
            email,
            username: finalUsername,
            googleId: googleSub,
            authProvider: AuthProvider.GOOGLE,
            firstName: input.firstName || finalUsername,
            lastName: input.lastName,
            avatarUrl: input.avatarUrl,
            emailVerified: true,
        }
    });

    if (customer.isBanned || customer.isDeactivated) {
        const err: any = new Error("Account has been deactivated or banned");
        err.statusCode = 403;
        err.oauthError = "AccessDenied";
        throw err;
    }

    return { customer, isNew: true };
}

export const initiateGoogleOAuth = async (req: Request, res: Response) => {
    const clientId = (process.env.GOOGLE_CLIENT_ID || "").trim();
    const clientSecret = (process.env.GOOGLE_CLIENT_SECRET || "").trim();
    const targetOrigin = resolveCustomerFrontendOrigin(
        typeof req.query.redirect_to === 'string' ? req.query.redirect_to : undefined
    );

    if (!clientId || !clientSecret) {
        console.error("[CustomerGoogleOAuth] Missing GOOGLE_CLIENT_ID or GOOGLE_CLIENT_SECRET");
        return sendOAuthErrorResponse(req, res, targetOrigin, "GoogleAuthFailed", 503);
    }

    const nextPath = sanitizeRelativeNextPath(req.query.next ?? req.query.callbackUrl);
    const state = crypto.randomBytes(32).toString('base64url');
    const codeVerifier = crypto.randomBytes(32).toString('base64url');
    const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
    const jti = crypto.randomUUID();
    const callbackUri = resolveGoogleCallbackUri(req);

    const stateCookieToken = jwt.sign(
        {
            state,
            codeVerifier,
            redirectOrigin: targetOrigin,
            nextPath,
            callbackUri,
            jti,
            purpose: 'customer-google-oauth-state',
        },
        getJwtSecret(),
        { algorithm: 'HS256', expiresIn: '10m' }
    );

    const isSecure = req.secure || req.headers['x-forwarded-proto'] === 'https' || process.env.NODE_ENV?.toLowerCase() === 'production';
    res.cookie(OAUTH_STATE_COOKIE, stateCookieToken, {
        httpOnly: true,
        secure: isSecure,
        sameSite: 'lax',
        path: '/',
        maxAge: 10 * 60 * 1000,
    });

    const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    authUrl.searchParams.set('client_id', clientId);
    authUrl.searchParams.set('redirect_uri', callbackUri);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('scope', 'openid email profile');
    authUrl.searchParams.set('state', state);
    authUrl.searchParams.set('code_challenge', codeChallenge);
    authUrl.searchParams.set('code_challenge_method', 'S256');
    authUrl.searchParams.set('prompt', 'select_account');

    return res.redirect(302, authUrl.toString());
};

export const googleOAuthCallback = async (
    req: Request,
    res: Response,
    oauthClientFactory?: (clientId: string, clientSecret: string, callbackUri: string) => OAuth2Client
) => {
    let targetOrigin = resolveCustomerFrontendOrigin();
    let decodedState: {
        state: string;
        codeVerifier: string;
        redirectOrigin: string;
        nextPath: string;
        callbackUri: string;
        jti: string;
        purpose: string;
    } | null = null;

    const rawStateCookie = req.cookies?.[OAUTH_STATE_COOKIE];
    if (typeof rawStateCookie === 'string' && rawStateCookie.length > 0) {
        try {
            const parsed = jwt.verify(rawStateCookie, getJwtSecret(), { algorithms: ['HS256'] }) as any;
            if (parsed && parsed.purpose === 'customer-google-oauth-state' && parsed.state && parsed.codeVerifier && parsed.jti) {
                decodedState = parsed;
                targetOrigin = resolveCustomerFrontendOrigin(parsed.redirectOrigin);
            }
        } catch {
            decodedState = null;
        }
    }

    try {
        // Handle Google OAuth provider errors / user cancellation cleanly
        if (typeof req.query.error === 'string' && req.query.error.trim() !== '') {
            const mappedErr = req.query.error === 'access_denied' ? 'AccessDenied' : 'GoogleAuthFailed';
            return sendOAuthErrorResponse(req, res, targetOrigin, mappedErr, 400);
        }

        const queryCode = typeof req.query.code === 'string' ? req.query.code.trim() : '';
        const queryState = typeof req.query.state === 'string' ? req.query.state.trim() : '';

        if (!queryCode || queryCode.length > 2048) {
            return sendOAuthErrorResponse(req, res, targetOrigin, 'GoogleAuthFailed', 400);
        }

        if (!decodedState || !queryState || queryState.length > 512) {
            return sendOAuthErrorResponse(req, res, targetOrigin, 'OAuthStateInvalid', 403);
        }

        const expectedStateBuf = Buffer.from(decodedState.state, 'utf8');
        const actualStateBuf = Buffer.from(queryState, 'utf8');
        if (
            expectedStateBuf.length !== actualStateBuf.length ||
            !crypto.timingSafeEqual(expectedStateBuf, actualStateBuf)
        ) {
            return sendOAuthErrorResponse(req, res, targetOrigin, 'OAuthStateInvalid', 403);
        }

        const stateFresh = await consumeOneTimeJti('state', decodedState.jti, 600);
        if (!stateFresh) {
            return sendOAuthErrorResponse(req, res, targetOrigin, 'OAuthStateInvalid', 403);
        }

        const clientId = (process.env.GOOGLE_CLIENT_ID || '').trim();
        const clientSecret = (process.env.GOOGLE_CLIENT_SECRET || '').trim();
        if (!clientId || !clientSecret) {
            return sendOAuthErrorResponse(req, res, targetOrigin, 'GoogleAuthFailed', 503);
        }

        const callbackUri = decodedState.callbackUri || resolveGoogleCallbackUri(req);
        const oauth2 = oauthClientFactory
            ? oauthClientFactory(clientId, clientSecret, callbackUri)
            : new OAuth2Client(clientId, clientSecret, callbackUri);

        const { tokens } = await oauth2.getToken({
            code: queryCode,
            codeVerifier: decodedState.codeVerifier,
            redirect_uri: callbackUri,
        });

        const idToken = tokens?.id_token;
        if (!idToken) {
            return sendOAuthErrorResponse(req, res, targetOrigin, 'GoogleAuthFailed', 401);
        }

        const audiences = getAllowedGoogleAudiences();
        const ticket = await oauth2.verifyIdToken({
            idToken,
            audience: audiences.length > 0 ? audiences : [clientId],
        });

        const payload = ticket.getPayload();
        if (!payload || !payload.email || !payload.sub || !payload.email_verified) {
            return sendOAuthErrorResponse(req, res, targetOrigin, 'GoogleAuthFailed', 403);
        }

        const { customer } = await findOrCreateVerifiedGoogleCustomer({
            email: payload.email,
            googleId: payload.sub,
            firstName: payload.given_name ?? '',
            lastName: payload.family_name ?? '',
            avatarUrl: payload.picture ?? '',
            linkProvider: true,
        });

        await issueCustomerSession(res, customer.id);
        clearOAuthStateCookie(req, res);

        const exchangeToken = jwt.sign(
            {
                customerId: customer.id,
                jti: crypto.randomUUID(),
                purpose: 'customer-oauth-exchange',
            },
            getJwtSecret(),
            { algorithm: 'HS256', expiresIn: '2m' }
        );

        const nextPath = sanitizeRelativeNextPath(decodedState.nextPath);
        return res.redirect(
            302,
            `${targetOrigin}/api/customer/google/complete?exchange=${encodeURIComponent(exchangeToken)}&next=${encodeURIComponent(nextPath)}`
        );
    } catch (error: any) {
        const errorCode = error?.oauthError || 'GoogleAuthFailed';
        console.error("[CustomerGoogleOAuthCallback] Authentication failed:", {
            code: errorCode,
            reason: error?.message || "Unknown error",
        });
        return sendOAuthErrorResponse(req, res, targetOrigin, errorCode, error?.statusCode || 400);
    }
};

export const exchangeGoogleOAuthCode = async (req: Request, res: Response) => {
    try {
        const exchange = typeof req.body?.exchange === 'string' ? req.body.exchange.trim() : '';
        if (!exchange || exchange.length > 2048) {
            return res.status(400).json({ message: 'Valid OAuth exchange token is required' });
        }

        let decoded: any;
        try {
            decoded = jwt.verify(exchange, getJwtSecret(), { algorithms: ['HS256'] });
        } catch {
            return res.status(401).json({ message: 'Invalid or expired OAuth exchange token' });
        }

        if (
            !decoded ||
            decoded.purpose !== 'customer-oauth-exchange' ||
            typeof decoded.customerId !== 'string' ||
            typeof decoded.jti !== 'string'
        ) {
            return res.status(401).json({ message: 'Invalid OAuth exchange token payload' });
        }

        const fresh = await consumeOneTimeJti('exchange', decoded.jti, 180);
        if (!fresh) {
            return res.status(401).json({ message: 'OAuth exchange token has already been used' });
        }

        const customer = await prisma.customer.findUnique({
            where: { id: decoded.customerId },
        });
        if (!customer || customer.isBanned || customer.isDeactivated || customer.scheduledDeleteAt !== null) {
            return res.status(403).json({ message: 'Account has been deactivated or banned' });
        }

        const { token, refreshToken } = await issueCustomerSession(res, customer.id);

        return res.status(200).json({
            message: 'Google login successful',
            token,
            refreshToken,
            user: {
                id: customer.id,
                email: customer.email,
                username: customer.username,
                firstName: customer.firstName,
                lastName: customer.lastName,
                avatarUrl: customer.avatarUrl,
            },
        });
    } catch (error) {
        console.error("[CustomerGoogleOAuthExchange] Error:", {
            reason: error instanceof Error ? error.message : 'Unknown error',
        });
        return res.status(500).json({ message: 'Internal Server Error' });
    }
};

export const googleOAuth = async (req: Request, res: Response) => {
    try {
        const {
            idToken,
            email: bodyEmail,
            name: bodyName,
            firstName: bodyFirstName,
            lastName: bodyLastName,
            avatarUrl: bodyAvatarUrl,
            provider,
            providerId,
            googleId: bodyGoogleId,
        } = req.body;

        let email = '';
        let googleId = '';
        let firstName = '';
        let lastName = '';
        let avatarUrl = '';

        if (idToken) {
            const audiences = getAllowedGoogleAudiences();
            if (audiences.length === 0) {
                return res.status(500).json({
                    message: "Google client ID is not configured"
                });
            }

            const ticket = await googleClient.verifyIdToken({
                idToken,
                audience: audiences
            });

            const payload = ticket.getPayload();

            if (!payload || !payload.email) {
                return res.status(401).json({
                    message: "Invalid Google token"
                });
            }

            if (!payload.email_verified) {
                return res.status(403).json({
                    message: "Google email address is not verified."
                });
            }

            email = payload.email.trim().toLowerCase();
            googleId = payload.sub;
            firstName = payload.given_name ?? "";
            lastName = payload.family_name ?? "";
            avatarUrl = payload.picture ?? "";
        } else if (
            bodyEmail &&
            process.env.NODE_ENV !== "production" &&
            process.env.ALLOW_UNVERIFIED_GOOGLE === "true"
        ) {
            email = String(bodyEmail).trim().toLowerCase();
            googleId = providerId || bodyGoogleId || `google_${email}`;
            firstName = bodyFirstName || "";
            lastName = bodyLastName || "";
            avatarUrl = bodyAvatarUrl || "";
            if (bodyName) {
                const nameParts = bodyName.trim().split(/\s+/);
                firstName = firstName || nameParts[0] || "";
                lastName = lastName || nameParts.slice(1).join(" ") || "";
            }
        } else {
            return res.status(400).json({
                message: "A valid Google ID token is required"
            });
        }

        const { customer, isNew } = await findOrCreateVerifiedGoogleCustomer({
            email,
            googleId,
            firstName,
            lastName,
            avatarUrl,
            linkProvider: provider === 'google',
        });

        const { token, refreshToken } = await issueCustomerSession(res, customer.id);

        return res.status(isNew ? 201 : 200).json({
            message: isNew ? "Google account created successfully" : "Google login successful",
            token,
            refreshToken,
            user: {
                id: customer.id,
                email: customer.email,
                username: customer.username,
                firstName: customer.firstName,
                lastName: customer.lastName,
                avatarUrl: customer.avatarUrl
            }
        });

    } catch (error: any) {
        if (error?.statusCode) {
            return res.status(error.statusCode).json({ message: error.message });
        }
        console.error("GOOGLE AUTH ERROR:", error instanceof Error ? error.message : "Unknown error");

        return res.status(500).json({
            message: "Internal Server Error"
        });
    }
};



export const logout = async (req: Request, res: Response) => {
    clearAuthCookie(res, 'customer_session');
    clearRefreshCookie(res, 'customer_refresh');

    let customerId = req.customerId;
    if (!customerId) {
        const candidateTokens = extractCandidateTokens(req, 'customer_session', 'x-customer-token');
        for (const token of candidateTokens) {
            try {
                const decoded = verifyAccessToken(token) as { id?: string };
                if (decoded?.id) {
                    customerId = decoded.id;
                    break;
                }
            } catch {}
        }
    }
    if (customerId) {
        await prisma.refreshToken.updateMany({
            where: { userId: customerId, userType: "CUSTOMER", revoked: false },
            data: { revoked: true }
        });
        disconnectActorSockets(customerId, "Logged out", "CUSTOMER");
    }

    return res.status(200).json({
        message: "Logged out successfully"
    });
};

export const refresh = async (req: Request, res: Response) => {
    try {
        const rawToken = req.cookies?.customer_refresh || req.headers["x-refresh-token"];
        const token = Array.isArray(rawToken) ? rawToken[0] : rawToken;
        if (!token) return res.status(401).json({ message: "No refresh token" });

        let payload: any;
        try {
            payload = verifyRefreshToken(token) as any;
        } catch {
            return res.status(401).json({ message: "Invalid refresh token", isExpired: true });
        }

        const userId = payload.id as string;
        const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
        const stored = await prisma.refreshToken.findFirst({
            where: { tokenHash, userId, userType: "CUSTOMER" }
        });
        if (!stored || stored.revoked || stored.expiresAt <= new Date()) {
            // Reuse detection: if a previously rotated/revoked token is replayed, revoke all tokens for this customer
            if (stored?.revoked) {
                await prisma.refreshToken.updateMany({
                    where: { userId, userType: "CUSTOMER", revoked: false },
                    data: { revoked: true }
                });
            }
            return res.status(401).json({ message: "Refresh token invalid or revoked", isExpired: true });
        }

        // Revoke current token (rotation)
        await prisma.refreshToken.update({ where: { id: stored.id }, data: { revoked: true } });

        const newRefresh = signRefreshToken(userId);
        const newHash = crypto.createHash("sha256").update(newRefresh).digest("hex");
        const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * 30);
        await prisma.refreshToken.create({ data: { userId, userType: "CUSTOMER", tokenHash: newHash, expiresAt } });

        const accessToken = signAccessToken(userId);
        setAuthCookie(res, "customer_session", accessToken);
        setRefreshCookie(res, newRefresh, "customer_refresh");

        return res.status(200).json({
            message: "Refreshed",
            token: accessToken,
            refreshToken: newRefresh
        });
    } catch (err) {
        console.error("CUSTOMER REFRESH ERROR", err);
        return res.status(500).json({ message: "Internal Server Error" });
    }
};



export const getProfile = async (req: Request, res: Response) => {
    const customerId = req.customerId!;
    const customer = await prisma.customer.findUnique({
        where: {
            id: customerId
        }, include: {
            addresses: {
                where: {
                    OR: [
                        { label: null },
                        { label: { not: "ARCHIVED_HISTORICAL_ORDER" } }
                    ]
                },
                orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }]
            }
        }

    });
    if (!customer) {
        return res.status(404).json({ message: 'Customer not found' });
    }
    return res.status(200).json({
        message: "Profile fetched successfully",
        user: {
            id: customer.id,
            email: customer.email,
            username: customer.username,
            firstName: customer.firstName,
            lastName: customer.lastName,
            addresses: customer.addresses
        }
    });
}



export const updateProfile = async (req: Request, res: Response) => {
    try {

        const { phone, type, label, fullName, addressLine1, addressLine2, city, state, postalCode, country, isDefault } = req.body;

        const customerId = req.customerId!;

        const customer = await prisma.customer.findUnique({
            where: {
                id: customerId
            }, include: {
                addresses: true
            }
        });

        if (!customer) {
            return res.status(404).json({
                message: "Customer not found"
            });
        }

        // Update customer phone
        const updatedCustomer = await prisma.customer.update({
            where: {
                id: customerId
            },
            data: {
                phone
            }
        });

        // Add address if address data is provided
        const marketplaceSetting = await prisma.marketplaceSetting.findUnique({ where: { id: 1 } });
        const settingsData = marketplaceSetting?.data as any;
        const districtRequired = settingsData?.districtRequired !== false;

        const isCityValid = districtRequired ? (city && String(city).trim().length > 0) : true;

        if (
            fullName &&
            addressLine1 &&
            isCityValid &&
            state &&
            postalCode &&
            country
        ) {

            if (isDefault) {
                await prisma.customerAddress.updateMany({
                    where: {
                        customerId: customerId
                    },
                    data: {
                        isDefault: false
                    }
                });
            }

            await prisma.customerAddress.create({
                data: {
                    customerId: customerId,

                    type,
                    label,

                    fullName,
                    phone: phone ?? customer.phone ?? "",
                    addressLine1: addressLine1 ?? customer.addresses?.[0]?.addressLine1 ?? "",
                    addressLine2: addressLine2 ?? customer.addresses?.[0]?.addressLine2 ?? "",

                    city: city ? String(city).trim() : "",
                    state: state ?? customer.addresses?.[0]?.state ?? "",
                    postalCode: postalCode ?? customer.addresses?.[0]?.postalCode ?? "",
                    country: country ?? customer.addresses?.[0]?.country ?? "",

                    isDefault: isDefault ?? false
                }
            });
        }

        const addresses = await prisma.customerAddress.findMany({
            where: {
                customerId: customerId,
                OR: [
                    { label: null },
                    { label: { not: "ARCHIVED_HISTORICAL_ORDER" } }
                ]
            },
            orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }]
        });

        return res.status(200).json({
            message: "Profile updated successfully",
            user: {
                id: updatedCustomer.id,
                email: updatedCustomer.email,
                username: updatedCustomer.username,
                firstName: updatedCustomer.firstName,
                lastName: updatedCustomer.lastName,
                phone: updatedCustomer.phone,
                avatarUrl: updatedCustomer.avatarUrl,
                addresses
            }
        });

    } catch (error) {

        console.error("UPDATE PROFILE ERROR:", error);

        return res.status(500).json({
            message: "Internal Server Error"
        });
    }


};

export const editProfile = async (req: Request, res: Response) => {
    try {

        const customerId = req.customerId!;

        const {
            firstName,
            lastName,
            username,
            phone
        } = req.body;

        const customer = await prisma.customer.findUnique({
            where: {
                id: customerId
            }
        });

        if (!customer) {
            return res.status(404).json({
                message: "Customer not found"
            });
        }

        // Validate & check username uniqueness if user is changing it
        let nextUsername = customer.username;
        if (username !== undefined && username !== customer.username) {
            const uCheck = validateUsernameInput(username);
            if (!uCheck.valid) {
                return res.status(400).json({ message: uCheck.message });
            }
            nextUsername = uCheck.value!;
            const [existingUsername, existingSellerUsername] = await Promise.all([
                prisma.customer.findUnique({ where: { username: nextUsername } }),
                prisma.seller.findUnique({ where: { username: nextUsername } }),
            ]);

            if (existingUsername || existingSellerUsername) {
                return res.status(400).json({
                    message: "Username already taken"
                });
            }
        }

        const updatedCustomer =
            await prisma.customer.update({
                where: {
                    id: customerId
                },
                data: {
                    firstName: typeof firstName === 'string' ? firstName.trim().slice(0, 100) : firstName,
                    lastName: typeof lastName === 'string' ? lastName.trim().slice(0, 100) : lastName,
                    username: nextUsername,
                    phone
                }
            });

        return res.status(200).json({
            message: "Profile updated successfully",
            user: {
                id: updatedCustomer.id,
                email: updatedCustomer.email,
                username: updatedCustomer.username,
                firstName: updatedCustomer.firstName,
                lastName: updatedCustomer.lastName,
                phone: updatedCustomer.phone,
                avatarUrl: updatedCustomer.avatarUrl
            }
        });

    } catch (error) {

        console.error("EDIT PROFILE ERROR:", error);

        return res.status(500).json({
            message: "Internal Server Error"
        });
    }

};





export const deactivateAccount = async (req: Request, res: Response) => {
    const customerId = req.customerId!;
    const customer = await prisma.customer.findUnique({
        where: {
            id: customerId
        }
    });
    if (!customer) {
        return res.status(404).json({ message: 'Customer not found' });
    }



    const updatedCustomer = await prisma.customer.update({
        where: { id: customerId },
        data: {
            isDeactivated: true,
            deactivatedAt: new Date(),
            scheduledDeleteAt: new Date(
                Date.now() + 30 * 24 * 60 * 60 * 1000
            )
        }
    });

    clearAuthCookie(res, 'customer_session');

    return res.status(200).json({
        message: "Account deactivated successfully",
        user: {
            id: updatedCustomer.id,
            email: updatedCustomer.email,
            username: updatedCustomer.username,
            firstName: updatedCustomer.firstName,
            lastName: updatedCustomer.lastName,
            phone: updatedCustomer.phone,
            avatarUrl: updatedCustomer.avatarUrl,
            isDeactivated: updatedCustomer.isDeactivated,
            deactivatedAt: updatedCustomer.deactivatedAt,
            scheduledDeleteAt: updatedCustomer.scheduledDeleteAt
        }
    });

}

export const deleteProfile = async (req: Request, res: Response) => {
    try {
        const customerId = req.customerId!;
        const customer = await prisma.customer.findUnique({
            where: { id: customerId }
        });
        if (!customer) {
            return res.status(404).json({ message: 'Customer not found' });
        }

        await prisma.customer.delete({
            where: { id: customerId }
        });
        clearAuthCookie(res, 'customer_session');
        return res.status(200).json({
            message: 'Account deleted successfully', user: {
                id: customer.id,
                email: customer.email,
                username: customer.username,
                firstName: customer.firstName,
                lastName: customer.lastName
            }
        });
    } catch (error) {
        return res.status(500).json({ message: 'Internal server error' });
    }
}
