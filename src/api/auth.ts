export type AuthUser = {
  id: string;
  username: string;
  createdAt: number;
};

export type AuthResult = {
  ok: boolean;
  status?: number;
  token?: string;
  user?: AuthUser;
  error?: string;
};

async function request<T>(url: string, init?: RequestInit, timeoutMs = 12000): Promise<AuthResult & { data?: T }> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: ctl.signal });
    const text = await res.text();
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return {
        ok: false,
        status: res.status,
        error: '账号服务返回了非 JSON 内容，请确认书源地址指向本机桥接（127.0.0.1:7788）',
      };
    }
    const data = json as T & { ok?: boolean; token?: string; user?: AuthUser; error?: string };
    if (!res.ok || !data?.ok) {
      return { ok: false, status: res.status, error: data?.error || `请求失败（HTTP ${res.status}）` };
    }
    return { ok: true, status: res.status, data };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error && e.name === 'AbortError' ? '请求超时，请检查网络' : e instanceof Error ? e.message : '网络请求失败',
    };
  } finally {
    clearTimeout(timer);
  }
}

const baseOf = (base: string) => base.replace(/\/+$/, '');

export async function registerAccount(base: string, username: string, password: string): Promise<AuthResult> {
  const r = await request<{ token: string; user: AuthUser }>(`${baseOf(base)}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  if (!r.ok || !r.data) return { ok: false, status: r.status, error: r.error };
  return { ok: true, status: r.status, token: r.data.token, user: r.data.user };
}

export async function loginAccount(base: string, username: string, password: string): Promise<AuthResult> {
  const r = await request<{ token: string; user: AuthUser }>(`${baseOf(base)}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  if (!r.ok || !r.data) return { ok: false, status: r.status, error: r.error };
  return { ok: true, status: r.status, token: r.data.token, user: r.data.user };
}

export async function fetchMe(base: string, token: string): Promise<AuthResult> {
  const r = await request<{ user: AuthUser }>(`${baseOf(base)}/api/auth/me`, {
    headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
  });
  if (!r.ok || !r.data?.user) return { ok: false, status: r.status, error: r.error };
  return { ok: true, status: r.status, user: r.data.user };
}

export async function logoutAccount(base: string, token: string): Promise<void> {
  await request(`${baseOf(base)}/api/auth/logout`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: `Bearer ${token}` },
    body: '{}',
  }, 5000);
}
