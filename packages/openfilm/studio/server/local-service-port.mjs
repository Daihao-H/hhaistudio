// @ts-check
import { connect } from 'node:net';
/** @param {number} port @returns {Promise<boolean>} */
export function portOpen(port) {
  return new Promise((done) => {
    let settled = false;
    const finish = (/** @type {boolean} */ open) => { if (settled) return; settled = true; socket.destroy(); done(open); };
    const socket = connect({ host: '127.0.0.1', port });
    socket.setTimeout(400, () => finish(false));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}
