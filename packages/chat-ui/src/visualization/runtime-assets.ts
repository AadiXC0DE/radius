/// <reference path="./raw-assets.d.ts" />
import css from './assets/visualize.css?raw'
import kit from './assets/visualize.html?raw'
import bridge from './assets/frame-bridge.js.txt?raw'
import calendar from './assets/calendar.js.txt?raw'
import lucide from './assets/lucide.js.txt?raw'
import floatingCore from './assets/floating-core.js.txt?raw'
import floatingDom from './assets/floating-dom.js.txt?raw'
import type { VisualizationRuntimeAssets } from './visualization-document'

export const visualizationRuntimeAssets: VisualizationRuntimeAssets = { css, kit, bridge, calendar, lucide, floatingCore, floatingDom }
