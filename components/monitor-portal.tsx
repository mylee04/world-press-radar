'use client';

import { useCustomerAccess } from './customer-access-provider';
import { ForeignDesk } from './foreign-desk';

export function MonitorPortal() {
  const { isReady, hasToken } = useCustomerAccess();
  if (!isReady) return <p role="status">접근 권한을 확인하고 있습니다.</p>;
  return <ForeignDesk key={String(hasToken)} mode={hasToken ? 'connected' : 'guest'} />;
}
