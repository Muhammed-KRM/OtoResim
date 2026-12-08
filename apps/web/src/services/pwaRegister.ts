export interface RegisterPwaOptions {
  /** Service Worker dosya yolu (varsayılan: '/sw.js'). */
  swUrl?: string;
  /** Service Worker kapsamı (varsayılan: '/'). */
  scope?: string;
  /** Geliştirme modunda kayda izin ver (varsayılan: false). */
  allowInDev?: boolean;
}

export interface PwaRegistrationResult {
  registered: boolean;
  registration?: ServiceWorkerRegistration;
  reason?: 'unsupported' | 'test-env' | 'dev-skipped' | 'insecure-context' | 'error';
}

function isTestEnvironment(): boolean {
  try {
    const env = (import.meta as ImportMeta & { env?: Record<string, unknown> }).env;
    if (!env) {
      return false;
    }
    if (env.MODE === 'test' || Boolean(env.VITEST)) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

function isDevEnvironment(): boolean {
  try {
    const env = (import.meta as ImportMeta & { env?: Record<string, unknown> }).env;
    return Boolean(env?.DEV);
  } catch {
    return false;
  }
}

/**
 * OtoResim PWA Service Worker kaydını yalnızca tarayıcı ortamında güvenli biçimde yapar.
 * Test ve geliştirme ortamlarında (veya desteklenmeyen ortamlarda) sessizce atlanır.
 */
export async function registerPwa(
  options: RegisterPwaOptions = {}
): Promise<PwaRegistrationResult> {
  if (
    typeof window === 'undefined' ||
    typeof navigator === 'undefined' ||
    !('serviceWorker' in navigator)
  ) {
    return { registered: false, reason: 'unsupported' };
  }

  if (isTestEnvironment()) {
    return { registered: false, reason: 'test-env' };
  }

  if (isDevEnvironment() && !options.allowInDev) {
    return { registered: false, reason: 'dev-skipped' };
  }

  const isLocalhost =
    window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost';
  if (typeof window.isSecureContext === 'boolean' && !window.isSecureContext && !isLocalhost) {
    return { registered: false, reason: 'insecure-context' };
  }

  const swUrl = options.swUrl ?? '/sw.js';
  const scope = options.scope ?? '/';

  try {
    const registration = await navigator.serviceWorker.register(swUrl, { scope });
    return { registered: true, registration };
  } catch {
    return { registered: false, reason: 'error' };
  }
}

/** Mevcut Service Worker kayıtlarını sessizce temizler (hata kurtarma/bakım için). */
export async function unregisterPwa(): Promise<boolean> {
  if (
    typeof window === 'undefined' ||
    typeof navigator === 'undefined' ||
    !('serviceWorker' in navigator)
  ) {
    return false;
  }

  try {
    const registrations = await navigator.serviceWorker.getRegistrations();
    await Promise.all(registrations.map((reg) => reg.unregister()));
    return true;
  } catch {
    return false;
  }
}
