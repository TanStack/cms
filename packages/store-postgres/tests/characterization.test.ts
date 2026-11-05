import { runWorkflowCharacterization } from '../../core/tests/characterization/workflow-suite'
import { createPostgresStorage } from '../src'
import { newPrefix, pool, url } from './helpers'

runWorkflowCharacterization(
  'postgres',
  () => createPostgresStorage({ pool: pool!, prefix: newPrefix() }),
  { skip: !url },
)
