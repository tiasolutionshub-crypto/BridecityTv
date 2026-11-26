export const APP_BASE = import.meta.env?.BASE_URL ?? '/';

export const API_BASE = `${APP_BASE}api/v1/`;

export function apiPath(endpoint: string): string {
  return `${API_BASE}${endpoint.replace(/^[/]+/, '')}`;
}

export function appPath(page = ''): string {
  return `${APP_BASE}${page.replace(/^[/]+/, '')}`;
}

export function isResetPasswordPath(): boolean {
  return window.location.pathname.replace(/[/]$/, '') ===
    appPath('reset-password');
}
