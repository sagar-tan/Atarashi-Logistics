import { type NextRequest, NextResponse } from 'next/server';
import { updateSession } from '@/lib/supabase/middleware';

const isAdminPath = (p: string) => p === '/admin' || p.startsWith('/admin/');

/**
 * The public site needs no session. Everything under /admin needs a signed-in user; the admin role is
 * then checked server-side in the admin layout, and again by the API on every call.
 */
export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (!isAdminPath(pathname)) return NextResponse.next();

  const { response, user } = await updateSession(request);
  response.headers.set('X-Robots-Tag', 'noindex, nofollow');

  if (pathname === '/admin/login') {
    if (user) return NextResponse.redirect(new URL('/admin', request.url));
    return response;
  }
  if (!user) {
    const login = new URL('/admin/login', request.url);
    login.searchParams.set('redirect', pathname);
    return NextResponse.redirect(login);
  }
  return response;
}

export const config = {
  matcher: ['/admin/:path*', '/admin'],
};
