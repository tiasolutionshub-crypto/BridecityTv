import type { CookieSerializeOptions } from '@fastify/cookie';

export const SESSION_COOKIE_NAME =
  process.env.BCC_SESSION_COOKIE_NAME ||
  (process.env.NODE_ENV === 'production'
    ? '__Host-bcc_session'
    : 'bcc_session');

export const SESSION_COOKIE_PATH =
  process.env.BCC_SESSION_COOKIE_PATH || '/';

export const SESSION_COOKIE_OPTIONS: CookieSerializeOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production' || process.env.BCC_COOKIE_SECURE === 'true',
  sameSite: 'lax',
  path: SESSION_COOKIE_PATH,
  maxAge: 7 * 24 * 60 * 60
};

export const SESSION_COOKIE_CLEAR_OPTIONS = {
  path: SESSION_COOKIE_PATH,
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production' || process.env.BCC_COOKIE_SECURE === 'true',
  sameSite: 'lax' as const
};
