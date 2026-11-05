import { useEffect, useRef } from 'react'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { z } from 'zod'
import type { OnboardingMachine } from '@tanstack/onboarding-core'

/**
 * Search-param schema for wizard routes. Pass it as `validateSearch` so the
 * active step is part of the URL (`/account?step=account-create`) and steps
 * are deep-linkable.
 */
export const wizardStepSearch = z.object({
  step: z.string().optional(),
})

export type WizardStepSearch = z.infer<typeof wizardStepSearch>

/**
 * Two-way sync between the machine's current step and the `?step=` search
 * param. Call it next to `useOnboarding` (the route must validate its search
 * with {@link wizardStepSearch}):
 *
 * - machine `next()`/`back()`/`skip()` → `navigate({ search })` (pushed, so
 *   the browser back button steps backward through the wizard)
 * - URL changes (deep link, browser back/forward) → `machine.goTo(step)`
 * - unknown or hidden step ids in the URL are rewritten (replace) to the
 *   machine's real step
 */
export function useWizardRouterSync(machine: OnboardingMachine) {
  const navigate = useNavigate()
  const search: WizardStepSearch = useSearch({ strict: false })
  const urlStep = search.step
  // Render-time reads keep the effect re-running on either side changing; the
  // effect itself re-reads `machine.state` because render closures can be
  // stale by the time it runs (e.g. StrictMode replays the mount effect after
  // a `goTo` already moved the machine).
  const { stepId: renderStepId, complete: renderComplete } = machine.state

  // The last URL value this hook saw — a change means the *router* moved
  // (back/forward, deep link) rather than the machine.
  const lastUrlStep = useRef<string | undefined | null>(null)
  // A step id from the URL that `goTo` rejected — never retried, always
  // rewritten with `replace` so it doesn't pollute history.
  const badUrlStep = useRef<string | null>(null)

  useEffect(() => {
    const urlChanged = lastUrlStep.current !== urlStep
    lastUrlStep.current = urlStep

    const { stepId, complete } = machine.state
    if (complete || urlStep === stepId) return

    if (urlChanged && urlStep !== undefined && urlStep !== badUrlStep.current) {
      // URL-driven: move the machine to the step named in the URL.
      try {
        machine.goTo(urlStep)
        badUrlStep.current = null
        return
      } catch {
        // Unknown or currently hidden step id — remember it and fall through
        // to rewrite the URL to the machine's real step instead.
        badUrlStep.current = urlStep
      }
    }

    // Machine-driven (or correcting a bad/missing param): reflect the step in
    // the URL. Push for real step changes so browser back works; replace when
    // seeding the param or fixing an invalid one so history stays clean.
    void navigate({
      to: '.',
      search: (prevSearch) => ({ ...prevSearch, step: stepId }),
      replace: urlStep === undefined || urlStep === badUrlStep.current,
    })
  }, [machine, navigate, urlStep, renderStepId, renderComplete])
}
