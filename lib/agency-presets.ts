import { domesticPresets } from './domestic-profile';
import type { Criteria } from './press-match';

// Calendar dates from the Korea AeroSpace Administration's 2027 calendar notice.
// https://www.kasa.go.kr/bbs/BBSMSTR_000000000018/view.do?nttId=B000000003234Li6nD2
export const koreanHolidays2027 = [
  '01-01','02-06','02-07','02-08','02-09','03-01','05-01','05-03','05-05','05-13',
  '06-06','07-17','07-19','08-15','08-16','09-14','09-15','09-16','10-03','10-04','10-09','10-11','12-25','12-27',
].map(date=>'2027-'+date);

export type AgencyId='gunpo'|'chungnam';
export const agencyCriteria:Record<AgencyId,Criteria>={
  gunpo:{
    ...domesticPresets[0],
    name:'군포시 언론 동향',
    anchors:['군포도시공사','군포산업진흥원','군포문화재단','산본신도시','산본역','대야미역','금정역','수리산','군포시청소년재단'],
    ambiguous:['군포 출신','군포 징수','군포시 출신'],
  },
  chungnam:{
    name:'충청남도 도정',
    keywords:['충청남도','충남도청','충남도지사','충남지사','충남도정','충남도','박수현'],
    context:['충남','내포신도시','내포','도청','도지사'],
    topics:['도청이 충남 도민을 위한 산업 정책과 신규 투자, 지역 경제 지원 사업을 추진한다.',
      '충남도가 교통과 주거, 복지 서비스를 개선한다.',
      '도지사가 재난 및 안전사고에 대처하고 대책을 발표한다.'],
    anchors:['충남개발공사','충남연구원','충남테크노파크','내포신도시','내포','홍성','예산군','천안','아산','당진','공주','보령','서산','논산','계룡','금산','부여','서천','청양','태안'],
    ambiguous:['박수현','충남대','공주대','공주교대','내포한','내포하','내포해','내포된','내포되','충남교육청','충남도교육청','충청남도교육청','충남경찰청','대전충남지방병무청'],
    exclusions:['충남 출신'],alerts:['반발','위험','논란','비판','긴급','침수','대피','사망'],
  },
};
