import { NextResponse } from 'next/server';
import { getLicenseState } from '@/lib/license';

export async function GET() {
  try {
    const state = await getLicenseState();
    return NextResponse.json({ success: true, state });
  } catch {
    return NextResponse.json({ success: true, state: 'fail_open' });
  }
}
