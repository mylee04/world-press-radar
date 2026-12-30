'use client';

import { useCustomerAccess } from './customer-access-provider';
import { MonitorScope } from './monitor-scope';
import { ForeignDesk } from './foreign-desk';

export function MonitorPortal({domestic}:{domestic:boolean}) {
  const { isReady, hasToken } = useCustomerAccess();
  if (!isReady) return <p role="status">접근 권한을 확인하고 있습니다.</p>;
  return <>
    <MonitorScope domestic={domestic}/>
    <ForeignDesk domestic={domestic} key={String(domestic)+String(hasToken)} mode={hasToken ? 'connected' : 'guest'} />
  </>;
}
