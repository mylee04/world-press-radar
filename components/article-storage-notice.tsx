'use client';

import { useEffect, useState } from 'react';

export function ArticleStorageNotice({dashboard=false}: {dashboard?:boolean}) {
  const [failure, setFailure] = useState<'unavailable'|'unknown'|null>(null);
  const [probe, setProbe] = useState(0);
  const [pending, setPending] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setPending(true);
    void fetch('/api/customer/article-status/', {cache:'no-store', signal:controller.signal})
      .then(res => res.json())
      .then(({state}) => {
        if (controller.signal.aborted) return;
        if (state === 'available' || state === 'unconfigured') setFailure(null);
        else setFailure(state === 'unavailable' ? 'unavailable' : 'unknown');
      }).catch(() => {
        if (!controller.signal.aborted) setFailure('unknown');
      }).finally(() => {
        if (!controller.signal.aborted) setPending(false);
      });
    return () => controller.abort();
  }, [probe]);
  if (!failure) return null;
  const unavailable = failure === 'unavailable';
  return <aside className="article-storage-notice" role="alert" lang={dashboard ? 'en' : 'ko'}>
    <div>
      <strong>{dashboard
        ? unavailable ? 'Live article database unavailable' : 'Unable to verify live article access'
        : unavailable ? '기사 DB 장애 · 저장 기사 검색 불가' : '기사 DB 조회 상태를 확인할 수 없습니다'}</strong>
      <div>{dashboard
        ? 'Dashboard figures may be from an earlier snapshot. Check the update time before using them.'
        : '저장한 JSON과 검수 사본을 열 수 있습니다. 관리자의 웹 기사 선별은 별도로 동작합니다.'}</div>
    </div>
    <button disabled={pending} onClick={() => setProbe(p => p + 1)}>{dashboard ? 'Check again' : '다시 확인'}</button>
  </aside>;
}
