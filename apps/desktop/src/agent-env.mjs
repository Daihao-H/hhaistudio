/**
 * What the chat's agents are told about this window's Studio, so the `openfilm` they run finds this Studio and not
 * another one: the Studio's home (where its key, its running lock and its settings live), the person's library (the
 * projects are the same for every build), the shared home (where the prefs.json every build shares is), and the
 * address the Studio answers on.
 *
 * The port is read when it is asked for, not when this is made: Studio may still be starting when the app comes up
 * (the agents are registered before it is), and it may have taken another port when the wanted one was taken. A port
 * read too early is a port nobody listens on (the command then looks for a Studio that is not there), so it is a
 * getter over the Studio that is running now.
 *
 * Reads no Electron module, so `node --test` can use it.
 */

/**
 * @param {{ OPENFILM_HOME?: string, OPENFILM_API_URL?: string, OPENFILM_LIBRARY?: string, OPENFILM_SHARED_HOME?: string }} env
 *   what the app's own children get
 * @param {() => string | null} [studioOrigin] where the Studio that is running now answers (null when none is)
 * @returns {Record<string, string | undefined>}
 */
export function agentEnvironment(env = {}, studioOrigin = () => null) {
  const own = {
    OPENFILM_HOME: env.OPENFILM_HOME,
    ...(env.OPENFILM_API_URL ? { OPENFILM_API_URL: env.OPENFILM_API_URL } : {}),
    ...(env.OPENFILM_LIBRARY ? { OPENFILM_LIBRARY: env.OPENFILM_LIBRARY } : {}),
    ...(env.OPENFILM_SHARED_HOME ? { OPENFILM_SHARED_HOME: env.OPENFILM_SHARED_HOME } : {}),
  };
  Object.defineProperty(own, 'OPENFILM_STUDIO_PORT', {
    enumerable: true,
    get: () => {
      const origin = studioOrigin();
      if (!origin) return undefined;
      try { return String(new URL(origin).port); } catch { return undefined; }
    },
  });
  return own;
}
