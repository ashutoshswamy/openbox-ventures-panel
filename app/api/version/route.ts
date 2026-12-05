// The id of the build that is live right now. The browser compares it with the id it was loaded with (components/update-notice.tsx).
export const dynamic = "force-static"; // built once per deploy and served from the CDN: polling it costs no function time

export function GET() {
  return Response.json({ id: process.env.NEXT_PUBLIC_BUILD_ID ?? null });
}
