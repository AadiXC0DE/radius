import config from '../src/shared/radius-core-surfaces/capabilities.json'
import { assertInternalPageChannelCoverage } from '../src/shared/internal-pages/channel-coverage'

assertInternalPageChannelCoverage(config)
