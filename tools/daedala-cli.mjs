// Daedala's command line (test, bake, cook, inspect, render, project trust...) from DAEDALA_DIR (by default
// node_modules/daedala), with the scenes' 'daedala' imports resolved there too:
//   node --import ./tools/register.mjs tools/daedala-cli.mjs test scenes      (npm test)
//   npm run daedala -- <command>
import { pathToFileURL } from 'node:url';
import { DAEDALA_DIR } from './daedala-dir.mjs';
const { run } = await import(pathToFileURL(DAEDALA_DIR + '/src/cli/main.js').href);
process.exit(await run(process.argv.slice(2)));
