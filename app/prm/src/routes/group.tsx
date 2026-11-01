import { createFileRoute } from '@tanstack/react-router'
import { GroupOrEventDetailView } from '../components/group-detail-view'

export const Route = createFileRoute('/groups/$id')({
  component: GroupDetailPage,
})

function GroupDetailPage() {
  const { id } = Route.useParams()
  return <GroupOrEventDetailView id={id} />
}
