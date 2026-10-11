import { createFileRoute } from '@tanstack/react-router'
import { AuthForm } from '../auth-form'

export const Route = createFileRoute('/setup')({
  component: () => <AuthForm mode="setup" />,
})
