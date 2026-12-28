// Ship `@dou-ui/mindmap/style.css` and the `@dou-ui/mindmap/style` entry.
import { buildPackageStyle } from '../../dou-ui/scripts/ecosystem-style'

await buildPackageStyle(new URL('../', import.meta.url))
