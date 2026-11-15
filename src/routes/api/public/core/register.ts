import { createFileRoute } from "@tanstack/react-router";

// TERRIER CORE endpoint for desktop agents; the handler checks the agent token itself.
export const Route = createFileRoute("/api/public/core/register")({
  server: {
    handlers: {
      POST: async ({ request }) => (await import("@/lib/core/handlers.server")).register(request),
    },
  },
});
