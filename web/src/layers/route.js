// The route's layer (the shell loads every module in layers/): the route, its anchors and fixed lines, the guided climb and the
// cards. Its code is in ../route/.
import { prepare, mount, frame, parts } from '../route/index.js';

export default { name: 'route', order: 40, prepare, mount, frame, parts };
