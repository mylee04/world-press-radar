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
        : unavailable ? '기사 DB 장애 · 실시간 조회 불가' : '기사 DB 조회 상태를 확인할 수 없습니다'}</strong>
      <div>{dashboard
        ? 'Dashboard figures may be from an earlier snapshot. Check the update time before using them.'
        : '저장한 뉴스 JSON과 검수 사본은 열 수 있습니다. 가상 예시는 실제 기사와 구분해 주세요.'}</div>
    </div>
    <button disabled={pending} onClick={() => setProbe(p => p + 1)}>{dashboard ? 'Check again' : '다시 확인'}</button>
  </aside>;
}
