import { feedbackLimits, feedbackSummary, type Watch } from '@/lib/press-match';

export function PressLearning({watch,local}:{watch:Watch;local:boolean}) {
  if (local) return <p className="pm-learning">현재 탭의 판정은 저장 프로필의 기사 선별에 반영되지 않습니다.</p>;
  const {support,oppose,follow,mute,promote,demote,mixed}=feedbackSummary(watch.rows);
  return <details className="pm-learning">
    <summary>프로필별 판정 학습 <span>관련·긴급 {support}건 · 무관 {oppose}건 · 추적 {follow}건 · 줄이기 {mute}건</span></summary>
    <p>다음 수집 때 이 프로필의 최근 일반 판정 최대 {feedbackLimits.ordinary}건과 추적·줄이기 최대 {feedbackLimits.explicit}건을 참고합니다. 판정을 취소하면 해당 사례가 빠집니다.</p>
    <p>유사도가 {feedbackLimits.similarity}를 넘는 서로 다른 제목 2건 이상에서 판정이 일치하면 추천을 한 단계 조정할 수 있습니다. 유사도 0.82 이상인 사례가 3건 이상이면 근거가 강하다고 표시합니다. 일반 판정으로 자동 선정하거나 제외하지 않습니다.</p>
    <div className="pm-learning-results">
      <span><b>상향 {promote.total}건</b> {promote.reviewed ? '검수 '+promote.reviewed+'건 중 선정 '+promote.agreed+'건' : '검수 결과 없음'}</span>
      <span><b>하향 {demote.total}건</b> {demote.reviewed ? '검수 '+demote.reviewed+'건 중 제외 '+demote.agreed+'건' : '검수 결과 없음'}</span>
      <span><b>판정 엇갈림 {mixed}건</b> 기존 추천 유지</span>
    </div>
    <p>보관 중인 전체 기사에서 조정 당시의 추천과 이후 검수자의 최종 판정을 비교합니다. 검수 대상을 직접 고르므로 전체 기사에 대한 정확도는 알 수 없습니다.</p>
  </details>;
}
