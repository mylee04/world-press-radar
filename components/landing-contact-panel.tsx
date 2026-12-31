import { WorkTitle } from './work-ui';
import styles from './customer-panel.module.css';

const email = 'worldpressradar@gmail.com';
const compose = (subject: string) => `mailto:${email}?subject=${encodeURIComponent('[World Press Radar] ' + subject)}`;

export function LandingContactPanel() {
  return (
    <>
      <WorkTitle section="도입 문의">도입 문의</WorkTitle>
      <section className={styles.panel} lang="ko">
        <p>기관명과 모니터링할 주제, 필요한 매체나 국가를 알려주세요. 시연을 원하시면 가능한 일정도 함께 적어주세요.</p>
        <div className={styles.actions}>
          <a className={styles.primary} href={compose('서비스 도입 및 접속 키 발급 문의')}>도입 문의</a>
          <a href={compose('뉴스 모니터링 시연 요청')}>시연 요청</a>
        </div>
        <p className={styles.note}>버튼을 누르면 이메일 앱이 열립니다.<br/><a href={`mailto:${email}`}>{email}</a></p>
      </section>
    </>
  );
}
