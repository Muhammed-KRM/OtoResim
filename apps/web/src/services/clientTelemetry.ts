import { apiClient, type ClientErrorPayload } from './apiClient.js';

let telemetryInstalled = false;
let activeCleanup: (() => void) | null = null;
let isSendingReport = false;

function formatErrorPayload(
  errorType: string,
  rawMessage: string,
  stack?: string,
  contextVars?: Record<string, unknown>,
): ClientErrorPayload {
  return {
    error_type: errorType.slice(0, 128) || 'ClientError',
    message: rawMessage.slice(0, 2000) || 'Bilinmeyen istemci hatasi',
    stack_trace: (stack ?? '').slice(0, 8000),
    context_vars: contextVars ?? {},
    recovery_action: 'Sayfayi yenileyin veya son snapshot kaydina donun.',
  };
}

function dispatchTelemetry(payload: ClientErrorPayload): void {
  if (isSendingReport) return;
  isSendingReport = true;
  void apiClient
    .reportClientError(payload)
    .catch(() => {
      // Telemetri gönderim hatası uygulamayı kilitlememeli
    })
    .finally(() => {
      isSendingReport = false;
    });
}

/**
 * Global `window.onerror` ve `unhandledrejection` dinleyicilerini tek seferlik kurar.
 * Test ve SSR ortamlarında güvenlidir; dönen temizleyici işlevle kaldırılabilir.
 */
export function installClientTelemetry(): () => void {
  if (typeof window === 'undefined') {
    return () => {};
  }

  if (telemetryInstalled && activeCleanup) {
    return activeCleanup;
  }

  const handleWindowError = (event: ErrorEvent): void => {
    const err = event.error as Error | undefined;
    const payload = formatErrorPayload(
      err?.name ?? 'WindowError',
      event.message || err?.message || 'Yakalanmayan pencere hatasi',
      err?.stack,
      {
        filename: event.filename,
        lineno: event.lineno,
        colno: event.colno,
      },
    );
    dispatchTelemetry(payload);
  };

  const handleUnhandledRejection = (event: PromiseRejectionEvent): void => {
    const reason = event.reason;
    let errorType = 'UnhandledRejection';
    let message = 'Yakalanmayan Promise reddi';
    let stack = '';

    if (reason instanceof Error) {
      errorType = reason.name || errorType;
      message = reason.message || message;
      stack = reason.stack ?? '';
    } else if (typeof reason === 'string') {
      message = reason;
    } else if (reason != null) {
      try {
        message = JSON.stringify(reason);
      } catch {
        message = String(reason);
      }
    }

    dispatchTelemetry(formatErrorPayload(errorType, message, stack));
  };

  window.addEventListener('error', handleWindowError);
  window.addEventListener('unhandledrejection', handleUnhandledRejection);
  telemetryInstalled = true;

  activeCleanup = () => {
    window.removeEventListener('error', handleWindowError);
    window.removeEventListener('unhandledrejection', handleUnhandledRejection);
    telemetryInstalled = false;
    activeCleanup = null;
  };

  return activeCleanup;
}
