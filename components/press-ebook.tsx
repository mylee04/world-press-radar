'use client';

import { useEffect, useRef, useState } from 'react';
import { ebookHtml, installReader, type BookReport, type ClipPage } from '../lib/press-ebook';
import styles from './press-ebook.module.css';

type EbookProps = { report: BookReport | null; clips?: ClipPage[]; filename?: string; autoOpen?: boolean; onDismiss?:()=>void };

export function EbookActions({ report, clips = [], filename, autoOpen, onDismiss }: EbookProps) {
  const [book, setBook] = useState('');
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    if (!book) return;
    dialog.current?.showModal();
    function close(event: MessageEvent) {
      if (event.source === frame.current?.contentWindow && event.data === 'press-ebook:close') {
        dialog.current?.close();
      }
    }
    window.addEventListener('message', close);
    return () => window.removeEventListener('message', close);
  }, [book]);

  async function open(download: boolean) {
    setError('');
    try {
      const html = await ebookHtml(report, clips, !download);
      if (!download) return setBook(html);
      const name = (filename || report?.filename || '신문-지면').replace(/\.(?:html?|hwpx|pdf)$/i, '')
        .replace(/[^\p{L}\p{N}_ -]+/gu, '-').trim().slice(0, 72);
      const link = document.createElement('a');
      link.download = (name || '보도') + '-전자책.html';
      link.href = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    } catch (e) {
      setError(e instanceof Error ? e.message : '전자책을 만들 수 없습니다.');
    }
  }

  useEffect(()=>{if(autoOpen)open(false);},[autoOpen]);
  const disabled = !report && !clips.length;
  return <>
    {!autoOpen && <>
      <button type="button" disabled={disabled} onClick={() => open(false)} aria-haspopup="dialog">전자책 열기</button>
      <button type="button" disabled={disabled} onClick={() => open(true)}>전자책 저장 (HTML)</button>
    </>}
    {error && !book && <span role="alert">{error}
      {autoOpen && onDismiss && <button type="button" onClick={onDismiss}>닫기</button>}
    </span>}
    {book && <dialog className={styles.reader} ref={dialog} onClose={() => {setBook('');onDismiss?.();}} aria-label="전자책 보기">
      <div className={styles.bar}>
        <span>전자책 미리보기</span>
        {error && <span role="alert">{error}</span>}
        <button type="button" onClick={() => open(true)}>HTML 저장</button>
        <button type="button" onClick={() => dialog.current?.close()}>닫기</button>
      </div>
      <iframe title="보도 전자책" sandbox="allow-same-origin allow-modals" ref={frame} srcDoc={book}
        onLoad={e=>{
          const win=e.currentTarget.contentWindow;
          if(win?.document.getElementById('paper'))installReader(win);
        }}/>
    </dialog>}
  </>;
}
