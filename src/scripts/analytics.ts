// Lightweight wrapper around SwishRank's PostHog snippet so interactive tools and share controls
// can log growth events safely in both dev and production builds.
declare global {
  interface Window {
    posthog?: {
      capture: (event: string, properties?: Record<string, unknown>) => void;
    };
  }
}

export function track(
  event: string,
  properties?: Record<string, unknown>,
): void {
  try {
    window.posthog?.capture(event, properties);
  } catch {
    // Analytics must never interrupt user actions.
  }
}
