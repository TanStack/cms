import { createFileRoute } from '@tanstack/react-router'
import { GroupOrEventDetailView } from '../components/group-detail-view'

export const Route = createFileRoute('/events/$id')({
  component: EventPage,
})

function EventPage() {
  const { id } = Route.useParams()
  return <GroupOrEventDetailView id={id} />
}
