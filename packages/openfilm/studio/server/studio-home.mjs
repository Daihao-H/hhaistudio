import { homedir } from 'node:os';
import { join } from 'node:path';
export const studioHome = () => process.env.OPENFILM_HOME || join(homedir(), '.hhai-studio');
