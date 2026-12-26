const API_BASE = import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:4100/api/v1';

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) { super(message); this.status = status; this.code = code; }
}

export async function api<T>(path: string, token?: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  if (token) headers.set('Authorization', `Bearer ${token}`);
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, { ...init, headers });
  } catch {
    throw new ApiError('Network unavailable. Your local copy is safe; retry when connected.', 0, 'NETWORK_UNAVAILABLE');
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError(data?.error?.message ?? 'Request failed.', response.status, data?.error?.code);
  return data as T;
}

export async function login(email: string, password: string) {
  return api<{ token: string; user: import('./types').User; expiresInSeconds: number }>('/auth/login', undefined,
    { method: 'POST', body: JSON.stringify({ email, password }) });
}
