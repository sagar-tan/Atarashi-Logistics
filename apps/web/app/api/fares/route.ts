import { getSampleFares } from '@/lib/fares';

export const revalidate = 3600;

/** Sample fares from the pricing API, for the home page when the server render could not load them. */
export async function GET() {
  const result = await getSampleFares();
  return Response.json(result, { status: result.ok ? 200 : 503, headers: { 'Cache-Control': result.ok ? 'public, max-age=600' : 'no-store' } });
}
