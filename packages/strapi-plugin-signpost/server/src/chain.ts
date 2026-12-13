import { pathOfTarget } from './address';

export interface Step {
  source: string;
  target: string;
  status: number;
}

type Find = (source: string) => Step | undefined | Promise<Step | undefined>;

/**
 * Where a visitor ends up, in one jump.
 *
 * A page renamed twice leaves /a to /b and /b to /c. Browsers would follow both,
 * and search engines give up after a few, so /a is answered with /c. It is
 * permanent only if every step is. Null when the steps go round in circles.
 */
export const follow = async (
  start: Step,
  find: Find
): Promise<{ target: string; status: number; steps: number } | null> => {
  const visited = new Set([start.source]);
  let { target, status } = start;

  for (;;) {
    const path = pathOfTarget(target);
    if (path === null) break;
    if (visited.has(path)) return null;
    const next = await find(path);
    if (!next) break;
    visited.add(path);
    target = next.target;
    if (next.status === 302) status = 302;
  }
  return { target, status, steps: visited.size };
};

/** The addresses of the circle that `start` closes, or null when it closes none. */
export const circleFrom = async (start: Step, find: Find): Promise<string[] | null> => {
  const visited = [start.source];
  let { target } = start;

  for (;;) {
    const path = pathOfTarget(target);
    if (path === null) return null;
    if (path === start.source) return [...visited, path];
    // A circle further on, which is not this redirect's doing.
    if (visited.includes(path)) return null;
    const next = await find(path);
    if (!next) return null;
    visited.push(path);
    target = next.target;
  }
};
