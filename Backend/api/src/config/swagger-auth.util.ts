import { timingSafeEqual } from 'crypto';
import type { NextFunction, Request, Response } from 'express';

/**
 * Parses explicit Express trust proxy configuration.
 * Never returns blind `true` — staging/production env validation forbids "true" and "*".
 */
export function parseTrustProxy(raw: string): number | string | string[] | null {
  const val = raw.trim();
  if (!val || val.toLowerCase() === 'false') return null;
  if (/^\d+$/.test(val)) return Number(val);
  const parts = val
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return null;
  return parts.length === 1 ? parts[0] : parts;
}

/**
 * Constant-time token protection middleware for Swagger endpoints (/api/docs, /api/docs-json, /api/docs-yaml).
 * Accepts Authorization: Bearer <token> or X-Swagger-Token: <token> (never URL query params).
 */
export function createSwaggerAuthMiddleware(expectedToken: string) {
  const expectedBuf = Buffer.from(expectedToken, 'utf8');
  return (req: Request, res: Response, next: NextFunction): void => {
    const authHeader =
      typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const headerToken =
      typeof req.headers['x-swagger-token'] === 'string'
        ? req.headers['x-swagger-token'].trim()
        : '';
    const supplied = bearer || headerToken;
    const suppliedBuf = Buffer.from(supplied, 'utf8');
    if (suppliedBuf.length !== expectedBuf.length || !timingSafeEqual(suppliedBuf, expectedBuf)) {
      res.status(401).json({
        success: false,
        error: {
          code: 'UNAUTHORIZED',
          message: 'Valid Swagger access token required.',
        },
      });
      return;
    }
    next();
  };
}
