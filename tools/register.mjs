// node --import ./tools/register.mjs <script>: resolve 'daedala' through tools/hooks.mjs (DAEDALA_DIR, by default
// node_modules/daedala)
import { register } from 'node:module';
register('./hooks.mjs', import.meta.url);
