/** Hash routing, hand-rolled. The app has five screens; a router dependency isn't worth it. */
import { useEffect, useState } from 'react';

export function useRoute(): string {
  const [route, setRoute] = useState(() => window.location.hash.slice(1) || '/');

  useEffect(() => {
    const onChange = () => setRoute(window.location.hash.slice(1) || '/');
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);

  return route;
}

export function navigate(path: string): void {
  window.location.hash = path;
}

/** Matches `/exam/:id` style patterns, returning the captured segments. */
export function match(route: string, pattern: string): string[] | null {
  const routeParts = route.split('/').filter(Boolean);
  const patternParts = pattern.split('/').filter(Boolean);
  if (routeParts.length !== patternParts.length) return null;

  const params: string[] = [];
  for (const [i, part] of patternParts.entries()) {
    if (part.startsWith(':')) params.push(routeParts[i]!);
    else if (part !== routeParts[i]) return null;
  }
  return params;
}
