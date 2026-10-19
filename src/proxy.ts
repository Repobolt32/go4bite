import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { jwtVerify } from 'jose';

function getJwtSecret(): Uint8Array {
  const jwtSecret = process.env.JWT_SECRET;
  if (!jwtSecret) {
    throw new Error('JWT_SECRET is not configured');
  }
  return new TextEncoder().encode(jwtSecret);
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // 1. Only protect /admin routes
  if (pathname.startsWith('/admin')) {
    // Fast-path for E2E: skip auth entirely to remove flakiness in Playwright
    // runs. BUG-009: requires a DEDICATED allow env (E2E_ALLOWED) so one
    // misconfigured NODE_ENV can never expose the admin surface, and logs a
    // loud warning whenever active.
    // G-1: Defense-in-depth: Never allow E2E mode in production environment
    if (process.env.E2E_MODE === 'true' && process.env.NODE_ENV === 'production') {
      return new NextResponse('E2E not allowed in production', { status: 500 });
    }

    if (
      process.env.E2E_MODE === 'true' &&
      process.env.NODE_ENV !== 'production' &&
      process.env.E2E_ALLOWED === 'true'
    ) {
      console.warn('[E2E] admin auth bypass ACTIVE — dev/E2E environments only');
      return NextResponse.next();
    }

    // 2. Allow access to /admin/login
    if (pathname === '/admin/login') {
      return NextResponse.next();
    }

    // 3. Check for session cookie
    const session = request.cookies.get('__Host-admin_session')?.value || request.cookies.get('admin_session')?.value;

    if (!session) {
      return NextResponse.redirect(new URL('/admin/login', request.url));
    }

    try {
      // 4. Verify JWT signature AND the admin role claim (BUG-009: rider/
      // customer tokens share JWT_SECRET; signature alone is not enough).
      // Secret read throws fail-loud so a missing JWT_SECRET is never masked
      // as an invalid session.
      const { payload } = await jwtVerify(session, getJwtSecret(), { algorithms: ['HS256'] });
      if (payload.role !== 'admin') {
        return NextResponse.redirect(new URL('/admin/login', request.url));
      }
      return NextResponse.next();
    } catch (err) {
      if (err instanceof Error && err.message === 'JWT_SECRET is not configured') {
        throw err;
      }
      // Invalid session
      return NextResponse.redirect(new URL('/admin/login', request.url));
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for the ones starting with:
     * - api (API routes)
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     */
    '/admin/:path*',
  ],
};
