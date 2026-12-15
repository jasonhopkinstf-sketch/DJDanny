// Known controllers. To support another controller, add a mapping file with
// the same shape as ddj-flx4.js and list it here.
import { ddjFlx4 } from './ddj-flx4.js';

export const controllers = [ddjFlx4];

export function findMapping(portName) {
  return controllers.find((c) => c.matches(portName)) || null;
}
