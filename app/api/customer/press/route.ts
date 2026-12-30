import { pressRequestBytes, plateRequestBytes } from '@/lib/press-limits';
import { NextRequest, NextResponse } from 'next/server';
import { proxyCustomerApiRequest } from '@/lib/customer-portal';

export const runtime = 'nodejs';
export function GET(request: NextRequest) {
  return proxyCustomerApiRequest(request,'/api/press');
}
export async function POST(request: NextRequest) {
  if (request.headers.get('origin') !== request.nextUrl.protocol+'//'+request.headers.get('host') ||
      request.headers.get('content-type')?.split(';')[0] !== 'application/json') {
    return NextResponse.json({message:'같은 사이트에서 다시 요청하세요.'},{status:403});
  }
  const limit=request.nextUrl.searchParams.get('scope')==='kr'?plateRequestBytes:pressRequestBytes;
  if (Number(request.headers.get('content-length'))>limit) return new Response(null,{status:413});
  const body=await request.text();
  if(new TextEncoder().encode(body).length>limit) return new Response(null,{status:413});
  return proxyCustomerApiRequest(request,'/api/press', body);
}
