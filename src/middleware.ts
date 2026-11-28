import { clerkMiddleware } from '@clerk/nextjs/server';
import { NextResponse, type NextFetchEvent, type NextRequest } from 'next/server';
import { clerkSettings } from '@/lib/clerkSettings';

// Clerk needs to see each request to know who is signed in with it. When Clerk is not set
// up, requests pass straight through.
export default function middleware(request: NextRequest, event: NextFetchEvent) {
  const settings = clerkSettings();
  if (!settings) return NextResponse.next();
  return clerkMiddleware(settings)(request, event);
}

export const config = {
  // Everything except Next.js internals and static files.
  matcher: ['/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)', '/(api|trpc)(.*)'],
};
