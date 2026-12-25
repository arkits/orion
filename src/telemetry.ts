import * as Sentry from '@sentry/react';

declare const __RELEASE__: string;
declare const __DEPLOY_ENV__: string;

// A DSN only allows sending events, so it is safe to ship.
const DSN = 'https://39c5a4fbfb86dd9ea37cb0a674cad932@o425745.ingest.us.sentry.io/4512661628256256';

let allowed = true;

/** Crash reports and frame-time samples, from deployed builds only. */
export function startTelemetry(enabled: boolean): void {
  allowed = enabled;
  Sentry.init({
    dsn: DSN,
    enabled: __DEPLOY_ENV__ !== 'local',
    environment: __DEPLOY_ENV__,
    release: __RELEASE__ || undefined,
    dataCollection: { userInfo: false, cookies: false, httpHeaders: false, httpBodies: [] },
    integrations: [Sentry.browserTracingIntegration()],
    tracesSampleRate: 0.2,
    ignoreErrors: ['ResizeObserver loop', /pointer ?lock/i],
    beforeSend: (event) => (allowed ? event : null),
    beforeSendTransaction: (event) => (allowed ? event : null),
    beforeSendLog: (log) => (allowed ? log : null),
  });
}

export const allowTelemetry = (value: boolean): void => {
  allowed = value;
};

export function report(error: unknown, where: string): void {
  console.error(where, error);
  Sentry.captureException(error, { tags: { where } });
}

/** What the player's machine is, attached to later reports. */
export function describeMachine(info: Record<string, string | number | boolean>): void {
  Sentry.setContext('graphics', info);
}

export { Sentry };
