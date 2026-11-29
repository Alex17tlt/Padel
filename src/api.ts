const TOKEN_STORAGE_KEY = 'padel_invite_token';

export function getSavedInviteToken(): string {
  return localStorage.getItem(TOKEN_STORAGE_KEY) || '';
}

export function saveInviteToken(token: string): void {
  if (token) {
    localStorage.setItem(TOKEN_STORAGE_KEY, token.trim());
  }
}

export async function apiFetch<T>(
  url: string,
  options: RequestInit = {}
): Promise<T> {
  const token = getSavedInviteToken();
  const headers = new Headers(options.headers || {});
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('x-invite-token', token);
  }

  const res = await fetch(url, {
    ...options,
    headers,
    credentials: 'same-origin',
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Ошибка запроса (${res.status})`);
  }
  return data as T;
}
