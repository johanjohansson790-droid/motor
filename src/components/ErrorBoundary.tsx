import React from 'react';
import { clearAllSavedData, exportFullBackup } from '../storage/database';
import { downloadTextFile } from '../utils/download';

export interface ErrorBoundaryProps {
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
  componentStack: string | null;
  confirmingReset: boolean;
  busyAction: 'export' | 'reset' | null;
  statusMessage: string | null;
  statusIsError: boolean;
}

/**
 * OLED-styled top-level React ErrorBoundary catching render & lifecycle crashes.
 * Provides 3 touch-safe (>= 44px) recovery actions: Reload, Export Backup JSON, and 2-tap Safe Reset.
 */
export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      error: null,
      componentStack: null,
      confirmingReset: false,
      busyAction: null,
      statusMessage: null,
      statusIsError: false,
    };
  }

  public static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return {
      hasError: true,
      error,
    };
  }

  public override componentDidCatch(error: Error, info: React.ErrorInfo): void {
    this.setState({
      error,
      componentStack: info.componentStack ?? null,
    });
    // Keep console diagnostic for browser DevTools without throwing
    // eslint-disable-next-line no-console
    console.error('[Engine Works ErrorBoundary]', error, info.componentStack);
  }

  private handleReload = (): void => {
    window.location.reload();
  };

  private handleExportBackup = async (): Promise<void> => {
    this.setState({
      busyAction: 'export',
      statusMessage: null,
      statusIsError: false,
    });
    try {
      const json = await exportFullBackup();
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      downloadTextFile(
        `engine-works-recovery-backup-${stamp}.json`,
        json,
        'application/json',
      );
      this.setState({
        busyAction: null,
        statusMessage: 'Backup JSON exported cleanly.',
        statusIsError: false,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.setState({
        busyAction: null,
        statusMessage: `Backup export failed: ${msg}`,
        statusIsError: true,
      });
    }
  };

  private handleStartReset = (): void => {
    this.setState({
      confirmingReset: true,
      statusMessage: null,
      statusIsError: false,
    });
  };

  private handleCancelReset = (): void => {
    this.setState({ confirmingReset: false });
  };

  private handleConfirmReset = async (): Promise<void> => {
    this.setState({
      busyAction: 'reset',
      statusMessage: null,
      statusIsError: false,
    });
    try {
      await clearAllSavedData();
      window.location.reload();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.setState({
        busyAction: null,
        confirmingReset: false,
        statusMessage: `Safe reset failed: ${msg}`,
        statusIsError: true,
      });
    }
  };

  public override render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const { error, componentStack, confirmingReset, busyAction, statusMessage, statusIsError } =
      this.state;
    const errorTitle = error?.name ? `${error.name}` : 'Runtime Error';
    const errorMessage = error?.message || 'An unexpected rendering or simulation error occurred.';

    return (
      <div
        role="alert"
        data-testid="error-boundary-fallback"
        style={{
          minHeight: '100vh',
          width: '100%',
          background: 'var(--bg-oled, #07090c)',
          color: 'var(--ink-primary, #f1f5f9)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '24px 16px',
          fontFamily: 'var(--font-sans, system-ui, sans-serif)',
        }}
      >
        <div
          className="panel"
          style={{
            maxWidth: 620,
            width: '100%',
            background: 'var(--surface-panel, linear-gradient(168deg, #131922 0%, #0d1219 100%))',
            border: '1px solid rgba(239, 68, 68, 0.42)',
            borderRadius: 'var(--radius-md, 12px)',
            padding: 24,
            display: 'flex',
            flexDirection: 'column',
            gap: 16,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
            <span
              className="mono"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
                padding: '4px 10px',
                borderRadius: 999,
                fontSize: 12,
                fontWeight: 700,
                letterSpacing: '0.06em',
                textTransform: 'uppercase',
                background: 'var(--accent-critical-soft, rgba(239, 68, 68, 0.16))',
                color: '#fca5a5',
                border: '1px solid rgba(239, 68, 68, 0.4)',
              }}
            >
              FAULT RECOVERY · ENGINE WORKS
            </span>
            <span className="mono" style={{ fontSize: 12, color: 'var(--ink-muted, #64748b)' }}>
              {errorTitle}
            </span>
          </div>

          <div>
            <h1
              style={{
                margin: 0,
                fontSize: 22,
                fontWeight: 700,
                color: 'var(--ink-primary, #f1f5f9)',
              }}
            >
              Simulation UI encountered an unexpected error
            </h1>
            <p
              style={{
                margin: '8px 0 0',
                fontSize: 14,
                color: 'var(--ink-secondary, #94a3b8)',
                lineHeight: 1.5,
              }}
            >
              Your saved engines, dyno runs, and settings in IndexedDB remain intact. Reload the
              application, export a JSON backup first, or perform a Safe Reset if corrupted local
              data prevents startup.
            </p>
          </div>

          <div
            className="mono"
            style={{
              background: 'var(--surface-inset, #080b10)',
              border: '1px solid var(--border-subtle, rgba(226, 232, 240, 0.08))',
              borderRadius: 'var(--radius-sm, 8px)',
              padding: '12px 14px',
              fontSize: 13,
              color: '#fca5a5',
              wordBreak: 'break-word',
            }}
          >
            {errorMessage}
          </div>

          {componentStack && (
            <details
              style={{
                background: 'var(--surface-inset, #080b10)',
                border: '1px solid var(--border-subtle, rgba(226, 232, 240, 0.08))',
                borderRadius: 'var(--radius-sm, 8px)',
                padding: '10px 12px',
              }}
            >
              <summary
                style={{
                  cursor: 'pointer',
                  fontSize: 12,
                  fontWeight: 600,
                  color: 'var(--ink-secondary, #94a3b8)',
                  minHeight: 32,
                  display: 'flex',
                  alignItems: 'center',
                }}
              >
                Technical stack details
              </summary>
              <pre
                className="mono"
                style={{
                  margin: '8px 0 0',
                  fontSize: 11,
                  lineHeight: 1.45,
                  color: 'var(--ink-muted, #64748b)',
                  overflowX: 'auto',
                  whiteSpace: 'pre-wrap',
                }}
              >
                {componentStack.trim()}
              </pre>
            </details>
          )}

          {statusMessage && (
            <div
              className="mono"
              style={{
                padding: '10px 12px',
                borderRadius: 'var(--radius-sm, 8px)',
                fontSize: 13,
                background: statusIsError
                  ? 'var(--accent-critical-soft, rgba(239, 68, 68, 0.16))'
                  : 'var(--accent-emerald-soft, rgba(16, 185, 129, 0.14))',
                color: statusIsError ? '#fca5a5' : '#6ee7b7',
                border: `1px solid ${
                  statusIsError ? 'rgba(239, 68, 68, 0.36)' : 'rgba(16, 185, 129, 0.36)'
                }`,
              }}
            >
              {statusMessage}
            </div>
          )}

          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 10,
              marginTop: 4,
            }}
          >
            <button
              type="button"
              className="btn btn-primary"
              style={{ minHeight: 44, minWidth: 44, flex: '1 1 140px' }}
              disabled={busyAction !== null}
              onClick={this.handleReload}
            >
              Reload
            </button>

            <button
              type="button"
              className="btn btn-secondary"
              style={{ minHeight: 44, minWidth: 44, flex: '1 1 180px' }}
              disabled={busyAction !== null}
              onClick={this.handleExportBackup}
            >
              {busyAction === 'export' ? 'Exporting…' : 'Export Backup JSON'}
            </button>

            {!confirmingReset ? (
              <button
                type="button"
                className="btn btn-danger"
                style={{ minHeight: 44, minWidth: 44, flex: '1 1 150px' }}
                disabled={busyAction !== null}
                onClick={this.handleStartReset}
              >
                Safe Reset
              </button>
            ) : (
              <div
                style={{
                  width: '100%',
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  gap: 10,
                  padding: 12,
                  borderRadius: 'var(--radius-sm, 8px)',
                  background: 'var(--accent-critical-soft, rgba(239, 68, 68, 0.14))',
                  border: '1px solid rgba(239, 68, 68, 0.42)',
                }}
              >
                <span
                  style={{
                    flex: '1 1 220px',
                    fontSize: 13,
                    color: '#fecaca',
                    fontWeight: 600,
                  }}
                >
                  Clear all local saved engines, runs & settings and reload?
                </span>
                <button
                  type="button"
                  className="btn"
                  style={{ minHeight: 44, minWidth: 44 }}
                  disabled={busyAction !== null}
                  onClick={this.handleCancelReset}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn btn-danger"
                  style={{ minHeight: 44, minWidth: 44, fontWeight: 700 }}
                  disabled={busyAction !== null}
                  onClick={this.handleConfirmReset}
                >
                  {busyAction === 'reset' ? 'Resetting…' : 'Confirm Safe Reset'}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }
}
