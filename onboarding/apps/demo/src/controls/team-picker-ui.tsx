import { registerControlUI } from '@tanstack/onboarding-react'
import type { ControlRenderProps } from '@tanstack/onboarding-react'
import { TEAMS } from './team-picker'

function TeamPicker({ value, onChange, disabled }: ControlRenderProps) {
  const selected = Array.isArray(value) ? (value as Array<string>) : []

  function toggle(id: string) {
    if (selected.includes(id)) onChange(selected.filter((x) => x !== id))
    else onChange([...selected, id])
  }

  return (
    <div className="team-picker" role="group" aria-label="Favorite teams">
      {TEAMS.map((team) => {
        const on = selected.includes(team.id)
        return (
          <button
            key={team.id}
            type="button"
            className={on ? 'team on' : 'team'}
            aria-pressed={on}
            disabled={disabled}
            onClick={() => toggle(team.id)}
          >
            {team.label}
          </button>
        )
      })}
    </div>
  )
}

registerControlUI('sports.teamPicker', TeamPicker)
