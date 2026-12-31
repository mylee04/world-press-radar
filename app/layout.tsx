import type { Metadata } from 'next';
import { Suspense, type ReactNode } from 'react';
import { Analytics } from '@vercel/analytics/next';
import { CustomerAccessProvider } from '@/components/customer-access-provider';
import { WorkHeader } from '@/components/work-header';
import './globals.css';

export const metadata: Metadata = {
  title: 'World Press Radar',
  description: '기관별 국내외 보도 선별, 기사 검수, 보도 동향 분석과 조간·석간 보고서 발행',
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="ko">
      <body>
        <CustomerAccessProvider>
          <Suspense fallback={<div className="header-space"/>}><WorkHeader/></Suspense>
          <main className="app-shell">{children}</main>
          <Analytics />
        </CustomerAccessProvider>
      </body>
    </html>
  );
}
