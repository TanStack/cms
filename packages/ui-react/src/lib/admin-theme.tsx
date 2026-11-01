/**
 * Admin light / dark / system theme. The admin chrome styles itself from the
 * `--cms-admin-*` tokens in styles.css; this hook decides which palette is
 * active by writing `data-cms-theme="light" | "dark"` on `<html>`.
 *
 * The user's preference (`light`, `dark`, or `system`) is persisted in
 * localStorage. `system` follows `prefers-color-scheme` and tracks changes
 * live. To avoid a flash of the wrong theme, `adminThemeScript` runs the same
 * resolution synchronously in `<head>` before first paint — see __root.tsx.
 */
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'

export type AdminThemePreference = 'light' | 'dark' | 'system'
export type ResolvedAdminTheme = 'light' | 'dark'

export const ADMIN_THEME_STORAGE_KEY = 'tanstack-cms:admin-theme'
const PREFERENCES: ReadonlyArray<AdminThemePreference> = [
  'light',
  'dark',
  'system',
]

function isPreference(value: unknown): value is AdminThemePreference {
  return typeof value === 'string' && PREFERENCES.includes(value as never)
}

/** The stored preference, defaulting to `system`. */
export function readStoredPreference(): AdminThemePreference {
  try {
    const raw = localStorage.getItem(ADMIN_THEME_STORAGE_KEY)
    if (isPreference(raw)) return raw
  } catch {
    // Storage unavailable (SSR, privacy mode) — fall through to default.
  }
  return 'system'
}

function prefersDark(): boolean {
  try {
    return (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches
    )
  } catch {
    return false
  }
}

/** Resolve a preference to a concrete palette. */
export function resolveTheme(
  preference: AdminThemePreference,
  systemDark: boolean,
): ResolvedAdminTheme {
  if (preference === 'system') return systemDark ? 'dark' : 'light'
  return preference
}

/** Apply the resolved palette to the document so CSS token overrides kick in. */
export function applyTheme(resolved: ResolvedAdminTheme): void {
  try {
    document.documentElement.setAttribute('data-cms-theme', resolved)
    document.documentElement.style.colorScheme = resolved
  } catch {
    // No document (SSR) — the inline head script covers first paint.
  }
}

/**
 * Inline script (stringified) that resolves and applies the admin theme in
 * `<head>` before paint, reading the same storage key. Rendered into a
 * `<script>` tag via `dangerouslySetInnerHTML` so there is no FOUC.
 */
export const adminThemeScript = `(function(){try{var k=${JSON.stringify(
  ADMIN_THEME_STORAGE_KEY,
)};var p=localStorage.getItem(k);if(p!=='light'&&p!=='dark'&&p!=='system')p='system';var d=p==='dark'||(p==='system'&&window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches);var t=d?'dark':'light';document.documentElement.setAttribute('data-cms-theme',t);document.documentElement.style.colorScheme=t;}catch(e){}})();`

function subscribeSystem(onChange: () => void): () => void {
  if (
    typeof window === 'undefined' ||
    typeof window.matchMedia !== 'function'
  ) {
    return () => {}
  }
  const mql = window.matchMedia('(prefers-color-scheme: dark)')
  mql.addEventListener('change', onChange)
  return () => mql.removeEventListener('change', onChange)
}

/** Track `prefers-color-scheme: dark`, re-rendering when the OS setting flips. */
function useSystemDark(): boolean {
  return useSyncExternalStore(
    subscribeSystem,
    () => prefersDark(),
    () => false,
  )
}

export interface AdminThemeState {
  /** The user's stored choice. */
  preference: AdminThemePreference
  /** The palette actually in effect right now. */
  resolved: ResolvedAdminTheme
  /** Persist a new preference and apply it. */
  setPreference: (next: AdminThemePreference) => void
  /** Cycle light → dark → system → light. */
  cycle: () => void
}

/**
 * Admin theme controller: current preference, the resolved palette, and
 * setters. Keeps `data-cms-theme` in sync as the preference or OS setting
 * changes.
 */
export function useAdminTheme(): AdminThemeState {
  const systemDark = useSystemDark()
  const [preference, setPreferenceState] =
    useState<AdminThemePreference>('system')

  // Read storage after mount to keep SSR output deterministic (the head script
  // already applied the right theme before hydration).
  useEffect(() => {
    setPreferenceState(readStoredPreference())
  }, [])

  const resolved = resolveTheme(preference, systemDark)

  useEffect(() => {
    applyTheme(resolved)
  }, [resolved])

  const setPreference = useCallback((next: AdminThemePreference) => {
    setPreferenceState(next)
    try {
      localStorage.setItem(ADMIN_THEME_STORAGE_KEY, next)
    } catch {
      // Ignore unwritable storage.
    }
  }, [])

  const cycle = useCallback(() => {
    setPreferenceState((prev) => {
      const order: Record<AdminThemePreference, AdminThemePreference> = {
        light: 'dark',
        dark: 'system',
        system: 'light',
      }
      const next = order[prev]
      try {
        localStorage.setItem(ADMIN_THEME_STORAGE_KEY, next)
      } catch {
        // Ignore unwritable storage.
      }
      return next
    })
  }, [])

  return { preference, resolved, setPreference, cycle }
}
