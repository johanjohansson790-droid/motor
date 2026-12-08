import { useEffect, useRef } from 'react';
import type { NavSection } from '../views/HomeView';

/**
 * Canonical Alt+1..9,0 navigation mapping across all 10 application views.
 */
export const NAV_SHORTCUT_ORDER: readonly NavSection[] = [
  'home',
  'designer',
  'studio3d',
  'ecu',
  'library',
  'dyno',
  'vehicle',
  'compare',
  'challenges',
  'settings',
] as const;

const DIGIT_TO_NAV_INDEX: Readonly<Record<string, number>> = {
  '1': 0,
  '2': 1,
  '3': 2,
  '4': 3,
  '5': 4,
  '6': 5,
  '7': 6,
  '8': 7,
  '9': 8,
  '0': 9,
  Digit1: 0,
  Digit2: 1,
  Digit3: 2,
  Digit4: 3,
  Digit5: 4,
  Digit6: 5,
  Digit7: 6,
  Digit8: 7,
  Digit9: 8,
  Digit0: 9,
};

export interface GlobalShortcutsOptions {
  onNavigate: (section: NavSection) => void;
  onSave: () => void;
  onToggleHelp: () => void;
  onCloseHelp: () => void;
  isHelpOpen: boolean;
  enabled?: boolean;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    return true;
  }
  if (target.isContentEditable) {
    return true;
  }
  return Boolean(target.closest('[contenteditable="true"], [contenteditable=""]'));
}

/**
 * Input-safe global keyboard shortcut handler for desktop & iPad hardware keyboards:
 * - Ctrl/Cmd+S: triggers save callback (active even while editing inputs)
 * - Escape: closes the keyboard help dialog when open (active everywhere)
 * - Alt+1..9,0: switches across all 10 views (ignored inside editable fields)
 * - ?: toggles the keyboard shortcut cheat-sheet modal (ignored inside editable fields)
 */
export function useGlobalShortcuts(options: GlobalShortcutsOptions): void {
  const optionsRef = useRef<GlobalShortcutsOptions>(options);
  optionsRef.current = options;

  useEffect(() => {
    if (options.enabled === false) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      const current = optionsRef.current;
      if (current.enabled === false) return;

      // 1. Escape closes open keyboard help modal regardless of focus target
      if (event.key === 'Escape') {
        if (current.isHelpOpen) {
          event.preventDefault();
          current.onCloseHelp();
        }
        return;
      }

      // 2. Ctrl/Cmd+S saves active engine/calibration regardless of focus target
      if (
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === 's'
      ) {
        event.preventDefault();
        current.onSave();
        return;
      }

      // 3. Ignore remaining global shortcuts when typing/editing inside form controls
      if (isEditableTarget(event.target)) {
        return;
      }

      // 4. Alt+1..9,0 switches between the 10 views
      if (event.altKey && !event.ctrlKey && !event.metaKey) {
        const idx =
          DIGIT_TO_NAV_INDEX[event.key] ?? DIGIT_TO_NAV_INDEX[event.code];
        if (idx !== undefined) {
          const targetSection = NAV_SHORTCUT_ORDER[idx];
          if (targetSection) {
            event.preventDefault();
            current.onNavigate(targetSection);
            if (current.isHelpOpen) {
              current.onCloseHelp();
            }
          }
          return;
        }
      }

      // 5. '?' toggles the keyboard shortcuts cheat-sheet modal
      if (
        event.key === '?' &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey
      ) {
        event.preventDefault();
        current.onToggleHelp();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [options.enabled]);
}
