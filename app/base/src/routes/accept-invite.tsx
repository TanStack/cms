import { createFileRoute } from '@tanstack/react-router'
import { AuthForm } from '../auth-form'

export const Route = createFileRoute('/accept-invite')({
  component: () => <AuthForm mode="invite" />,
})
