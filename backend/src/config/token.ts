import jwt from 'jsonwebtoken';
import crypto from 'crypto';

export const getJwtSecret = () => {
  const secret = process.env.JWT_SECRET_KEY || process.env.JWT_SECRET;
  if (!secret) {
    throw new Error(
      'Missing JWT secret. Set JWT_SECRET_KEY (production) or JWT_SECRET (development) before starting the server.'
    );
  }
  return secret;
};

const getOptionalJwtClaims = () => ({
  ...(process.env.JWT_ISSUER ? { issuer: process.env.JWT_ISSUER } : {}),
  ...(process.env.JWT_AUDIENCE ? { audience: process.env.JWT_AUDIENCE } : {}),
});

export const signAccessToken = (userId: string, expiresIn = '7d') => {
  return jwt.sign(
    { id: userId, tokenType: 'access', jti: crypto.randomUUID() },
    getJwtSecret(),
    { algorithm: 'HS256', expiresIn: expiresIn as any, ...getOptionalJwtClaims() }
  );
};

export const signRefreshToken = (userId: string, expiresIn = '30d') => {
  return jwt.sign(
    { id: userId, tokenType: 'refresh', jti: crypto.randomUUID() },
    process.env.JWT_REFRESH_SECRET_KEY || getJwtSecret(),
    { algorithm: 'HS256', expiresIn: expiresIn as any, ...getOptionalJwtClaims() }
  );
};

export const verifyAccessToken = (token: string) => {
  const decoded = jwt.verify(token, getJwtSecret(), {
    algorithms: ['HS256'],
    ...getOptionalJwtClaims(),
  }) as jwt.JwtPayload;
  if (decoded && typeof decoded === 'object' && decoded.tokenType === 'refresh') {
    throw new Error('Refresh token cannot be used as an access token');
  }
  return decoded;
};

export const verifyRefreshToken = (token: string) => {
  const decoded = jwt.verify(
    token,
    process.env.JWT_REFRESH_SECRET_KEY || getJwtSecret(),
    {
      algorithms: ['HS256'],
      ...getOptionalJwtClaims(),
    }
  ) as jwt.JwtPayload;
  if (decoded && typeof decoded === 'object' && decoded.tokenType === 'access') {
    throw new Error('Access token cannot be used as a refresh token');
  }
  return decoded;
};
