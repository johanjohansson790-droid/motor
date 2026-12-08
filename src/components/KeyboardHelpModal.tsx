import React, { useEffect, useRef } from 'react';
import { NAV_SHORTCUT_ORDER } from '../hooks/useGlobalShortcuts';
import type { Dict } from '../i18n';
import type { LanguageCode } from '../storage/database';

export interface KeyboardHelpModalProps {
  isOpen: boolean;
  lang: LanguageCode;
  dict: Dict;
  onClose: () => void;
}

interface ShortcutRow {
  keys: string[];
  description: string;
}

interface ShortcutGroup {
  title: string;
  rows: ShortcutRow[];
}

const KBD_STYLE: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  minWidth: 28,
  height: 26,
  padding: '0 8px',
  borderRadius: 6,
  border: '1px solid var(--border-strong)',
  background: 'var(--surface-machined)',
  boxShadow: 'var(--bevel-top)',
  color: 'var(--ink-primary)',
  fontFamily: 'var(--font-mono)',
  fontSize: 12,
  fontWeight: 700,
  lineHeight: 1,
};

export const KeyboardHelpModal: React.FC<KeyboardHelpModalProps> = ({
  isOpen,
  lang,
  dict,
  onClose,
}) => {
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeBtnRef.current?.focus();

    return () => {
      previousFocusRef.current?.focus();
    };
  }, [isOpen]);

  if (!isOpen) {
    return null;
  }

  const sv = lang === 'sv';

  const navRows: ShortcutRow[] = NAV_SHORTCUT_ORDER.map((section, idx) => ({
    keys: ['Alt', idx === 9 ? '0' : String(idx + 1)],
    description: dict.nav[section],
  }));

  const groups: ShortcutGroup[] = [
    {
      title: sv ? 'Globala genvägar' : 'Global Actions',
      rows: [
        {
          keys: ['Ctrl / ⌘', 'S'],
          description: sv
            ? 'Spara aktiv motor & ECU-kalibrering'
            : 'Save active engine & ECU calibration',
        },
        {
          keys: ['?'],
          description: sv
            ? 'Visa eller dölj tangentbordsgenvägar'
            : 'Toggle keyboard shortcuts help',
        },
        {
          keys: ['Esc'],
          description: sv ? 'Stäng dialogruta' : 'Close dialog',
        },
      ],
    },
    {
      title: sv ? 'Konstruktör & ECU Tuning' : 'Designer & ECU Workbench',
      rows: [
        {
          keys: ['Ctrl / ⌘', 'Z'],
          description: sv ? 'Ångra senaste ändring' : 'Undo last edit',
        },
        {
          keys: ['Ctrl / ⌘', 'Y'],
          description: sv ? 'Gör om ändring' : 'Redo edit',
        },
        {
          keys: ['←', '↑', '→', '↓'],
          description: sv
            ? 'Navigera mellan 2D ECU-celler'
            : 'Navigate 2D ECU table cells',
        },
        {
          keys: ['+', '−'],
          description: sv
            ? 'Justera markerad ECU-cell'
            : 'Adjust selected ECU cell',
        },
      ],
    },
    {
      title: sv ? 'Dyno, Fordonstest & 3D Studio' : 'Dyno, Vehicle Test & 3D Studio',
      rows: [
        {
          keys: ['Space'],
          description: sv
            ? 'Spela upp / Pausa tidslinje eller 3D'
            : 'Play / Pause timeline or 3D playback',
        },
        {
          keys: ['←', '→'],
          description: sv
            ? 'Stega tidslinje (Shift = 10×)'
            : 'Scrub timeline (Shift = 10×)',
        },
      ],
    },
    {
      title: sv ? 'Snabbnavigering (10 vyer)' : 'Quick Navigation (10 Views)',
      rows: navRows,
    },
  ];

  return (
    <div
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 200,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
        background: 'rgba(4, 6, 9, 0.78)',
        backdropFilter: 'blur(6px)',
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="keyboard-help-title"
        data-testid="keyboard-help-modal"
        className="panel"
        style={{
          width: '100%',
          maxWidth: 740,
          maxHeight: '86vh',
          overflowY: 'auto',
          background: 'var(--surface-panel-solid)',
          border: '1px solid var(--border-strong)',
          boxShadow: '0 24px 64px rgba(0, 0, 0, 0.8)',
          display: 'flex',
          flexDirection: 'column',
          gap: 16,
        }}
      >
        <div
          className="panel-header"
          style={{
            marginBottom: 0,
            paddingBottom: 12,
            borderBottom: '1px solid var(--border-subtle)',
          }}
        >
          <div>
            <h2
              id="keyboard-help-title"
              style={{
                margin: 0,
                fontSize: 18,
                fontWeight: 700,
                color: 'var(--ink-primary)',
                letterSpacing: '-0.01em',
              }}
            >
              {sv ? 'Tangentbordsgenvägar' : 'Keyboard Shortcuts'}
            </h2>
            <p
              style={{
                margin: '4px 0 0',
                fontSize: 13,
                color: 'var(--ink-secondary)',
              }}
            >
              {sv
                ? 'Inmatningssäkra genvägar för dator och iPad-tangentbord.'
                : 'Input-safe shortcuts for desktop and iPad hardware keyboards.'}
            </p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            id="btn-shortcuts-close"
            className="btn btn-sm"
            onClick={onClose}
            aria-label={sv ? 'Stäng tangentbordsgenvägar' : 'Close keyboard shortcuts'}
            style={{ minWidth: 44, minHeight: 44 }}
          >
            {sv ? 'Stäng' : 'Close'} (Esc)
          </button>
        </div>

        <div className="two-col-grid" style={{ gap: 14 }}>
          {groups.map((group) => (
            <section
              key={group.title}
              style={{
                background: 'var(--surface-inset)',
                border: '1px solid var(--border-subtle)',
                borderRadius: 'var(--radius-sm)',
                padding: 12,
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <h3
                className="panel-title"
                style={{
                  fontSize: 12,
                  color: 'var(--accent-cyan)',
                  marginBottom: 2,
                }}
              >
                {group.title}
              </h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                {group.rows.map((row) => (
                  <div
                    key={`${group.title}-${row.keys.join('+')}-${row.description}`}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      fontSize: 13,
                      paddingBottom: 6,
                      borderBottom: '1px solid var(--border-subtle)',
                    }}
                  >
                    <span style={{ color: 'var(--ink-secondary)' }}>{row.description}</span>
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        flexShrink: 0,
                      }}
                    >
                      {row.keys.map((k, idx) => (
                        <React.Fragment key={`${k}-${idx}`}>
                          {idx > 0 && (
                            <span style={{ color: 'var(--ink-muted)', fontSize: 11 }}>+</span>
                          )}
                          <kbd style={KBD_STYLE}>{k}</kbd>
                        </React.Fragment>
                      ))}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
};
