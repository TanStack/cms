/**
 * The CMS page routes import this module. The `tanstackCms()` Vite plugin
 * serves it as a binding of the app's renderers module when
 * `createRoutes(definition, { renderers })` names one; otherwise no app
 * renderers are bound.
 */
import { bindRenderers } from './lib/renderers'

bindRenderers({})
