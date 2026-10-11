import { createFileRoute } from '@tanstack/react-router'
import { AuthForm } from '../auth-form'

export const Route = createFileRoute('/login')({
  validateSearch: (search: Record<string, unknown>) => ({
    returnTo: typeof search.returnTo === 'string' ? search.returnTo : '/',
  }),
  component: Login,
})
function Login() {
  return <AuthForm mode="login" returnTo={Route.useSearch().returnTo} />
}
