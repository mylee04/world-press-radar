'use client';

import { WorkTitle } from './work-ui';
import { useState, type FormEvent } from 'react';
import { useCustomerAccess } from './customer-access-provider';
import styles from './customer-panel.module.css';

export function CustomerAccessPanel() {
  const { isReady, hasToken, apiConfigured, savePending, authError, saveToken, clearToken, refreshAccess } = useCustomerAccess();
  const [token, setToken] = useState('');

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (savePending || !token.trim()) return;
    if (await saveToken(token)) {
      setToken('');
      window.location.replace('/monitor/match/');
    }
  }

  return (
    <>
      <WorkTitle section="기관 계정">{hasToken ? '기관 계정' : '기관 로그인'}</WorkTitle>
      <section className={styles.panel} lang="ko">
        {!isReady ? <p role="status">로그인 상태를 확인하고 있습니다.</p> : hasToken ? (
          <>
            <p role={authError ? 'alert' : 'status'}>
              {authError ? '로그아웃하지 못했습니다. 다시 시도하세요.' : '기관 계정으로 로그인했습니다.'}
            </p>
            <div className={styles.actions}>
              <a className={styles.primary} href="/monitor/match/">기관별 기사 선별</a>
              <button type="button" onClick={() => void clearToken()} disabled={savePending}>로그아웃</button>
            </div>
          </>
        ) : (
          <>
            {apiConfigured ? (
              <form onSubmit={login}>
                <label htmlFor="access-key">기관용 접속 키</label>
                <input id="access-key" type="password" placeholder="발급받은 토큰 또는 API 키" required
                  value={token} autoComplete="off" disabled={savePending} onChange={event => setToken(event.target.value)} />
                {authError && <p role="alert">
                  {authError.includes('token was rejected') ? '접속 키가 유효하지 않습니다. 발급받은 키를 확인하세요.' :
                    '로그인에 실패했습니다. 잠시 후 다시 시도하세요.'}
                </p>}
                <button className={styles.primary} disabled={!token.trim() || savePending} type="submit">
                  {savePending ? '확인 중' : '로그인'}
                </button>
              </form>
            ) : (
              <>
                <p role="alert">로그인 서버에 연결할 수 없습니다.</p>
                <button type="button" onClick={() => void refreshAccess()}>다시 시도</button>
              </>
            )}
            <a href="/contact/">접속 키 발급 문의</a>
          </>
        )}
      </section>
    </>
  );
}
