import type { Metadata } from 'next';
import { Suspense, type ReactNode } from 'react';
import { Analytics } from '@vercel/analytics/next';
import { CustomerAccessProvider } from '@/components/customer-access-provider';
import { WorkHeader } from '@/components/work-header';
import { Wordmark } from '@/components/work-ui';
import 'pretendard-gov/dist/web/variable/pretendardvariable-gov-dynamic-subset.css';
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
          <a href="#work-main" className="skip-link">본문 바로가기</a>
          <Suspense fallback={<div className="header-space"/>}><WorkHeader/></Suspense>
          <main id="work-main" tabIndex={-1} className="app-shell">{children}</main>
          <footer className="work-footer">
            <div>
              <Wordmark/>
              <nav aria-label="서비스 안내">
                <a href="/contact/">도입 문의</a>
                <a href="/access/">기관 계정</a>
              </nav>
              <small lang="en">© World Press Radar</small>
            </div>
          </footer>
          <Analytics />
        </CustomerAccessProvider>
      </body>
    </html>
  );
}
