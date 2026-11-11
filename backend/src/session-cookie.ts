import type { CookieSerializeOptions } from '@fastify/cookie';

export const SESSION_COOKIE_NAME =
  process.env.NODE_ENV === 'production'
    ? '__Host-bcc_session'
    : 'bcc_session';

export const SESSION_COOKIE_OPTIONS: CookieSerializeOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax',
  path: '/',
  maxAge: 7 * 24 * 60 * 60
};

export const SESSION_COOKIE_CLEAR_OPTIONS = {
  path: '/',
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const
};
