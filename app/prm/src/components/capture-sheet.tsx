/**
 * Mobile-first Quick Capture sheet ("+" button in bottom nav and header).
 *
 * Designed for pocket use at a conference, meetup, or playground:
 * - Type a name (autocompletes existing people including AKAs, or creates a new person)
 * - If creating a new person: optional headline ("what they do"), pronouns, and photo
 * - One-line note / interaction summary + kind + optional group/event context
 *   (defaults to an active/today event if one is happening)
 */
import { useLiveQuery } from '@tanstack/react-db'
import { useMemo, useState } from 'react'
import { slugify } from '@tanstack/cms-core'
import { useCmsAuth } from '@tanstack/cms-ui-react'
import {
  groupsCollection,
  interactionsCollection,
  peopleCollection,
} from '../db'
import { INTERACTION_KIND_OPTIONS } from '../collections'
import {
  Avatar,
  Button,
  Eyebrow,
  cx,
  fieldClass,
  fieldLabelClass,
} from './ui'

export function CaptureSheet({
  open,
  onClose,
}: {
  open: boolean
  onClose: () => void
}) {
  const { user } = useCmsAuth()
  const { data: people } = useLiveQuery({
    query: (q) => q.from({ p: peopleCollection }),
  })
  const { data: groups } = useLiveQuery({
    query: (q) => q.from({ g: groupsCollection }),
  })

  const [query, setQuery] = useState('')
  const [selectedPersonId, setSelectedPersonId] = useState<string | null>(null)
  const [newHeadline, setNewHeadline] = useState('')
  const [newPronouns, setNewPronouns] = useState('')
  const [newAliases, setNewAliases] = useState('')
  const [photoDataUrl, setPhotoDataUrl] = useState<string | null>(null)
  const [kind, setKind] =
    useState<(typeof INTERACTION_KIND_OPTIONS)[number]>('met')
  const [summary, setSummary] = useState('')
  const [followUp, setFollowUp] = useState('')
  const [groupId, setGroupId] = useState<string>('')
  const [saving, setSaving] = useState(false)

  const matchingPeople = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return people.slice(0, 5)
    return people
      .filter((p) => {
        if (p.name.toLowerCase().includes(q)) return true
        if (p.headline?.toLowerCase().includes(q)) return true
        if (
          Array.isArray(p.aliases) &&
          p.aliases.some((a) => a.toLowerCase().includes(q))
        ) {
          return true
        }
        return false
      })
      .slice(0, 6)
  }, [people, query])

  const selectedPerson = useMemo(
    () =>
      selectedPersonId
        ? people.find((p) => String(p.id) === selectedPersonId) ?? null
        : null,
    [people, selectedPersonId],
  )

  function handlePhotoFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setPhotoDataUrl(reader.result)
      }
    }
    reader.readAsDataURL(file)
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    const trimmedName = selectedPerson?.name ?? query.trim()
    if (!trimmedName) return
    setSaving(true)
    const today = new Date().toISOString().slice(0, 10)
    try {
      let personId = selectedPerson ? String(selectedPerson.id) : ''
      if (!selectedPerson) {
        personId = slugify(trimmedName) || `person-${Date.now()}`
        const aliases = newAliases
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
        await peopleCollection.insert({
          id: personId,
          name: trimmedName,
          ...(aliases.length > 0
            ? { aliases, aliasesText: aliases.join(' · ') }
            : {}),
          ...(newPronouns.trim() ? { pronouns: newPronouns.trim() } : {}),
          ...(photoDataUrl ? { photo: photoDataUrl } : {}),
          headline:
            newHeadline.trim() ||
            (summary.trim() ? summary.trim() : `${trimmedName} — quick note`),
          ...(groupId ? { groups: [groupId] } : {}),
          enrichmentStatus: 'new',
          lastContactAt: summary.trim() ? today : undefined,
          published: true,
        })
      } else {
        const existingGroups = Array.isArray(selectedPerson.groups)
          ? selectedPerson.groups
          : []
        const nextGroups =
          groupId && !existingGroups.includes(groupId)
            ? [...existingGroups, groupId]
            : existingGroups
        await peopleCollection.update(personId, (draft) => {
          if (summary.trim()) draft.lastContactAt = today
          if (nextGroups.length !== existingGroups.length) {
            draft.groups = nextGroups
          }
        })
      }

      if (summary.trim()) {
        await interactionsCollection.insert({
          id: `int-${personId}-${Date.now()}`,
          person: personId,
          date: today,
          kind,
          summary: summary.trim(),
          ...(followUp.trim() ? { followUp: followUp.trim() } : {}),
          ...(groupId ? { group: groupId } : {}),
          loggedBy: user?.name ?? user?.email ?? 'User',
          published: true,
        })
      }

      setQuery('')
      setSelectedPersonId(null)
      setNewHeadline('')
      setNewPronouns('')
      setNewAliases('')
      setPhotoDataUrl(null)
      setSummary('')
      setFollowUp('')
      onClose()
    } finally {
      setSaving(false)
    }
  }

  if (!open) return null

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Quick capture"
      className="fixed inset-0 z-50 flex items-end justify-center bg-ink/50 p-0 sm:items-center sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="max-h-[92dvh] w-full max-w-[540px] overflow-y-auto rounded-t-[20px] border border-line bg-surface p-5 text-ink shadow-float sm:rounded-card sm:p-6">
        <div className="mb-4 flex items-center justify-between gap-2">
          <div>
            <Eyebrow>Pocket capture</Eyebrow>
            <h2 className="m-0 font-display text-2xl font-bold">
              Log a person or moment.
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close capture sheet"
            className="inline-flex size-10 cursor-pointer items-center justify-center rounded-full bg-paper text-lg font-bold text-ink-2 hover:text-ink"
          >
            ×
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          {selectedPerson ? (
            <div className="flex items-center justify-between gap-3 rounded-field border border-line bg-paper p-3">
              <div className="flex min-w-0 items-center gap-3">
                <Avatar
                  name={selectedPerson.name}
                  photoUrl={selectedPerson.photo}
                  size={44}
                />
                <div className="min-w-0">
                  <div className="truncate font-display text-base font-bold">
                    {selectedPerson.name}
                  </div>
                  <div className="truncate text-xs text-ink-2">
                    {selectedPerson.headline}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedPersonId(null)
                  setQuery(selectedPerson.name)
                }}
                className="cursor-pointer text-xs font-semibold text-sea"
              >
                Change
              </button>
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              <label className="flex flex-col gap-1">
                <span className={fieldLabelClass}>Who? (name or nickname)</span>
                <input
                  type="text"
                  required
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Type a name or AKA…"
                  className={fieldClass}
                />
              </label>

              {matchingPeople.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {matchingPeople.map((p) => (
                    <button
                      key={String(p.id)}
                      type="button"
                      onClick={() => setSelectedPersonId(String(p.id))}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-line bg-paper px-3 py-1 text-xs font-medium text-ink hover:border-sea"
                    >
                      <span>{p.name}</span>
                      {p.aliases && p.aliases.length > 0 ? (
                        <span className="text-ink-3">
                          ({p.aliases[0]})
                        </span>
                      ) : null}
                    </button>
                  ))}
                </div>
              )}

              {query.trim().length > 0 && (
                <div className="grid grid-cols-1 gap-3 rounded-field border border-line bg-paper p-3 sm:grid-cols-2">
                  <label className="flex flex-col gap-1 sm:col-span-2">
                    <span className={fieldLabelClass}>
                      What do they do / how do you know them?
                    </span>
                    <input
                      type="text"
                      value={newHeadline}
                      onChange={(e) => setNewHeadline(e.target.value)}
                      placeholder="e.g. Maintainer of TanStack Router · or · Maya's dad from soccer"
                      className={fieldClass}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className={fieldLabelClass}>Pronouns (optional)</span>
                    <input
                      type="text"
                      value={newPronouns}
                      onChange={(e) => setNewPronouns(e.target.value)}
                      placeholder="they/them, she/her, he/him"
                      className={fieldClass}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className={fieldLabelClass}>
                      AKAs / nicknames (comma-separated)
                    </span>
                    <input
                      type="text"
                      value={newAliases}
                      onChange={(e) => setNewAliases(e.target.value)}
                      placeholder="Tanner, tannerlinsley"
                      className={fieldClass}
                    />
                  </label>
                  <label className="flex flex-col gap-1 sm:col-span-2">
                    <span className={fieldLabelClass}>Photo (optional)</span>
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      onChange={handlePhotoFile}
                      className="text-xs text-ink-2"
                    />
                  </label>
                </div>
              )}
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <span className={fieldLabelClass}>Interaction kind</span>
            <div className="flex flex-wrap gap-1.5">
              {INTERACTION_KIND_OPTIONS.slice(0, 6).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setKind(k)}
                  className={cx(
                    'min-h-9 cursor-pointer rounded-full px-3 font-mono text-xs font-semibold uppercase',
                    kind === k
                      ? 'bg-ink text-paper'
                      : 'border border-line bg-paper text-ink-2',
                  )}
                >
                  {k}
                </button>
              ))}
            </div>
          </div>

          <label className="flex flex-col gap-1">
            <span className={fieldLabelClass}>One-line note</span>
            <input
              type="text"
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder="What did you talk about or want to remember?"
              className={fieldClass}
            />
          </label>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1">
              <span className={fieldLabelClass}>Follow-up (optional)</span>
              <input
                type="text"
                value={followUp}
                onChange={(e) => setFollowUp(e.target.value)}
                placeholder="Send link / invite to dinner"
                className={fieldClass}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className={fieldLabelClass}>Group or event</span>
              <select
                value={groupId}
                onChange={(e) => setGroupId(e.target.value)}
                className={fieldClass}
              >
                <option value="">None</option>
                {groups.map((g) => (
                  <option key={String(g.id)} value={String(g.id)}>
                    {g.kind === 'event' ? `📅 ${g.name}` : g.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? 'Saving…' : 'Save'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  )
}
